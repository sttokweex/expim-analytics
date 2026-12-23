// Optional UI acceptance. First run npm ci && npm run build.
// Set PLAYWRIGHT_MODULE to the path to a local playwright-core/index.mjs and
// CHROMIUM_EXECUTABLE_PATH to a sandbox-capable Chromium executable.
// Then run: node --test verification/browser.mjs
// Optional: EXPIM_SCREENSHOTS_DIR saves screenshots of the original demo data.
// These tools are not runtime dependencies of the application.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createApp } from '../server/index.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const normalize = (text) => text.replace(/[\u00a0\u202f\u2009]/g, ' ');

test('Полный браузерный маршрут: FIFO, отчёт, запись, мобильный журнал и нулевая выручка', { timeout: 90000 }, async (t) => {
  const { PLAYWRIGHT_MODULE: modulePath, CHROMIUM_EXECUTABLE_PATH: executablePath, EXPIM_SCREENSHOTS_DIR: outDir } = process.env;
  assert.ok(modulePath && executablePath, 'Укажите PLAYWRIGHT_MODULE и CHROMIUM_EXECUTABLE_PATH (см. начало файла).');
  const { chromium } = await import(pathToFileURL(resolve(modulePath)).href);
  const html = await readFile(join(project, 'dist/index.html'), 'utf8');
  const expectedBundle = html.match(/<script[^>]+src="([^"]+\.js)"[^>]*><\/script>/)?.[1];
  assert.ok(expectedBundle, 'Не удалось определить собранный JS; выполните npm run build.');
  const vite = JSON.parse(await readFile(join(project, 'node_modules/vite/package.json'), 'utf8')).version;
  const dir = await mkdtemp(join(tmpdir(), 'expim-browser-'));
  let browser, server;
  try {
    server = createApp({dbPath: join(dir, 'test.sqlite')});
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({executablePath: resolve(executablePath), headless: true, chromiumSandbox: true});
    const p = await browser.newPage({viewport: {width: 1440, height: 1000}, locale: 'ru-RU'});
    p.setDefaultTimeout(7500);
    const errors = [], external = [], scripts = new Set();
    p.on('pageerror', e => errors.push(e.message));
    p.on('request', req => {
      if (new URL(req.url()).origin !== base) external.push(req.url());
      if (req.resourceType() === 'script') scripts.add(req.url());
    });
    let checks = 0;
    async function contains(loc, expected) {
      // The old report stays visible while the next selection is loading.
      let value;
      for(let round = 0; round < 80; round++) {
        value = normalize(await loc.innerText());
        if(value.includes(expected)) { checks++; return; }
        await delay(80);
      }
      assert.fail('Ожидалось: '+expected+'; фактически: '+value);
    }
    const btn = (name, ctx = p) => ctx.getByRole('button', {name, exact:true});
    const dialog = () => p.getByRole('dialog');
    const hero = p.getByRole('button', {name:/Прибыль.*После себестоимости/});
    const stock = p.getByRole('button', {name:/Деньги в запасах/});
    const nav = name => p.getByRole('link', {name, exact:true}).click();
    const close = async () => { await p.keyboard.press('Escape'); await dialog().waitFor({state:'hidden'}); };
    const openForm = async () => { await btn('Операция').click(); await p.getByRole('dialog', {name:'Новая операция'}).waitFor(); };
    const product = value => dialog().getByRole('combobox', {name:/^Товар/}).selectOption(value);
    const fill = (name, value) => dialog().getByLabel(name).fill(value);
    const save = () => btn('Сохранить операцию', dialog()).click();
    const filter = async (from, to) => {
      await p.getByRole('button', {name:/Весь период|\d+\s*[–-]\s*\d+|\d+\s+дек/}).first().click();
      await fill('С даты', from); await fill('По дату', to); await btn('Применить', dialog()).click();
    };
    const screenshot = async name => {
      if(!outDir) return;
      await mkdir(outDir, {recursive:true});
      await p.screenshot({path:join(outDir, name), fullPage:true, animations:'disabled'});
    };

    await p.goto(base);
    await p.getByRole('heading', {name:'От выручки к прибыли'}).waitFor();
    assert.ok(scripts.has(new URL(expectedBundle, base).href), 'Браузер должен загрузить JS текущей сборки.');
    await contains(hero, '1 610 ₽'); await contains(stock, '2 800 ₽'); await screenshot('overview.png');
    await p.setViewportSize({width:390, height:844}); await screenshot('mobile.png');
    await p.setViewportSize({width:1440, height:1000});
    await hero.click(); await contains(dialog(), '1 610 ₽');
    await dialog().locator('summary').filter({hasText:'№1'}).click();
    await contains(dialog(), 'Партия №1'); await contains(dialog(), 'Партия №2'); await close();

    await nav('Операции'); await btn('Продажи').click(); await btn('Детали: продажа №1').click();
    await contains(dialog(), '1 800 ₽'); await contains(dialog(), '650 ₽'); await screenshot('fifo-sale.png'); await close();
    await btn('Поступления').click(); await btn('Детали: поступление №1').click(); await contains(dialog(), '800 ₽'); await close();
    await nav('Запасы'); await btn('Партии: Товар Б').click(); await contains(dialog(), '1 800 ₽'); await contains(dialog(), '3 шт.'); await close();

    await nav('Обзор'); await filter('2026-12-06','2026-12-07'); await contains(hero, '960 ₽'); await contains(stock, '2 800 ₽');
    await p.getByRole('button', {name:/6\s*[–-]\s*7.*дек/}).click(); await btn('Весь период', dialog()).click(); await contains(hero, '1 610 ₽');
    await openForm(); await fill('Дата операции', '2026-12-02'); await product('a'); await fill(/Цена закупки/, '500');
    await save(); await dialog().waitFor({state:'hidden'}); await contains(hero, '2 110 ₽'); await contains(stock, '3 800 ₽');

    // Keep an invalid sale in the form, correct only quantity, submit, reload.
    await openForm(); await btn('Продажа', dialog()).click(); await fill('Дата операции', '2026-12-08'); await product('a');
    await fill(/Количество/, '3'); await fill(/Цена продажи/, '1234,56');
    await dialog().getByRole('combobox', {name:/^Маркетплейс/}).selectOption('wb');
    await fill(/Комиссия/, '10,01'); await fill(/Логистика/, '5,25'); await fill(/Реклама/, '1,23');
    await save(); await contains(dialog().getByRole('alert'), 'Недостаточно товара'); await fill(/Количество/, '2');
    await save(); await dialog().waitFor({state:'hidden'}); await contains(hero, '2 562,63 ₽'); await p.reload(); await contains(hero, '2 562,63 ₽');

    await p.setViewportSize({width:390, height:844}); await btn('Открыть меню').waitFor();
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); checks++;
    await btn('Открыть меню').click(); await nav('Операции'); await btn('Детали: продажа №4').click();
    await contains(dialog(), '452,63 ₽'); await contains(dialog(), '2 469,12 ₽'); await close();
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); checks++;

    // A real zero-price sale: negative profit, undefined margin; no invented marketplace shares.
    await p.setViewportSize({width:1440, height:1000}); await nav('Обзор'); await openForm(); await btn('Продажа', dialog()).click();
    await fill('Дата операции', '2026-12-09'); await product('b'); await fill(/Цена продажи/, '0'); await save(); await dialog().waitFor({state:'hidden'});
    await filter('2026-12-09','2026-12-09'); await contains(hero, '-600 ₽');
    await contains(p.getByRole('button', {name:/Маржинальность.*выручка/}), '—'); await contains(p.locator('main'), 'Нет выручки для расчёта долей.');
    assert.equal(await p.locator('.channel-bars').count(), 0); checks++;
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    t.diagnostic('Chromium '+browser.version()+'; Vite '+vite+'; JS '+expectedBundle+'; '+checks+' UI checks, 0 JS errors, 0 external requests.');
  } finally {
    if(browser) await browser.close();
    if(server?.listening) await new Promise(resolve => server.close(resolve));
    await rm(dir, {recursive:true, force:true});
  }
});
