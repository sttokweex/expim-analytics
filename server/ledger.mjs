import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const schema = readFileSync(new URL('../docs/schema.sql', import.meta.url), 'utf8');
const reportSql = readFileSync(new URL('./report.sql', import.meta.url), 'utf8');
const expenseKinds = ['commission', 'logistics', 'advertising'];
const metrics = ['quantity', 'revenue', 'cogs', ...expenseKinds, 'expenses', 'profit'];
const empty = () => Object.fromEntries(metrics.map((key) => [key, 0]));
const withMargin = (row) => ({
  ...row,
  margin: row.revenue === 0 ? null : (100 * row.profit) / row.revenue,
});
export class BusinessError extends Error {
  constructor(message, status = 400, code = 'INVALID_INPUT') {
    super(message);
    this.status = status;
    this.code = code;
  }
}
function requireDate(raw) {
  if (
    typeof raw !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(raw) ||
    raw.startsWith('0000') ||
    !Number.isFinite(Date.parse(raw + 'T00:00:00Z')) ||
    new Date(raw + 'T00:00:00Z').toISOString().slice(0, 10) !== raw
  )
    throw new BusinessError('Введите существующую дату в формате ГГГГ-ММ-ДД.');
  return raw;
}
function number(raw, label, min, max) {
  if (!Number.isSafeInteger(raw) || raw < min || raw > max)
    throw new BusinessError(label + ': требуется целое число от ' + min + ' до ' + max + '.');
  return raw;
}

const inventorySql = `
WITH used AS (
  SELECT a.receipt_id,SUM(a.quantity) AS quantity
  FROM fifo_allocations a JOIN sales s ON s.id=a.sale_id
  WHERE s.date <= ? GROUP BY a.receipt_id
)
SELECT r.id AS receiptId,r.date,r.product_id AS productId,r.unit_cost AS unitCost,
       r.quantity-COALESCE(u.quantity,0) AS quantity
FROM receipts r LEFT JOIN used u ON u.receipt_id=r.id
WHERE r.date <= ? AND r.quantity>COALESCE(u.quantity,0)
ORDER BY r.product_id,r.date,r.id`;

