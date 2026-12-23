import { useEffect, useRef, useState } from 'react';
import { api, channelName, dateLabel, money, names, pct, periodLabel } from './api';
import type { Dates, Metrics, Report, Sale, View } from './api';
import { Icon } from './icons';
import type { IconName } from './icons';
import Overview, { Blank } from './Overview';
import type { Drill } from './Overview';
import { Inventory, Operations, ReceiptDetail, SaleDetail, StockDetail } from './Ledger';
import { Dialog, OperationForm, PeriodForm } from './Forms';
const nav: { id: View; name: string; icon: IconName }[] = [
  { id: 'overview', name: 'Обзор', icon: 'overview' },
  { id: 'operations', name: 'Операции', icon: 'operations' },
  { id: 'inventory', name: 'Запасы', icon: 'inventory' },
];
const titles: Record<View, [string, string]> = {
  overview: ['Финансовый обзор', 'Продажи, прибыль и стоимость остатков в одном отчёте.'],
  operations: ['Операции', 'Поступления и продажи с расшифровкой до первичной операции.'],
  inventory: [
    'Товарные запасы',
    'Сколько средств осталось в товаре и из каких партий сложился остаток.',
  ],
};
function fromHash(): View {
  return nav.find((x) => '#' + x.id === location.hash)?.id || 'overview';
}
const defaultRange: Dates = { from: '', to: '' };
function Breakdown({ detail, r, onClose }: { detail: Drill; r: Report; onClose: () => void }) {
  if (detail.kind === 'sale') {
    const s = r.sales.find((s) => s.id === detail.value);
    return s ? (
      <Dialog title={'Продажа №' + s.id} kicker="ДЕТАЛИ ОПЕРАЦИИ" onClose={onClose}>
        <SaleDetail s={s} />
      </Dialog>
    ) : null;
  }
  if (detail.kind === 'receipt') {
    const row = r.receipts.find((s) => s.id === detail.value);
    return row ? (
      <Dialog title={'Поступление №' + row.id} kicker="ДЕТАЛИ ОПЕРАЦИИ" onClose={onClose}>
        <ReceiptDetail r={row} />
      </Dialog>
    ) : null;
  }
  if (detail.kind === 'stock') {
    const row = r.inventory.items.find((x) => x.productId === detail.value);
    return row ? (
      <Dialog title={row.productName} kicker="ПАРТИИ НА СКЛАДЕ" onClose={onClose}>
        <StockDetail item={row} />
      </Dialog>
    ) : null;
  }
  const metric = detail.kind === 'metric' ? detail.metric : 'profit';
  const group =
    detail.kind === 'product'
      ? r.byProduct.find((x) => x.productId === detail.value)
      : detail.kind === 'channel'
        ? r.byMarketplace.find((x) => x.marketplace === detail.value)
        : null;
  const m: Metrics = group || r.totals;
  const title =
    detail.kind === 'product'
      ? r.products.find((x) => x.id === detail.value)?.name || 'Товар'
      : detail.kind === 'channel'
        ? channelName(detail.value === 'ozon' ? 'ozon' : 'wb')
        : names[metric];
  const rows = r.sales.filter((s) =>
    detail.kind === 'product'
      ? s.productId === detail.value
      : detail.kind === 'channel'
        ? s.marketplace === detail.value
        : true,
  );
  const val = (s: Metrics) => (metric === 'margin' ? pct(s.margin) : money(s[metric]));
  return (
    <Dialog title={title} kicker="ДЕТАЛИЗАЦИЯ ПОКАЗАТЕЛЯ" onClose={onClose}>
      <div className="drill-stat">
        <span>
          {detail.kind === 'metric' ? names[metric] : 'Прибыль'} · {periodLabel(r.period)}
        </span>
        <strong>{val(m)}</strong>
      </div>
      {metric === 'margin' && (
        <p className="note">
          Маржа всего периода: {money(m.profit)} / {money(m.revenue)} × 100%. При нулевой выручке не
          определяется. Проценты по строкам не суммируются.
        </p>
      )}
      {metric === 'profit' && (
        <div className="formula compact">
          <div>
            <span>Выручка</span>
            <b>{money(m.revenue)}</b>
          </div>
          <div>
            <span>Себестоимость FIFO</span>
            <b>−{money(m.cogs)}</b>
          </div>
          <div>
            <span>Расходы</span>
            <b>−{money(m.expenses)}</b>
          </div>
        </div>
      )}
      <h3>Продажи в расчёте</h3>
      {!rows.length ? (
        <Blank />
      ) : (
        rows.map((s: Sale) => (
          <details className="sale-detail" key={s.id}>
            <summary>
              <span>
                <b>
                  {s.productName} · №{s.id}
                </b>
                <small>
                  {dateLabel(s.date)} · {channelName(s.marketplace)}
                </small>
              </span>
              <strong>{val(s)}</strong>
              <Icon name="chev" size={16} />
            </summary>
            <SaleDetail s={s} />
          </details>
        ))
      )}
    </Dialog>
  );
}
export default function App() {
  const [view, setView] = useState<View>(fromHash),
    [mobile, setMobile] = useState(false),
    [dialog, setDialog] = useState<null | 'period' | 'add' | 'help'>(null),
    [detail, setDetail] = useState<Drill | null>(null);
  const [range, setRange] = useState<Dates>(defaultRange),
    [report, setReport] = useState<Report | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(true),
    [reload, setReload] = useState(0),
    [notice, setNotice] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const change = () => {
      setView(fromHash());
      setMobile(false);
      setDetail(null);
    };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  useEffect(() => {
    document.title = titles[view][0] + ' · EXPIM';
  }, [view]);
  useEffect(() => {
    const q = new URLSearchParams();
    if (range.from) q.set('from', range.from);
    if (range.to) q.set('to', range.to);
    const controller = new AbortController();
    setBusy(true);
    setError('');
    api<Report>('/api/report' + (q.size ? '?' + q : ''), { signal: controller.signal })
      .then((d) => {
        if (!controller.signal.aborted) {
          setReport(d);
          setBusy(false);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Ошибка загрузки отчёта');
          setBusy(false);
        }
      });
    return () => controller.abort();
  }, [range, reload]);
  function navigate(v: View) {
    setView(v);
    location.hash = v;
    setMobile(false);
    setDetail(null);
    window.scrollTo(0, 0);
  }
  function saved(date: string, kind: 'receipt' | 'sale') {
    setDialog(null);
    setReload((n) => n + 1);
    const outside = (range.from && date < range.from) || (range.to && date > range.to);
    setNotice(
      (kind === 'sale' ? 'Продажа сохранена.' : 'Поступление сохранено.') +
        (outside ? ' Дата вне выбранного периода.' : ' Показатели пересчитаны.'),
    );
  }
  const label = nav.find((x) => x.id === view)!.name;
  return (
    <div className="layout">
      <a
        className="skip"
        href="#content"
        onClick={(e) => {
          e.preventDefault();
          const target = document.getElementById('content');
          target?.focus();
          target?.scrollIntoView();
        }}
      >
        Перейти к отчёту
      </a>
      {mobile && (
        <button className="nav-scrim" aria-label="Закрыть меню" onClick={() => setMobile(false)} />
      )}
      <aside className={'sidebar' + (mobile ? ' mobile-open' : '')} aria-label="Навигация">
        <a className="brand" href="#overview" onClick={() => navigate('overview')}>
          <img alt="" src="/mark.svg" />
          <span>EXPIM</span>
        </a>
        <div className="brand-sub">Управленческий учёт</div>
        <div className="sidebar-label">РАБОЧАЯ ОБЛАСТЬ</div>
        <nav>
          {nav.map((n) => (
            <a
              key={n.id}
              href={'#' + n.id}
              aria-current={view === n.id ? 'page' : undefined}
              className={view === n.id ? 'selected' : ''}
              onClick={() => navigate(n.id)}
            >
              <Icon name={n.icon} size={19} />
              <span>{n.name}</span>
              {view === n.id && <i />}
            </a>
          ))}
        </nav>
        <div className="side-bottom">
          <button
            onClick={() => {
              setMobile(false);
              setDialog('help');
            }}
          >
            <Icon name="info" size={17} />
            Как считаем
          </button>
          <div className="workspace-id">
            <span className="mini-logo">E</span>
            <span>
              <b>EXPIM Workspace</b>
              <small>Локальное пространство</small>
            </span>
          </div>
        </div>
      </aside>
      <div className="main">
        <header className="top">
          <button
            className="mobile-toggle icon-btn"
            aria-label="Открыть меню"
            aria-expanded={mobile}
            onClick={() => setMobile((v) => !v)}
          >
            <Icon name="menu" />
          </button>
          <div className="breadcrumbs">
            Рабочая область <Icon name="right" size={12} />
            <strong>{label}</strong>
          </div>
          <span className="system">
            <i />
            Локальная база
          </span>
        </header>
        <main id="content" tabIndex={-1} className="content">
          <section className="page-head">
            <div>
              <div className="eyebrow page-eyebrow">
                <span className="line" />
                АНАЛИТИКА МАРКЕТПЛЕЙСОВ
              </div>
              <h1 ref={heading}>{titles[view][0]}</h1>
              <p>{titles[view][1]}</p>
            </div>
            <div className="head-actions">
              <button
                className="btn light"
                onClick={() => setDialog('period')}
                disabled={!report || busy}
              >
                <Icon name="calendar" size={16} />
                {report ? (range.from || range.to ? periodLabel(range) : 'Весь период') : 'Период'}
                <Icon name="chev" size={13} />
              </button>
              <button
                className="btn primary"
                onClick={() => setDialog('add')}
                disabled={!report || busy}
              >
                <Icon name="plus" size={17} />
                Операция
              </button>
            </div>
          </section>
          {notice && (
            <div className="notice" role="status">
              <Icon name="check" size={16} />
              <span>{notice}</span>
              {notice.includes('вне') && (
                <button
                  onClick={() => {
                    setRange(defaultRange);
                    setNotice('');
                  }}
                >
                  Весь период
                </button>
              )}
              <button aria-label="Закрыть уведомление" onClick={() => setNotice('')}>
                <Icon name="close" size={14} />
              </button>
            </div>
          )}
          {error ? (
            <section className="card load-error" role="alert">
              <Icon name="info" size={24} />
              <h2>Не удалось открыть отчёт</h2>
              <p>{error}</p>
              <button className="btn light" onClick={() => setReload((n) => n + 1)}>
                <Icon name="refresh" size={15} />
                Повторить
              </button>
            </section>
          ) : busy || !report ? (
            <section className="loading" role="status">
              <span className="spinner" />
              Загружаем отчёт…
            </section>
          ) : (
            <>
              <div className="period-line">
                <span className="section-rule" />
                <span>ОТЧЁТНЫЙ ПЕРИОД</span>
                <b>{periodLabel(report.period)}</b>
              </div>
              {view === 'overview' ? (
                <Overview r={report} inspect={setDetail} navigate={navigate} />
              ) : view === 'operations' ? (
                <Operations r={report} inspect={setDetail} />
              ) : (
                <Inventory r={report} inspect={setDetail} />
              )}
            </>
          )}
        </main>
      </div>
      {dialog === 'period' && report && (
        <PeriodForm
          current={range}
          bounds={report.bounds}
          apply={(v) => {
            setRange(v);
            setNotice('');
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'add' && report && (
        <OperationForm
          products={report.products}
          initialDate={report.period.to || new Date().toLocaleDateString('sv-SE')}
          done={saved}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'help' && (
        <Dialog title="Как считаем показатели" kicker="МЕТОДИКА" onClose={() => setDialog(null)}>
          <div className="method">
            <h3>Прибыль</h3>
            <p>
              Выручка минус закупочная стоимость проданных единиц, комиссия, логистика и реклама.
              Налоги и общие расходы не входят в расчёт.
            </p>
            <h3>FIFO</h3>
            <p>
              Продажа списывает товар из самых ранних поступлений, даже если они были до начала
              периода. Очередь партий общая для Ozon и Wildberries.
            </p>
            <h3>Маржинальность</h3>
            <p>Отношение прибыли к выручке за период. При нулевой выручке показывается прочерк.</p>
            <h3>Запасы</h3>
            <p>Количество непроданных единиц и их закупочная стоимость на конец выбранной даты.</p>
          </div>
        </Dialog>
      )}
      {detail && report && <Breakdown detail={detail} r={report} onClose={() => setDetail(null)} />}
    </div>
  );
}
