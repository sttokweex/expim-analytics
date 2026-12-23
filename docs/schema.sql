-- Executed on first start; monetary amounts are integer kopecks, never floats.
-- Domain keys are shared across channels. On equal dates all receipts are
-- available before sales, and rows of the same kind use their insertion ID.
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY NOT NULL,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS marketplace_listings (
  marketplace TEXT NOT NULL CHECK (marketplace IN ('ozon','wb')),
  external_sku TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  PRIMARY KEY (marketplace, external_sku),
  UNIQUE (marketplace, external_sku, product_id)
) STRICT;

CREATE TABLE IF NOT EXISTS receipts (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 100000),
  unit_cost INTEGER NOT NULL CHECK (unit_cost BETWEEN 0 AND 100000000)
) STRICT;
CREATE INDEX IF NOT EXISTS receipts_fifo ON receipts(product_id,date,id);
CREATE INDEX IF NOT EXISTS receipts_period ON receipts(date,id);

CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  marketplace TEXT NOT NULL CHECK (marketplace IN ('ozon','wb')),
  external_sku TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 100000),
  unit_price INTEGER NOT NULL CHECK (unit_price BETWEEN 0 AND 100000000),
  FOREIGN KEY (marketplace,external_sku,product_id)
    REFERENCES marketplace_listings(marketplace,external_sku,product_id)
) STRICT;
CREATE INDEX IF NOT EXISTS sales_fifo ON sales(product_id,date,id);
CREATE INDEX IF NOT EXISTS sales_period ON sales(date,id);

-- Each expense is the TOTAL for the sale, not a per-unit amount.
CREATE TABLE IF NOT EXISTS sale_expenses (
  sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('commission','logistics','advertising')),
  amount INTEGER NOT NULL CHECK (amount BETWEEN 0 AND 100000000),
  PRIMARY KEY (sale_id,kind)
) STRICT;
-- Derived ledger, rebuilt inside the same transaction as the business event.
CREATE TABLE IF NOT EXISTS fifo_allocations (
  sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  receipt_id INTEGER NOT NULL REFERENCES receipts(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (sale_id,receipt_id)
) STRICT;
CREATE INDEX IF NOT EXISTS fifo_lot ON fifo_allocations(receipt_id,sale_id);

-- Aggregate expenses and allocations independently: joining raw rows first
-- would multiply expenses for a sale that spans multiple receipt lots.
CREATE VIEW IF NOT EXISTS sale_financials AS
WITH costs AS (
  SELECT a.sale_id, SUM(a.quantity*r.unit_cost) AS cogs
  FROM fifo_allocations a JOIN receipts r ON r.id=a.receipt_id GROUP BY a.sale_id
), fees AS (
  SELECT sale_id,
    SUM(CASE WHEN kind='commission' THEN amount ELSE 0 END) AS commission,
    SUM(CASE WHEN kind='logistics' THEN amount ELSE 0 END) AS logistics,
    SUM(CASE WHEN kind='advertising' THEN amount ELSE 0 END) AS advertising,
    SUM(amount) AS expenses
  FROM sale_expenses GROUP BY sale_id
), base AS (
  SELECT s.id, s.date, s.product_id, p.name AS product_name, s.marketplace,
    s.quantity, s.unit_price, s.quantity*s.unit_price AS revenue,
    COALESCE(c.cogs,0) AS cogs, COALESCE(f.commission,0) AS commission,
    COALESCE(f.logistics,0) AS logistics, COALESCE(f.advertising,0) AS advertising,
    COALESCE(f.expenses,0) AS expenses
  FROM sales s JOIN products p ON p.id=s.product_id
  LEFT JOIN costs c ON c.sale_id=s.id LEFT JOIN fees f ON f.sale_id=s.id
)
SELECT *,revenue-cogs-expenses AS profit FROM base;
