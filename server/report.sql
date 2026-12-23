-- This query is executed by GET /api/report. FIFO has already been computed
-- across all history; period boundaries apply to recognition of sales only.
WITH period_sales AS (
  SELECT * FROM sale_financials WHERE date BETWEEN :from AND :to
), slices AS (
  SELECT 'total' AS dimension,'' AS key,* FROM period_sales UNION ALL
  SELECT 'product',product_id,* FROM period_sales UNION ALL
  SELECT 'marketplace',marketplace,* FROM period_sales UNION ALL
  SELECT 'day',date,* FROM period_sales
)
SELECT dimension,key,SUM(quantity) AS quantity,SUM(revenue) AS revenue,
       SUM(cogs) AS cogs,SUM(commission) AS commission,SUM(logistics) AS logistics,
       SUM(advertising) AS advertising,SUM(expenses) AS expenses,SUM(profit) AS profit
FROM slices GROUP BY dimension,key ORDER BY dimension,key;
