import { useState } from 'react';
import { dateLabel, money, channelName } from './api';
import type { Report, Receipt, Sale, Stock } from './api';
import { Icon } from './icons';
import { Blank, ChannelBadge } from './Overview';
import type { Inspect } from './Overview';
export function AllocationList({
  lots,
  stock = false,
}: {
  lots: Sale['allocations'];
  stock?: boolean;
}) {
  return (
    <div className="lots">
      {lots.map((l, i) => (
        <div className="lot-row" key={String(l.receiptId) + '-' + i}>
          <span>
            <b>Партия №{l.receiptId}</b>
            <small>{dateLabel(l.date, true)}</small>
          </span>
          <span>
            {l.quantity} шт. × {money(l.unitCost)}
          </span>
          <strong>{money(l.value)}</strong>
        </div>
      ))}
      {!lots.length && <p className="muted">{stock ? 'Нет доступных партий.' : 'Нет списаний.'}</p>}
    </div>
  );
}
export function SaleDetail({ s }: { s: Sale }) {
  const rows = [
    ['Выручка (' + s.quantity + ' шт. × ' + money(s.unitPrice) + ')', s.revenue],
    ['Себестоимость FIFO', -s.cogs],
    ['Комиссия', -s.commission],
    ['Логистика', -s.logistics],
    ['Реклама', -s.advertising],
  ] as const;
  return (
    <>
      <p className="detail-info">
        {dateLabel(s.date, true)} · {channelName(s.marketplace)} · {s.productName}
      </p>
      <div className="formula">
        {rows.map(([t, v]) => (
          <div key={t}>
            <span>{t}</span>
            <b>{money(v)}</b>
          </div>
        ))}
        <div className="total-line">
          <strong>Прибыль</strong>
          <strong>{money(s.profit)}</strong>
        </div>
      </div>
      <h3>Списание из партий FIFO</h3>
      <AllocationList lots={s.allocations} />
    </>
  );
}
export function ReceiptDetail({ r }: { r: Receipt }) {
  return (
    <>
      <p className="detail-info">
        {dateLabel(r.date, true)} · {r.productName}
      </p>
      <div className="formula">
        <div>
          <span>Количество</span>
          <b>{r.quantity} шт.</b>
        </div>
        <div>
          <span>Цена закупки за единицу</span>
          <b>{money(r.unitCost)}</b>
        </div>
        <div className="total-line">
          <strong>Стоимость поступления</strong>
          <strong>{money(r.value)}</strong>
        </div>
      </div>
      <p className="note">
        Поступление формирует отдельную партию. Её стоимость списывается в порядке FIFO по мере
        продаж.
      </p>
    </>
  );
}
export function StockDetail({ item }: { item: Stock }) {
  return (
    <>
      <p className="detail-info">
        Остаток: {item.quantity} шт. · {money(item.value)}
      </p>
      <h3>Открытые партии</h3>
      <AllocationList lots={item.lots} stock />
    </>
  );
}

