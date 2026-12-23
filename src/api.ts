export type Channel = 'ozon' | 'wb';
export type View = 'overview' | 'operations' | 'inventory';
export type Metrics = {
  quantity: number;
  revenue: number;
  cogs: number;
  commission: number;
  logistics: number;
  advertising: number;
  expenses: number;
  profit: number;
  margin: number | null;
};
export type Product = { id: string; name: string; sku: string };
export type Lot = {
  receiptId: number | string;
  date: string;
  quantity: number;
  unitCost: number;
  value: number;
};
export type Receipt = {
  id: number | string;
  date: string;
  productId: string;
  productName: string;
  quantity: number;
  unitCost: number;
  value: number;
};
export type Sale = Metrics & {
  id: number | string;
  date: string;
  productId: string;
  productName: string;
  marketplace: Channel;
  unitPrice: number;
  allocations: Lot[];
};
export type Stock = {
  productId: string;
  productName: string;
  quantity: number;
  value: number;
  lots: Lot[];
};
export type Dates = { from: string; to: string };
export type Report = {
  period: Dates;
  bounds: Dates;
  products: Product[];
  totals: Metrics;
  byProduct: (Metrics & { productId: string; productName: string })[];
  byMarketplace: (Metrics & { marketplace: Channel })[];
  daily: (Metrics & { date: string })[];
  inventory: { quantity: number; value: number; items: Stock[] };
  receipts: Receipt[];
  sales: Sale[];
};
export type MetricKey =
  | 'revenue'
  | 'cogs'
  | 'expenses'
  | 'profit'
  | 'margin'
  | 'commission'
  | 'logistics'
  | 'advertising';
export const names: Record<MetricKey, string> = {
  revenue: 'Выручка',
  cogs: 'Себестоимость FIFO',
  expenses: 'Расходы площадок',
  profit: 'Прибыль',
  margin: 'Маржинальность',
  commission: 'Комиссия',
  logistics: 'Логистика',
  advertising: 'Реклама',
};
export const channelName = (ch: Channel) => (ch === 'ozon' ? 'Ozon' : 'Wildberries');
const currency = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const percent = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
export const money = (v: number) => currency.format(v / 100);
export const pct = (v: number | null) => (v == null ? '—' : percent.format(v) + '%');
export function dateLabel(iso: string, year = false) {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    ...(year ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  })
    .format(new Date(Date.UTC(y, m - 1, d)))
    .replace(/ г\.$/, '')
    .replace(/\.(?=\s|$)/, '');
}
export function periodLabel(p: Dates) {
  if (!p.from || !p.to) return 'Весь период';
  if (p.from === p.to) return dateLabel(p.to, true);
  if (p.from.slice(0, 7) === p.to.slice(0, 7))
    return Number(p.from.slice(-2)) + ' – ' + dateLabel(p.to, true);
  return dateLabel(p.from, p.from.slice(0, 4) !== p.to.slice(0, 4)) + ' – ' + dateLabel(p.to, true);
}
export function readKopecks(s: string): number | null {
  const v = s.trim().replace(',', '.');
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(v)) return null;
  const [whole, frac = ''] = v.split('.');
  const n = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return Number.isSafeInteger(n) ? n : null;
}
export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw Error(
      typeof data.error === 'string'
        ? data.error
        : 'Не удалось получить данные. Попробуйте ещё раз.',
    );
  return data as T;
}
