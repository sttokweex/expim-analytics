import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { openLedger } from '../server/ledger.mjs';
import { createApp } from '../server/index.mjs';

function fresh(t) {
  const store = openLedger();
  t.after(() => store.close());
  return store;
}
const sale = (values) => ({
  date: '2026-12-08',
  productId: 'a',
  marketplace: 'wb',
  quantity: 1,
  unitPrice: 120000,
  ...values,
});

test('one shared FIFO queue across Ozon and WB; split lots do not multiply fees', (t) => {
  const r = fresh(t).report();
  assert.deepEqual(r.totals, {
    quantity: 5,
    revenue: 690000,
    cogs: 400000,
    commission: 69000,
    logistics: 27000,
    advertising: 33000,
    expenses: 129000,
    profit: 161000,
    margin: (100 * 161000) / 690000,
  });
  const first = r.sales.find((s) => s.id === 1);
  assert.deepEqual(
    first.allocations.map((l) => [l.quantity, l.unitCost]),
    [
      [1, 80000],
      [1, 100000],
    ],
  );
  assert.equal(first.expenses, 55000);
  assert.equal(r.sales.find((s) => s.id === 2).allocations[0].receiptId, 2);
  assert.deepEqual(
    r.byProduct.map((p) => [p.productId, p.profit]),
    [
      ['a', 85000],
      ['b', 76000],
    ],
  );
  assert.deepEqual(
    r.byMarketplace.map((m) => [m.marketplace, m.profit]),
    [
      ['ozon', 141000],
      ['wb', 20000],
    ],
  );
  assert.deepEqual([r.inventory.quantity, r.inventory.value], [4, 280000]);
});

test('period filters sales, not FIFO history; inventory is valued at the end of the period', (t) => {
  const l = fresh(t),
    r = l.report({ from: '2026-12-06', to: '2026-12-06' });
  assert.equal(r.receipts.length, 0);
  assert.deepEqual([r.totals.quantity, r.totals.cogs, r.totals.profit], [1, 100000, 20000]);
  assert.deepEqual([r.inventory.quantity, r.inventory.value], [6, 400000]);
  const noSales = l.report({ from: '2026-12-02', to: '2026-12-02' });
  assert.deepEqual(
    [noSales.totals.revenue, noSales.totals.margin, noSales.inventory.value],
    [0, null, 80000],
  );
  assert.equal(l.report({ to: '2026-11-30' }).inventory.value, 0);
  assert.equal(l.report({ from: '2027-01-01' }).inventory.value, 280000);
});

test('backdated receipt reallocates later sales, without changing revenue or double-counting costs', (t) => {
  const l = fresh(t);
  const { id } = l.addReceipt({ date: '2026-12-02', productId: 'a', quantity: 1, unitCost: 50001 });
  const r = l.report(),
    s = r.sales.find((s) => s.id === 1);
  assert.deepEqual(
    s.allocations.map((x) => [x.receiptId, x.value]),
    [
      [1, 80000],
      [id, 50001],
    ],
  );
  assert.equal(r.totals.profit, 210999);
  assert.equal(r.inventory.value, 380000);
  assert.equal(
    r.totals.cogs + r.inventory.value,
    r.receipts.reduce((sum, x) => sum + x.value, 0),
  );
});

test('backdated sale physically feasible when inserted but invalidating a later sale rolls everything back', (t) => {
  const l = fresh(t),
    before = l.report();
  // On 4 Dec, four A units existed. Spending two would leave nothing for the 6 Dec sale.
  assert.throws(
    () => l.addSale(sale({ date: '2026-12-04', quantity: 2, advertising: 42 })),
    (e) => e.status === 409 && e.code === 'INSUFFICIENT_STOCK' && e.message.includes('2026-12-06'),
  );
  assert.deepEqual(l.report(), before);
  assert.throws(
    () => l.addSale(sale({ date: '2026-11-01' })),
    (e) => e.status === 409,
  );
});

test('valid zero-revenue sale can have a loss; undefined margin is null', (t) => {
  const l = fresh(t);
  l.addSale(sale({ unitPrice: 0, logistics: 1 }));
  const r = l.report({ from: '2026-12-08', to: '2026-12-08' });
  assert.deepEqual(
    [r.totals.revenue, r.totals.profit, r.totals.margin, r.inventory.value],
    [0, -100001, null, 180000],
  );
});