export function openLedger(path = ':memory:') {
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;');
    db.exec(schema);
  } catch (e) {
    db.close();
    throw e;
  }

  // A single SQLite write lock protects the operation and its entire FIFO projection.
  function transaction(write, fn) {
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  const products = () => db.prepare('SELECT id,name,sku FROM products ORDER BY sku').all();
  function rebuild(productId) {
    const lots = db
      .prepare('SELECT id,date,quantity FROM receipts WHERE product_id=? ORDER BY date,id')
      .all(productId);
    const sales = db
      .prepare('SELECT id,date,quantity FROM sales WHERE product_id=? ORDER BY date,id')
      .all(productId);
    db.prepare(
      'DELETE FROM fifo_allocations WHERE sale_id IN (SELECT id FROM sales WHERE product_id=?)',
    ).run(productId);
    const put = db.prepare(
      'INSERT INTO fifo_allocations(sale_id,receipt_id,quantity) VALUES(?,?,?)',
    );
    let index = 0;
    for (const sale of sales) {
      let needed = sale.quantity;
      while (needed > 0) {
        const lot = lots[index];
        if (!lot || lot.date > sale.date)
          throw new BusinessError(
            'Недостаточно товара на ' +
              sale.date +
              ' для продажи №' +
              sale.id +
              ': не хватает ' +
              needed +
              ' шт. Операция не сохранена.',
            409,
            'INSUFFICIENT_STOCK',
          );
        const take = Math.min(needed, lot.quantity);
        put.run(sale.id, lot.id, take);
        needed -= take;
        lot.quantity -= take;
        if (lot.quantity === 0) index++;
      }
    }
  }

  function register(kind, data) {
    if (!data || typeof data !== 'object' || Array.isArray(data))
      throw new BusinessError('Ожидается JSON-объект операции.');
    const allowed =
      kind === 'receipt'
        ? ['date', 'productId', 'quantity', 'unitCost']
        : ['date', 'productId', 'marketplace', 'quantity', 'unitPrice', ...expenseKinds];
    if (Object.keys(data).some((key) => !allowed.includes(key)))
      throw new BusinessError('В операции есть неизвестные поля.');
    const date = requireDate(data.date);
    const { productId } = data;
    if (
      typeof productId !== 'string' ||
      !db.prepare('SELECT 1 FROM products WHERE id=?').get(productId)
    )
      throw new BusinessError('Выберите товар из справочника.');
    const quantity = number(data.quantity, 'Количество', 1, 100000);
    let insert;
    if (kind === 'receipt') {
      const cost = number(data.unitCost, 'Цена закупки (коп.)', 0, 100000000);
      insert = db
        .prepare('INSERT INTO receipts(date,product_id,quantity,unit_cost) VALUES(?,?,?,?)')
        .run(date, productId, quantity, cost);
    } else {
      const price = number(data.unitPrice, 'Цена продажи (коп.)', 0, 100000000);
      const market = data.marketplace;
      if (!['ozon', 'wb'].includes(market))
        throw new BusinessError('Выберите Ozon или Wildberries.');
      const listing = db
        .prepare(
          'SELECT external_sku FROM marketplace_listings WHERE product_id=? AND marketplace=? ORDER BY external_sku LIMIT 1',
        )
        .get(productId, market);
      if (!listing) throw new BusinessError('Для товара нет карточки на выбранном маркетплейсе.');
      const fees = expenseKinds.map((k) =>
        number(Object.hasOwn(data, k) ? data[k] : 0, 'Расходы (коп.)', 0, 100000000),
      );
      insert = db
        .prepare(
          'INSERT INTO sales(date,product_id,marketplace,external_sku,quantity,unit_price) VALUES(?,?,?,?,?,?)',
        )
        .run(date, productId, market, listing.external_sku, quantity, price);
      const put = db.prepare('INSERT INTO sale_expenses(sale_id,kind,amount) VALUES(?,?,?)');
      expenseKinds.forEach((k, i) => put.run(insert.lastInsertRowid, k, fees[i]));
    }
    // Guard exact JSON/JS arithmetic: the sum of all nonnegative money flows bounds
    // every downstream subtotal and subtraction. The previous transaction satisfied
    // the bound, and an individual input is bounded to 10^13 kopecks.
    const { envelope } = db
      .prepare(
        `SELECT
      COALESCE((SELECT SUM(quantity*unit_cost) FROM receipts),0) +
      COALESCE((SELECT SUM(quantity*unit_price) FROM sales),0) +
      COALESCE((SELECT SUM(amount) FROM sale_expenses),0) AS envelope`,
      )
      .get();
    if (envelope > 4_000_000_000_000_000)
      throw new BusinessError('Превышен лимит денежного оборота прототипа.');
    rebuild(productId);
    return { id: Number(insert.lastInsertRowid) };
  }

  try {
    transaction(true, () => {
      if (db.prepare('SELECT id FROM products LIMIT 1').get()) return;
      const addProduct = db.prepare('INSERT INTO products(id,sku,name) VALUES(?,?,?)');
      const addListing = db.prepare(
        'INSERT INTO marketplace_listings(marketplace,external_sku,product_id) VALUES(?,?,?)',
      );
      for (const [id, sku, name, ozon, wb] of [
        ['a', 'EXP-A', 'Товар А', 'OZ-A-001', 'WB-A-101'],
        ['b', 'EXP-B', 'Товар Б', 'OZ-B-002', 'WB-B-102'],
      ]) {
        addProduct.run(id, sku, name);
        addListing.run('ozon', ozon, id);
        addListing.run('wb', wb, id);
      }
      for (const [d, p, q, c] of [
        ['01', 'a', 1, 80000],
        ['03', 'a', 3, 100000],
        ['04', 'b', 5, 60000],
      ])
        register('receipt', { date: '2026-12-' + d, productId: p, quantity: q, unitCost: c });
      for (const [d, p, m, q, c, f, l, a] of [
        ['05', 'a', 'ozon', 2, 150000, 30000, 10000, 15000],
        ['06', 'a', 'wb', 1, 150000, 15000, 5000, 10000],
        ['07', 'b', 'ozon', 2, 120000, 24000, 12000, 8000],
      ])
        register('sale', {
          date: '2026-12-' + d,
          productId: p,
          marketplace: m,
          quantity: q,
          unitPrice: c,
          commission: f,
          logistics: l,
          advertising: a,
        });
    });
  } catch (e) {
    db.close();
    throw e;
  }

  function readReport(options = {}) {
    return transaction(false, () => {
      const bounds = {
        ...db
          .prepare(
            `SELECT MIN(date) AS "from",MAX(date) AS "to" FROM
        (SELECT date FROM receipts UNION ALL SELECT date FROM sales)`,
          )
          .get(),
      };
      const lower = options.from == null ? null : requireDate(options.from);
      const upper = options.to == null ? null : requireDate(options.to);
      const from = lower ?? (upper && upper < bounds.from ? upper : bounds.from);
      const to = upper ?? (lower && lower > bounds.to ? lower : bounds.to);
      if (from > to) throw new BusinessError('Начало периода не может быть позже окончания.');
      const catalogue = products(),
        names = new Map(catalogue.map((p) => [p.id, p.name]));
      const parts = db.prepare(reportSql).all({ from, to });
      const take = (r) =>
        withMargin(r ? Object.fromEntries(metrics.map((k) => [k, r[k]])) : empty());
      const find = (dim, key) => parts.find((r) => r.dimension === dim && r.key === key);
      const totals = take(find('total', ''));
      const byProduct = catalogue.map((p) => ({
        productId: p.id,
        productName: p.name,
        ...take(find('product', p.id)),
      }));
      const byMarketplace = ['ozon', 'wb'].map((m) => ({
        marketplace: m,
        ...take(find('marketplace', m)),
      }));
      const daily = parts
        .filter((r) => r.dimension === 'day')
        .map((r) => ({ date: r.key, ...take(r) }));
      const receipts = db
        .prepare(
          `SELECT r.id,r.date,r.product_id AS productId,p.name AS productName,
        r.quantity,r.unit_cost AS unitCost,r.quantity*r.unit_cost AS value FROM receipts r
        JOIN products p ON p.id=r.product_id WHERE r.date BETWEEN ? AND ? ORDER BY r.date DESC,r.id DESC`,
        )
        .all(from, to);
      const splits = db
        .prepare(
          `SELECT a.sale_id AS saleId,r.id AS receiptId,r.date,a.quantity,r.unit_cost AS unitCost,
        a.quantity*r.unit_cost AS value FROM fifo_allocations a JOIN receipts r ON r.id=a.receipt_id
        JOIN sales s ON s.id=a.sale_id WHERE s.date BETWEEN ? AND ? ORDER BY s.id,r.date,r.id`,
        )
        .all(from, to);
      const allocations = new Map();
      for (const { saleId, ...lot } of splits) {
        if (!allocations.has(saleId)) allocations.set(saleId, []);
        allocations.get(saleId).push(lot);
      }
      const sales = db
        .prepare(
          'SELECT * FROM sale_financials WHERE date BETWEEN ? AND ? ORDER BY date DESC,id DESC',
        )
        .all(from, to)
        .map((s) => ({
          id: s.id,
          date: s.date,
          productId: s.product_id,
          productName: s.product_name,
          marketplace: s.marketplace,
          unitPrice: s.unit_price,
          ...take(s),
          allocations: allocations.get(s.id) ?? [],
        }));
      const items = catalogue.map((p) => ({
        productId: p.id,
        productName: names.get(p.id),
        quantity: 0,
        value: 0,
        lots: [],
      }));
      const byId = new Map(items.map((item) => [item.productId, item]));
      for (const { productId, ...lot } of db.prepare(inventorySql).all(to, to)) {
        const value = lot.quantity * lot.unitCost,
          item = byId.get(productId);
        item.lots.push({ ...lot, value });
        item.quantity += lot.quantity;
        item.value += value;
      }
      return {
        period: { from, to },
        bounds,
        products: catalogue,
        totals,
        byProduct,
        byMarketplace,
        daily,
        receipts,
        sales,
        inventory: {
          quantity: items.reduce((s, i) => s + i.quantity, 0),
          value: items.reduce((s, i) => s + i.value, 0),
          items,
        },
      };
    });
  }

  return {
    products,
    report: readReport,
    addReceipt: (data) => transaction(true, () => register('receipt', data)),
    addSale: (data) => transaction(true, () => register('sale', data)),
    close: () => db.close(),
  };
}
