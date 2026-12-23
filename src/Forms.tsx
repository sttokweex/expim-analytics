import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Icon } from './icons';
import { api, dateLabel, money, readKopecks } from './api';
import type { Dates, Product } from './api';
export function Dialog({
  title,
  kicker = 'РАБОЧЕЕ ПРОСТРАНСТВО',
  onClose,
  children,
}: {
  title: string;
  kicker?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current!;
    const previous = document.activeElement as HTMLElement | null;
    d.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      d.close();
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) {
          const box = ref.current!.getBoundingClientRect();
          if (
            e.clientX < box.left ||
            e.clientX > box.right ||
            e.clientY < box.top ||
            e.clientY > box.bottom
          )
            onClose();
        }
      }}
    >
      <div className="dialog-head">
        <div>
          <div className="eyebrow">
            <i />
            {kicker}
          </div>
          <h2 id={id}>{title}</h2>
        </div>
        <button
          autoFocus
          className="icon-btn"
          type="button"
          aria-label="Закрыть окно"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}
export function PeriodForm({
  current,
  bounds,
  apply,
  onClose,
}: {
  current: Dates;
  bounds: Dates;
  apply: (d: Dates) => void;
  onClose: () => void;
}) {
  const [from, setFrom] = useState(current.from || bounds.from || '');
  const [to, setTo] = useState(current.to || bounds.to || '');
  const [error, setError] = useState('');
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!from || !to || from > to) {
      setError('Начало периода не должно быть позже окончания.');
      return;
    }
    apply({ from, to });
    onClose();
  }
  return (
    <Dialog title="Период отчёта" kicker="ФИЛЬТР" onClose={onClose}>
      <form onSubmit={submit}>
        <p className="dialog-lead">
          Продажи и поступления показываются за выбранные даты включительно. Остатки рассчитываются
          на конец периода.
        </p>
        <div className="form-grid">
          <label>
            С даты
            <input type="date" required value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            По дату
            <input type="date" required value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
        {bounds.from && (
          <p className="field-note">
            Операции в базе: {dateLabel(bounds.from, true)} — {dateLabel(bounds.to, true)}
          </p>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button
            type="button"
            className="btn quiet"
            onClick={() => {
              apply({ from: '', to: '' });
              onClose();
            }}
          >
            Весь период
          </button>
          <button className="btn primary">Применить</button>
        </div>
      </form>
    </Dialog>
  );
}
type Mode = 'receipt' | 'sale';
export function OperationForm({
  products,
  initialDate,
  done,
  onClose,
}: {
  products: Product[];
  initialDate: string;
  done: (date: string, mode: Mode) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<Mode>('receipt'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [date, setDate] = useState(initialDate),
    [productId, setProductId] = useState(products[0]?.id || ''),
    [marketplace, setMarketplace] = useState('ozon');
  const [qty, setQty] = useState('1'),
    [price, setPrice] = useState(''),
    [commission, setCommission] = useState('0'),
    [logistics, setLogistics] = useState('0'),
    [advertising, setAdvertising] = useState('0');
  const cost = readKopecks(price);
  const total = Number(qty) * (cost || 0);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError('');
    const number = Number(qty);
    if (
      !date ||
      !productId ||
      !Number.isInteger(number) ||
      number < 1 ||
      number > 100000 ||
      cost === null ||
      cost > 100000000
    ) {
      setError(
        'Укажите дату, товар и количество от 1 до 100 000. Цена: от 0 до 1 000 000 ₽ с точностью до копейки.',
      );
      return;
    }
    const fees = [commission, logistics, advertising].map((x) => readKopecks(x || '0'));
    if (mode === 'sale' && fees.some((v) => v === null || v > 100000000)) {
      setError('Каждый расход: от 0 до 1 000 000 ₽ с точностью до копейки.');
      return;
    }
    setBusy(true);
    try {
      const base = { date, productId, quantity: number };
      await api('/api/' + (mode === 'receipt' ? 'receipts' : 'sales'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          mode === 'receipt'
            ? { ...base, unitCost: cost }
            : {
                ...base,
                marketplace,
                unitPrice: cost,
                commission: fees[0],
                logistics: fees[1],
                advertising: fees[2],
              },
        ),
      });
      done(date, mode);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить операцию.');
      setBusy(false);
    }
  }
  function setType(m: Mode) {
    setMode(m);
    setError('');
    setPrice('');
  }
  return (
    <Dialog
      title="Новая операция"
      kicker="ЖУРНАЛ"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <div className="seg mode-switch" aria-label="Вид новой операции">
            <button
              type="button"
              className={mode === 'receipt' ? 'active' : ''}
              aria-pressed={mode === 'receipt'}
              onClick={() => setType('receipt')}
            >
              <Icon name="inventory" size={16} />
              Поступление
            </button>
            <button
              type="button"
              className={mode === 'sale' ? 'active' : ''}
              aria-pressed={mode === 'sale'}
              onClick={() => setType('sale')}
            >
              <Icon name="cash" size={16} />
              Продажа
            </button>
          </div>
          <p className="dialog-lead">
            {mode === 'receipt'
              ? 'Создаёт партию по указанной закупочной цене.'
              : 'Себестоимость будет списана из самых ранних доступных партий товара.'}
          </p>
          <div className="form-grid">
            <label>
              Дата операции
              <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label>
              Товар
              <select required value={productId} onChange={(e) => setProductId(e.target.value)}>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Количество, шт.
              <input
                type="number"
                step="1"
                min="1"
                max="100000"
                required
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
            </label>
            <label>
              {mode === 'receipt' ? 'Цена закупки, ₽/шт.' : 'Цена продажи, ₽/шт.'}
              <input
                inputMode="decimal"
                required
                placeholder="0,00"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </label>
            {mode === 'sale' && (
              <>
                <label className="full">
                  Маркетплейс
                  <select value={marketplace} onChange={(e) => setMarketplace(e.target.value)}>
                    <option value="ozon">Ozon</option>
                    <option value="wb">Wildberries</option>
                  </select>
                </label>
                <div className="field-subtitle full">
                  <b>Расходы за всю продажу</b>
                  <span>Не за единицу товара</span>
                </div>
                <div className="fee-fields full">
                  {(
                    [
                      [commission, setCommission, 'Комиссия'],
                      [logistics, setLogistics, 'Логистика'],
                      [advertising, setAdvertising, 'Реклама'],
                    ] as const
                  ).map(([v, set, label]) => (
                    <label key={label}>
                      {label}, ₽
                      <input inputMode="decimal" value={v} onChange={(e) => set(e.target.value)} />
                    </label>
                  ))}
                </div>
              </>
            )}
          </div>
          <div className="form-summary">
            <span>{mode === 'receipt' ? 'Стоимость поступления' : 'Выручка до расходов'}</span>
            <b>{cost !== null && Number.isSafeInteger(total) ? money(total) : '—'}</b>
          </div>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="dialog-actions">
            <button type="button" onClick={onClose} className="btn quiet">
              Отмена
            </button>
            <button className="btn primary" disabled={busy}>
              {busy ? 'Сохраняем…' : 'Сохранить операцию'}
            </button>
          </div>
        </fieldset>
      </form>
    </Dialog>
  );
}