test('rejects invalid date, fractional money, unknown product/channel, backwards period', (t) => {
  const l = fresh(t),
    before = l.report();
  for (const delta of [
    { date: '2026-02-31' },
    { quantity: 0 },
    { unitPrice: 125.99 },
    { commission: -1 },
    { advertising: null },
    { productId: 'unknown' },
    { marketplace: 'wrong' },
  ])
    assert.throws(
      () => l.addSale(sale(delta)),
      (e) => e.status === 400,
    );
  assert.throws(
    () => l.report({ from: '2026-12-07', to: '2026-12-01' }),
    (e) => e.status === 400,
  );
  assert.deepEqual(l.report(), before);
});

test('real HTTP write/read path and SQLite persistence across server restarts', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'expim-test-')),
    dbPath = join(folder, 'data.sqlite');
  let server;
  async function start() {
    server = createApp({ dbPath });
    await new Promise((ok, no) => {
      server.once('error', no);
      server.listen(0, '127.0.0.1', ok);
    });
    return 'http://127.0.0.1:' + server.address().port;
  }
  async function stop() {
    if (server?.listening) await new Promise((ok, no) => server.close((e) => (e ? no(e) : ok())));
  }
  t.after(async () => {
    await stop();
    await rm(folder, { recursive: true, force: true });
  });
  let base = await start();
  const post = async (path, input) =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
  assert.equal((await (await fetch(base + '/api/products')).json()).products.length, 2);
  const created = await post('/api/receipts', {
    date: '2026-12-08',
    productId: 'a',
    quantity: 2,
    unitCost: 90000,
  });
  assert.equal(created.status, 201);
  const submitted = await post('/api/sales', sale({ quantity: 2, commission: 999 }));
  assert.equal(submitted.status, 201);
  await stop();
  base = await start();
  const stored = await (await fetch(base + '/api/report?from=2026-12-08&to=2026-12-08')).json();
  assert.equal(stored.receipts.length, 1);
  assert.equal(stored.sales.length, 1);
  assert.deepEqual(
    [stored.totals.cogs, stored.totals.profit, stored.inventory.value],
    [190000, 49001, 270000],
  );
  const bad = await post('/api/sales', sale({ quantity: 99 }));
  assert.equal(bad.status, 409);
  assert.equal((await bad.json()).code, 'INSUFFICIENT_STOCK');
});

test('API accepts a local authority only; browser writes require matching local origin', async (t) => {
  const server = createApp({ dbPath: ':memory:' });
  await new Promise((ok, no) => {
    server.once('error', no);
    server.listen(0, '127.0.0.1', ok);
  });
  t.after(() => new Promise((ok) => server.close(ok)));
  const port = server.address().port,
    authority = '127.0.0.1:' + port,
    local = 'http://' + authority;
  async function check(host, origin, expected, { write = true, cross = false } = {}) {
    const headers = { host };
    if (origin !== undefined) headers.origin = origin;
    if (write) headers['content-type'] = 'application/json';
    if (cross) headers['sec-fetch-site'] = 'cross-site';
    const status = await new Promise((ok, no) => {
      const req = request(
        {
          hostname: '127.0.0.1',
          port,
          path: write ? '/api/receipts' : '/api/report',
          method: write ? 'POST' : 'GET',
          headers,
        },
        (res) => {
          res.resume();
          res.on('end', () => ok(res.statusCode));
        },
      );
      req.on('error', no);
      req.end(
        write
          ? JSON.stringify({ date: '2026-12-09', productId: 'a', quantity: 1, unitCost: 1 })
          : undefined,
      );
    });
    assert.equal(status, expected);
  }
  await check('untrusted.example', undefined, 403, { write: false });
  await check('untrusted.example', 'http://untrusted.example', 403);
  await check(authority, 'https://untrusted.example', 403);
  await check(authority, 'http://127.0.0.1:123', 403);
  await check(authority, local, 403, { cross: true });
  await check(authority, local, 201);
  await check('localhost:5173', 'http://localhost:5173', 201); // Vite with changeOrigin:false
  await check('[::1]:4173', 'http://[::1]:4173', 201);
  await check(authority, undefined, 201); // CLI / independent acceptance
});