export function Operations({ r, inspect }: { r: Report; inspect: Inspect }) {
  const [kind, setKind] = useState('all');
  const all = [
    ...r.receipts.map((row) => ({ row, type: 'receipt' as const })),
    ...r.sales.map((row) => ({ row, type: 'sale' as const })),
  ].sort(
    (a, b) =>
      b.row.date.localeCompare(a.row.date) ||
      String(b.row.id).localeCompare(String(a.row.id), undefined, { numeric: true }),
  );
  const rows = all.filter((x) => kind === 'all' || x.type === kind);
  return (
    <section className="card">
      <div className="ledger-head">
        <div>
          <div className="eyebrow">
            <i />
            УЧЁТ
          </div>
          <h2>Журнал операций</h2>
          <p>Продажи и закупки за выбранный период</p>
        </div>
        <div className="seg" aria-label="Тип операций">
          {[
            ['all', 'Все'],
            ['receipt', 'Поступления'],
            ['sale', 'Продажи'],
          ].map(([k, l]) => (
            <button
              className={kind === k ? 'active' : ''}
              type="button"
              aria-pressed={kind === k}
              key={k}
              onClick={() => setKind(k)}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
      {rows.length === 0 ? (
        <Blank />
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Дата / операция</th>
                <th>Товар</th>
                <th>Площадка</th>
                <th className="num">Кол-во</th>
                <th className="num">Сумма</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ type, row }) => (
                <tr key={type + row.id}>
                  <th scope="row">
                    <button
                      className="row-title"
                      onClick={() => inspect({ kind: type, value: row.id })}
                    >
                      <span className={'kind-mark ' + type}>
                        <Icon name={type === 'sale' ? 'cash' : 'inventory'} size={16} />
                      </span>
                      <span>
                        <b>
                          {type === 'sale' ? 'Продажа' : 'Поступление'} №{row.id}
                        </b>
                        <small>{dateLabel(row.date, true)}</small>
                      </span>
                    </button>
                  </th>
                  <td>{row.productName}</td>
                  <td>
                    {'marketplace' in row ? (
                      <ChannelBadge name={row.marketplace} />
                    ) : (
                      <span className="muted">Закупка</span>
                    )}
                  </td>
                  <td className="num">{row.quantity}</td>
                  <td className="num strong">
                    {money('revenue' in row ? row.revenue : row.value)}
                  </td>
                  <td>
                    <button
                      aria-label={
                        'Детали: ' + (type === 'sale' ? 'продажа' : 'поступление') + ' №' + row.id
                      }
                      className="detail-link"
                      onClick={() => inspect({ kind: type, value: row.id })}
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
  );
}
export function Inventory({ r, inspect }: { r: Report; inspect: Inspect }) {
  return (
    <>
      <div className="stock-intro">
        <div>
          <div className="eyebrow">
            <i />
            СКЛАДСКАЯ СТОИМОСТЬ
          </div>
          <strong>{money(r.inventory.value)}</strong>
          <p>В открытых партиях на {dateLabel(r.period.to, true)}</p>
        </div>
        <div className="stock-count">
          <Icon name="layer" size={24} />
          <span>
            <b>{r.inventory.quantity} шт.</b>
            <small>на складе</small>
          </span>
        </div>
      </div>
      <section className="card">
        <div className="card-head">
          <div className="eyebrow">
            <i />
            ПАРТИОННЫЙ УЧЁТ
          </div>
          <h2>Остатки по товарам</h2>
          <p>Нажмите на товар, чтобы увидеть оставшиеся партии и цены закупки.</p>
        </div>
        {!r.inventory.items.length ? (
          <Blank
            title="На эту дату нет товарных остатков"
            text="Проверьте конец периода или зарегистрируйте поступление."
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Товар</th>
                  <th className="num">Открытых партий</th>
                  <th className="num">Остаток, шт.</th>
                  <th className="num">Стоимость</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {r.inventory.items.map((s) => (
                  <tr key={s.productId}>
                    <th>
                      <button
                        className="row-title"
                        onClick={() => inspect({ kind: 'stock', value: s.productId })}
                      >
                        <span className="product-tile">
                          <Icon name="inventory" size={17} />
                        </span>
                        <b>{s.productName}</b>
                      </button>
                    </th>
                    <td className="num">{s.lots.length}</td>
                    <td className="num">{s.quantity}</td>
                    <td className="num strong">{money(s.value)}</td>
                    <td>
                      <button
                        className="detail-link"
                        aria-label={'Партии: ' + s.productName}
                        onClick={() => inspect({ kind: 'stock', value: s.productId })}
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
      <div className="report-foot">
        <Icon name="info" size={14} />
        Начало периода не влияет на остаток. Учтены все движения до конца выбранного дня.
      </div>
    </>
  );
}
