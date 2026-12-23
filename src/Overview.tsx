import type { MetricKey, Report, View } from './api';
import { channelName, dateLabel, money, pct } from './api';
import { Icon } from './icons';
import type { IconName } from './icons';

export type Drill =
  | { kind: 'metric'; metric: MetricKey }
  | { kind: 'product'; value: string }
  | { kind: 'channel'; value: string }
  | { kind: 'sale'; value: string | number }
  | { kind: 'receipt'; value: string | number }
  | { kind: 'stock'; value: string };
export type Inspect = (d: Drill) => void;
export function ChannelBadge({ name }: { name: 'ozon' | 'wb' }) {
  return (
    <span className={'channel ch-' + name}>
      <i aria-hidden="true" />
      {channelName(name)}
    </span>
  );
}
export function Blank({
  title = 'За этот период данных нет',
  text = 'Выберите другой период или добавьте операцию.',
}: {
  title?: string;
  text?: string;
}) {
  return (
    <div className="blank">
      <Icon name="empty" size={24} />
      <strong>{title}</strong>
      <span>{text}</span>
    </div>
  );
}
function Stat({
  title,
  value,
  note,
  icon,
  primary,
  onClick,
}: {
  title: string;
  value: string;
  note: string;
  icon: IconName;
  primary?: boolean;
  onClick: () => void;
}) {
  return (
    <button className={'stat' + (primary ? ' featured' : '')} onClick={onClick}>
      <span className="stat-top">
        <span className="stat-ico">
          <Icon name={icon} size={16} />
        </span>
        {title}
        <Icon name="north" size={13} />
      </span>
      <strong>{value}</strong>
      <small>{note}</small>
    </button>
  );
}

