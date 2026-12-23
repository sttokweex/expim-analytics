// Optional independent oracle. Run: node --test verification/fifo-reference.mjs
// Generates deterministic data; never opens or changes the user's database.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const date = (day) => `2026-12-${String(day).padStart(2, '0')}`;
const chronological = (a, b) => a.date.localeCompare(b.date) || a.sequence - b.sequence;

// Deliberately separate from SQL and server code. Scan dated receipts for every
// sale; simplicity makes this version useful as a correctness oracle, not as the production engine.
function reference(receipts, sales, from = '0000', to = '9999') {
  const lots = receipts
    .map((r, sequence) => ({ ...r, sequence, left: r.quantity }))
    .sort(chronological);
  const events = sales.map((r, sequence) => ({ ...r, sequence })).sort(chronological);
  let revenue = 0,
    cogs = 0,
    expenses = 0;
  for (const sale of events) {
    if (sale.date > to) break;
    let need = sale.quantity,
      cost = 0;
    for (const lot of lots) {
      if (lot.productId !== sale.productId || lot.date > sale.date || !lot.left) continue;
      const take = Math.min(need, lot.left);
      cost += take * lot.unitCost;
      lot.left -= take;
      need -= take;
      if (!need) break;
    }
    if (need) return null;
    if (sale.date >= from) {
      revenue += sale.quantity * sale.unitPrice;
      cogs += cost;
      expenses += sale.commission + sale.logistics + sale.advertising;
    }
  }
  const asOf = lots.filter((lot) => lot.date <= to);
  return [
    revenue,
    cogs,
    expenses,
    revenue - cogs - expenses,
    asOf.reduce((sum, lot) => sum + lot.left, 0),
    asOf.reduce((sum, lot) => sum + lot.left * lot.unitCost, 0),
  ];
}

const receiptsFromBrief = () =>
  [
    [1, 'a', 1, 80000],
    [3, 'a', 3, 100000],
    [4, 'b', 5, 60000],
  ].map(([day, productId, quantity, unitCost]) => ({
    date: date(day),
    productId,
    quantity,
    unitCost,
  }));
const salesFromBrief = () =>
  [
    [5, 'a', 'ozon', 2, 150000, 30000, 10000, 15000],
    [6, 'a', 'wb', 1, 150000, 15000, 5000, 10000],
    [7, 'b', 'ozon', 2, 120000, 24000, 12000, 8000],
  ].map(
    ([day, productId, marketplace, quantity, unitPrice, commission, logistics, advertising]) => ({
      date: date(day),
      productId,
      marketplace,
      quantity,
      unitPrice,
      commission,
      logistics,
      advertising,
    }),
  );

test(
  '60 воспроизводимых операций: сверка 120 HTTP-отчётов с независимой моделью FIFO',
  { timeout: 30000 },
  async () => {
    const cwd = fileURLToPath(new URL('../', import.meta.url));
    const dir = await mkdtemp(join(tmpdir(), 'expim-fifo-reference-'));
    const child = spawn(process.execPath, ['server/index.mjs'], {
      cwd,
      env: { ...process.env, HOST: '127.0.0.1', PORT: '0', DB_PATH: join(dir, 'test.sqlite') },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const exited = once(child, 'close');
    const output = createInterface({ input: child.stdout });
    let seed = 173731;
    const random = (n) => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n;
    const receipts = receiptsFromBrief(),
      sales = salesFromBrief();
    let accepted = 0,
      refused = 0,
      checked = 0;
    try {
      const [line] = await Promise.race([
        once(output, 'line'),
        exited.then(() => {
          throw Error('Server exited before startup');
        }),
      ]);
      const match = /^(?:EXPIM: )(http:\/\/127\.0\.0\.1:\d+)$/.exec(line);
      assert.ok(match, 'Expected a loopback server URL');
      const base = match[1];
      for (let i = 0; i < 60; i++) {
        const productId = random(2) === 0 ? 'a' : 'b',
          when = date(1 + random(14));
        const receipt = random(7) < 3;
        const row = receipt
          ? { productId, date: when, quantity: 1 + random(6), unitCost: 1000 + random(220000) }
          : {
              productId,
              date: when,
              quantity: 1 + random(6),
              unitPrice: 1000 + random(350000),
              marketplace: random(3) ? 'ozon' : 'wb',
              commission: random(8080),
              logistics: random(6150),
              advertising: random(3400),
            };
        const ledger = receipt ? receipts : sales;
        ledger.push(row);
        const valid = reference(receipts, sales) !== null;
        if (!valid) ledger.pop();
        const create = await fetch(base + (receipt ? '/api/receipts' : '/api/sales'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(row),
        });
        assert.equal(
          create.status,
          valid ? 201 : 409,
          `operation ${i + 1}: ${JSON.stringify(row)}`,
        );
        if (valid) accepted++;
        else refused++;
        for (const period of [null, [date(1 + random(6)), date(7 + random(9))]]) {
          const [from, to] = period ?? [];
          const response = await fetch(
            base + '/api/report' + (period ? '?' + new URLSearchParams({ from, to }) : ''),
          );
          assert.equal(response.status, 200);
          const { totals, inventory } = await response.json();
          assert.deepEqual(
            [
              totals.revenue,
              totals.cogs,
              totals.expenses,
              totals.profit,
              inventory.quantity,
              inventory.value,
            ],
            reference(receipts, sales, from, to),
            `after operation ${i + 1}, period ${period ?? 'all'}`,
          );
          checked++;
        }
      }
      assert.deepEqual([accepted, refused, checked], [50, 10, 120]);
    } finally {
      output.close();
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      await exited;
      await rm(dir, { recursive: true, force: true });
    }
  },
);
