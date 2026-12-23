// Black-box acceptance: production HTTP entry point, isolated temporary SQLite database.
// Run from the repository root: node --test verification/acceptance.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const project = fileURLToPath(new URL('../', import.meta.url));
const metrics = ({ revenue, cogs, expenses, profit }) => [revenue, cogs, expenses, profit];

async function freePort() {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

test(
  'Исходные операции → FIFO → отчёт за период → задняя дата → запись и перезапуск',
  { timeout: 30000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'expim-acceptance-'));
    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    let child;
    async function start() {
      child = spawn(process.execPath, ['server/index.mjs'], {
        cwd: project,
        env: {
          ...process.env,
          HOST: '127.0.0.1',
          PORT: String(port),
          DB_PATH: join(dir, 'test.sqlite'),
        },
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let diagnostics = '';
      child.stderr.on('data', (b) => {
        diagnostics = (diagnostics + b).slice(-2000);
      });
      for (let i = 0; i < 100; i++) {
        if (child.exitCode !== null) throw Error(`Server exited: ${diagnostics}`);
        try {
          const response = await fetch(url + '/api/products');
          if (response.ok) return;
        } catch {}
        await delay(50);
      }
      throw Error(`Server did not start: ${diagnostics}`);
    }
    async function stop() {
      if (!child || child.exitCode !== null || child.signalCode !== null) return;
      const closed = once(child, 'close');
      child.kill('SIGTERM');
      await closed;
      child = undefined;
    }
    async function report(query = '') {
      const r = await fetch(url + '/api/report' + query);
      assert.equal(r.status, 200);
      return r.json();
    }
    async function post(path, body) {
      return fetch(url + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    }
    try {
      await start();
      const initial = await report();
      assert.deepEqual(metrics(initial.totals), [690000, 400000, 129000, 161000]);
      assert.deepEqual(
        [initial.totals.commission, initial.totals.logistics, initial.totals.advertising],
        [69000, 27000, 33000],
      );
      assert.ok(Math.abs(initial.totals.margin - 23.3333333333) < 0.01);
      assert.deepEqual(initial.byProduct.map((x) => [x.productId, x.profit]).sort(), [
        ['a', 85000],
        ['b', 76000],
      ]);
      assert.deepEqual(initial.byMarketplace.map((x) => [x.marketplace, x.profit]).sort(), [
        ['ozon', 141000],
        ['wb', 20000],
      ]);
      assert.deepEqual([initial.inventory.quantity, initial.inventory.value], [4, 280000]);
      const ozonA = initial.sales.find((x) => x.productId === 'a' && x.marketplace === 'ozon');
      assert.deepEqual(ozonA.allocations.map((a) => [a.date, a.quantity, a.unitCost]).sort(), [
        ['2026-12-01', 1, 80000],
        ['2026-12-03', 1, 100000],
      ]);
      const cut = await report('?from=2026-12-06&to=2026-12-07');
      assert.deepEqual(metrics(cut.totals), [390000, 220000, 74000, 96000]);
      assert.equal(cut.receipts.length, 0);
      assert.equal(cut.sales.length, 2);
      assert.equal(cut.inventory.value, 280000);
      const early = await report('?from=2026-12-02&to=2026-12-02');
      assert.deepEqual(metrics(early.totals), [0, 0, 0, 0]);
      assert.equal(early.inventory.value, 80000);
      const sale = {
        date: '2026-12-06',
        productId: 'b',
        marketplace: 'wb',
        quantity: 4,
        unitPrice: 120000,
        commission: 0,
        logistics: 0,
        advertising: 0,
      };
      assert.equal((await post('/api/sales', sale)).status, 409); // feasible that day, breaks an existing sale later
      assert.equal((await report()).sales.length, 3);
      assert.deepEqual(metrics((await report()).totals), metrics(initial.totals));
      const receipt = { date: '2026-12-02', productId: 'a', quantity: 1, unitCost: 50000 };
      assert.equal((await post('/api/receipts', { ...receipt, quantity: -1 })).status, 400);
      assert.equal((await post('/api/receipts', receipt)).status, 201);
      const corrected = await report();
      assert.deepEqual(metrics(corrected.totals), [690000, 350000, 129000, 211000]);
      assert.equal(corrected.inventory.value, 380000);
      assert.equal(
        (
          await post('/api/sales', {
            ...sale,
            date: '2026-12-08',
            productId: 'a',
            quantity: 2,
            unitPrice: 123456,
            commission: 1001,
            logistics: 525,
            advertising: 123,
          })
        ).status,
        201,
      );
      await stop();
      await start();
      const persisted = await report();
      assert.deepEqual(metrics(persisted.totals), [936912, 550000, 130649, 256263]);
      assert.deepEqual([persisted.inventory.quantity, persisted.inventory.value], [3, 180000]);
      assert.equal(persisted.sales.length, 4);
      assert.equal(persisted.receipts.length, 4);
    } finally {
      await stop();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
