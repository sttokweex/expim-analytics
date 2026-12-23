import type { CSSProperties } from 'react';
const paths = {
  overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  operations: 'M3 7h15m-4-4 4 4-4 4M21 17H6m4-4-4 4 4 4',
  inventory: 'M3 7 12 3l9 4v10l-9 4-9-4V7Zm0 0 9 4 9-4m-9 4v10m-5-16 9 4',
  plus: 'M12 5v14M5 12h14',
  chev: 'm8 10 4 4 4-4',
  right: 'm9 6 6 6-6 6',
  arrow: 'M5 12h14m-5-5 5 5-5 5',
  north: 'M6 17 17 6M7 6h10v10',
  close: 'm6 6 12 12M18 6 6 18',
  calendar: 'M4 5h16v16H4zm0 5h16M8 3v4m8-4v4',
  profit: 'M3 17l6-6 4 3 8-9m-6 0h6v6',
  cash: 'M3 6h18v13H3zm0 4h18m-5 5h2',
  margin:
    'm5 19 14-14M8 6.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0zm13 11a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0z',
  info: 'M12 10v6m0-9h.01M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0z',
  menu: 'M3 6h18M3 12h18M3 18h18',
  receipt: 'M4 4h16v16l-3-2-2 2-3-2-3 2-2-2-3 2V4Zm4 5h8m-8 4h6',
  layer: 'm3 8 9-5 9 5-9 5-9-5Zm0 4 9 5 9-5m-18 4 9 5 9-5',
  check: 'm4 12 5 5L20 6',
  shop: 'm4 8 2-4h12l2 4v3l-2 2-3-2-3 2-3-2-3 2-2-2V8Zm2 5v7h12v-7',
  empty: 'M3 8 7 4h10l4 4v11H3V8Zm0 4h5l2 3h4l2-3h5',
  refresh: 'M20 9a9 9 0 1 0 0 6m0-11v5h-5',
  lock: 'M6 10h12v10H6zm2 0V7a4 4 0 0 1 8 0v3',
  clock: 'M12 6v6l4 2m6-2a10 10 0 1 1-20 0 10 10 0 1 1 20 0z',
};
export type IconName = keyof typeof paths;
export function Icon({
  name,
  size = 18,
  style,
}: {
  name: IconName;
  size?: number;
  style?: CSSProperties;
}) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      style={style}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