function ProfitBridge({ r, inspect }: { r: Report; inspect: Inspect }) {
  const t = r.totals;
  const afterCogs = t.revenue - t.cogs;
  const stages = [
    {
      key: 'revenue',
      label: 'Выручка',
      start: 0,
      end: t.revenue,
      amount: t.revenue,
      color: 'bridge-rev',
    },
    {
      key: 'cogs',
      label: 'Себестоимость',
      start: t.revenue,
      end: afterCogs,
      amount: -t.cogs,
      color: 'bridge-cost',
    },
    {
      key: 'expenses',
      label: 'Расходы',
      start: afterCogs,
      end: t.profit,
      amount: -t.expenses,
      color: 'bridge-fee',
    },
    {
      key: 'profit',
      label: 'Прибыль',
      start: 0,
      end: t.profit,
      amount: t.profit,
      color: t.profit < 0 ? 'bridge-neg' : 'bridge-profit',
    },
  ] as const;
  const max = Math.max(1, ...stages.flatMap((x) => [x.start, x.end])),
    min = Math.min(0, ...stages.flatMap((x) => [x.start, x.end]));
  const pos = (n: number) => 8 + ((n - min) / (max - min)) * 68;
  return (
    <section className="card bridge">
      <div className="card-head">
        <div className="eyebrow">
          <i />
          ФИНАНСОВЫЙ РЕЗУЛЬТАТ
        </div>
        <h2>От выручки к прибыли</h2>
        <p>Как продажи превращаются в результат периода</p>
      </div>
      {r.sales.length === 0 ? (
        <Blank />
      ) : (
        <>
          <div className="bridge-chart" aria-label="Вклад показателей в прибыль">
            <div className="bridge-grid">
              <i />
              <i />
              <i />
            </div>
            <div className="zero-line" style={{ bottom: pos(0) + '%' }} />
            {stages.map((s, i) => {
              const lo = pos(Math.min(s.start, s.end)),
                hi = pos(Math.max(s.start, s.end));
              return (
                <button
                  className="bridge-stage"
                  key={s.key}
                  aria-label={s.label + ': ' + money(s.amount) + '. Детализация'}
                  onClick={() => inspect({ kind: 'metric', metric: s.key })}
                >
                  <span className="bridge-val" style={{ bottom: 'calc(' + hi + '% + 6px)' }}>
                    {money(s.amount)}
                  </span>
                  <span
                    className={'bridge-col ' + s.color}
                    style={{ bottom: lo + '%', height: 'max(2px, ' + (hi - lo) + '%)' }}
                  />
                  {i < 3 && <span className="bridge-link" style={{ bottom: pos(s.end) + '%' }} />}
                </button>
              );
            })}
          </div>
          <div className="bridge-labels">
            {stages.map((s) => (
              <span key={s.key}>{s.label}</span>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export default function Overview({
  r,
  inspect,
  navigate,
}: {
  r: Report;
  inspect: Inspect;
  navigate: (v: View) => void;
}) {
  const t = r.totals;
  const channels = [...r.byMarketplace]
    .filter((c) => c.quantity > 0)
    .sort((a, b) => b.revenue - a.revenue);
  const products = [...r.byProduct]
    .filter((p) => p.quantity > 0)
    .sort((a, b) => b.profit - a.profit);
  const costs = [
    ['commission', 'Комиссия'],
    ['logistics', 'Логистика'],
    ['advertising', 'Реклама'],
  ] as const;
  return (
    <>
      <div className="stat-grid" aria-label="Ключевые показатели">
        <Stat
          primary
          title="Прибыль"
          value={money(t.profit)}
          note="После себестоимости и расходов"
          icon="profit"
          onClick={() => inspect({ kind: 'metric', metric: 'profit' })}
        />
        <Stat
          title="Выручка"
          value={money(t.revenue)}
          note={'Продано единиц: ' + t.quantity}
          icon="cash"
          onClick={() => inspect({ kind: 'metric', metric: 'revenue' })}
        />
        <Stat
          title="Маржинальность"
          value={t.revenue ? pct(t.margin) : '—'}
          note="Прибыль / выручка"
          icon="margin"
          onClick={() => inspect({ kind: 'metric', metric: 'margin' })}
        />
        <Stat
          title="Деньги в запасах"
          value={money(r.inventory.value)}
          note={'На конец периода · ' + r.inventory.quantity + ' шт.'}
          icon="inventory"
          onClick={() => navigate('inventory')}
        />
      </div>
      <div className="report-grid">
        <ProfitBridge r={r} inspect={inspect} />
        <section className="card market-card">
          <div className="card-head">
            <div className="eyebrow">
              <i />
              КАНАЛЫ ПРОДАЖ
            </div>
            <h2>Маркетплейсы</h2>
            <p>Доля выручки и прибыль по площадкам</p>
          </div>
          {!channels.length ? (
            <Blank />
          ) : (
            <>
              {t.revenue > 0 ? (
                <div className="channel-bars" aria-hidden="true">
                  {channels.map((c) => (
                    <span
                      key={c.marketplace}
                      className={'bar-' + c.marketplace}
                      style={{ flex: c.revenue / t.revenue }}
                    />
                  ))}
                </div>
              ) : (
                <p className="no-share">Нет выручки для расчёта долей.</p>
              )}
              <div className="channel-list">
                {channels.map((c) => (
                  <button
                    key={c.marketplace}
                    className="channel-row"
                    onClick={() => inspect({ kind: 'channel', value: c.marketplace })}
                  >
                    <span>
                      <ChannelBadge name={c.marketplace} />
                      <small>{t.revenue ? pct((c.revenue / t.revenue) * 100) : '—'} выручки</small>
                    </span>
                    <span className="money-right">
                      <strong>{money(c.profit)}</strong>
                      <small>прибыль</small>
                    </span>
                    <Icon name="right" size={15} />
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
        <section className="card products-card">
          <div className="card-head">
            <div className="eyebrow">
              <i />
              АССОРТИМЕНТ
            </div>
            <h2>Прибыль по товарам</h2>
            <p>От большего вклада к меньшему</p>
          </div>
          {!products.length ? (
            <Blank />
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Товар</th>
                    <th className="num">Выручка</th>
                    <th className="num">Прибыль</th>
                    <th className="num">Маржа</th>
                    <th>
                      <span className="sr">Подробнее</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((p) => (
                    <tr key={p.productId}>
                      <th scope="row">
                        <button
                          className="row-title"
                          onClick={() => inspect({ kind: 'product', value: p.productId })}
                        >
                          <span className="product-tile">
                            <Icon name="inventory" size={16} />
                          </span>
                          <span>
                            <b>{p.productName}</b>
                            <small>{p.quantity} шт. продано</small>
                          </span>
                        </button>
                      </th>
                      <td className="num">{money(p.revenue)}</td>
                      <td className={'num strong ' + (p.profit < 0 ? 'neg' : 'pos')}>
                        {money(p.profit)}
                      </td>
                      <td className="num">{pct(p.margin)}</td>
                      <td>
                        <button
                          className="detail-link"
                          aria-label={'Расчёт: ' + p.productName}
                          onClick={() => inspect({ kind: 'product', value: p.productId })}
                        >
                          <Icon name="right" size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="card costs-card">
          <div className="card-head">
            <div className="eyebrow">
              <i />
              ЗАТРАТЫ
            </div>
            <h2>Расходы площадок</h2>
            <p>Без закупочной стоимости товаров</p>
          </div>
          <div className="cost-total">
            {money(t.expenses)} <span>всего</span>
          </div>
          <div className="cost-items">
            {[...costs]
              .sort((a, b) => t[b[0]] - t[a[0]])
              .map(([k, label]) => (
                <button
                  key={k}
                  className="cost-item"
                  onClick={() => inspect({ kind: 'metric', metric: k })}
                >
                  <span className="cost-item-top">
                    <span>{label}</span>
                    <b>{money(t[k])}</b>
                  </span>
                  <span className="cost-track">
                    <i style={{ width: (t.expenses ? (t[k] / t.expenses) * 100 : 0) + '%' }} />
                  </span>
                </button>
              ))}
          </div>
        </section>
      </div>
      <div className="report-foot">
        <Icon name="info" size={14} />
        <span>
          Учёт по FIFO. Налоги и общехозяйственные расходы не включены. Запасы на{' '}
          {dateLabel(r.period.to, true)}.
        </span>
      </div>
    </>
  );
}
