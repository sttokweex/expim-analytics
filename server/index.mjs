import http from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openLedger, BusinessError } from './ledger.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
};
const json = (res, status, data) => {
  const serialized = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(serialized),
    'Cache-Control': 'no-store',
  });
  res.end(serialized);
};
async function readJson(req) {
  if ((req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase() !== 'application/json')
    throw new BusinessError(
      'Требуется Content-Type: application/json.',
      415,
      'UNSUPPORTED_MEDIA_TYPE',
    );
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 16384) throw new BusinessError('Слишком большой запрос.', 413, 'PAYLOAD_TOO_LARGE');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new BusinessError('Некорректный JSON.');
  }
}
// This demo is local-only, not an authenticated public service. Vite's
// development proxy preserves the browser Host so the same policy works there.
function localOrigin(authority) {
  if (typeof authority !== 'string') return null;
  const match = /^(localhost|127\.0\.0\.1|\[::1\])(?::([1-9]\d{0,4}))?$/i.exec(authority);
  if (!match || (match[2] && Number(match[2]) > 65535)) return null;
  return new URL('http://' + authority).origin;
}
function queryPeriod(searchParams) {
  for (const key of searchParams.keys()) {
    if (!['from', 'to'].includes(key) || searchParams.getAll(key).length !== 1)
      throw new BusinessError(
        'Допустимые параметры периода: from и to, каждый не более одного раза.',
      );
  }
  return { from: searchParams.get('from'), to: searchParams.get('to') };
}

export function createApp({
  dbPath = resolve(root, 'data/expim.sqlite'),
  distDir = resolve(root, 'dist'),
} = {}) {
  const ledger = openLedger(dbPath);
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const url = new URL(req.url, 'http://localhost'),
        method = req.method;
      if (url.pathname.startsWith('/api/')) {
        const expected = localOrigin(req.headers.host);
        if (!expected)
          throw new BusinessError(
            'API доступен только на локальном адресе.',
            403,
            'UNTRUSTED_HOST',
          );
        if (
          method === 'POST' &&
          req.headers.origin !== undefined &&
          req.headers.origin !== expected
        )
          throw new BusinessError(
            'Источник операции не совпадает с локальным адресом.',
            403,
            'UNTRUSTED_ORIGIN',
          );
      }
      if (url.pathname === '/api/health' && method === 'GET')
        return json(res, 200, { status: 'ok' });
      if (url.pathname === '/api/products' && method === 'GET')
        return json(res, 200, { products: ledger.products() });
      if (url.pathname === '/api/report' && method === 'GET')
        return json(res, 200, ledger.report(queryPeriod(url.searchParams)));
      if (['/api/receipts', '/api/sales'].includes(url.pathname) && method === 'POST') {
        if (req.headers['sec-fetch-site'] === 'cross-site')
          throw new BusinessError('Внешняя отправка операций не разрешена.', 403, 'CROSS_SITE');
        const input = await readJson(req);
        return json(
          res,
          201,
          url.pathname === '/api/receipts' ? ledger.addReceipt(input) : ledger.addSale(input),
        );
      }
      if (url.pathname.startsWith('/api/'))
        return json(res, 404, { error: 'Метод API не найден.', code: 'NOT_FOUND' });
      if (!['GET', 'HEAD'].includes(method))
        return json(res, 405, { error: 'Метод не поддерживается.', code: 'METHOD_NOT_ALLOWED' });
      let name;
      try {
        name = decodeURIComponent(url.pathname);
      } catch {
        throw new BusinessError('Некорректный URL.');
      }
      const directory = await realpath(distDir).catch(() => null);
      if (!directory)
        return json(res, 503, {
          error: 'Интерфейс не собран. Выполните npm run build.',
          code: 'UI_NOT_BUILT',
        });
      const selected = resolve(directory, '.' + (name === '/' ? '/index.html' : name));
      if (!selected.startsWith(directory + sep))
        return json(res, 404, { error: 'Страница не найдена.', code: 'NOT_FOUND' });
      let path = await realpath(selected).catch(() => null);
      if (!path && !extname(name) && String(req.headers.accept ?? '').includes('text/html'))
        path = await realpath(resolve(directory, 'index.html')).catch(() => null);
      if (!path || !path.startsWith(directory + sep) || !(await stat(path)).isFile())
        return json(res, 404, { error: 'Страница не найдена.', code: 'NOT_FOUND' });
      const bytes = await readFile(path);
      res.writeHead(200, {
        'Content-Type': types[extname(path)] ?? 'application/octet-stream',
        'Content-Length': bytes.length,
        'Cache-Control': 'no-cache',
      });
      res.end(method === 'HEAD' ? undefined : bytes);
    } catch (e) {
      if (!(e instanceof BusinessError))
        console.error('[expim] Ошибка обработки запроса:', e.message);
      if (!res.headersSent)
        json(res, e instanceof BusinessError ? e.status : 500, {
          error: e instanceof BusinessError ? e.message : 'Не удалось обработать запрос.',
          code: e instanceof BusinessError ? e.code : 'INTERNAL_ERROR',
        });
    }
  });
  server.on('close', () => ledger.close());
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 4173),
    host = process.env.HOST ?? '127.0.0.1';
  const server = createApp({ dbPath: process.env.DB_PATH, distDir: process.env.DIST_DIR });
  server.listen(port, host, () =>
    console.log('EXPIM: http://' + host + ':' + server.address().port),
  );
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
}
