#!/usr/bin/env node
/*
 * اختبارات العمل بلا إنترنت والتحديث: الجزء الذي يعطب بصمت. لو توقف الدليل
 * عن الفتح بلا إنترنت، أو لم تصل التحديثات، لما ظهر شيء على الشاشة.
 *
 * يقدّم خادمٌ محلي الدليلَ كما يقدّمه GitHub Pages، ويستطيع أن:
 *   - «ينقطع» فلا يجيب، كانقطاع الإنترنت؛
 *   - ينشر «إصداراً جديداً» بتغيير رقم الإصدار في الصفحة وفي عامل الخدمة؛
 *   - يحاكي لحظة النشر، حين يصل sw.js الجديد والصفحة القديمة ما زالت.
 *
 *   npm test   (مع اختبارات الواجهة)
 */
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer-core');

const ROOT = path.join(__dirname, '..');
const VER = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'meta.json'), 'utf8')).version;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].filter(Boolean);
  const found = candidates.find(p => fs.existsSync(p));
  if (!found) throw new Error('لم يُعثر على Chrome — حدّد مساره في CHROME_PATH');
  return found;
}

let failures = 0, passes = 0;
function check(name, ok, detail) {
  if (ok) { passes++; console.log('  ✔ ' + name); }
  else { failures++; console.log('  ✘ ' + name + (detail !== undefined ? '  ←  ' + JSON.stringify(detail) : '')); }
}

// ---------- الخادم ----------
const state = { down: false, version: null, staleIndex: false, tweak: false, tweak2: false, staleBuild: false, maxAge: false };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.css': 'text/css', '.webmanifest': 'application/manifest+json' };

// بصمة البناء كما يحسبها build.js: FNV-1a على نص الصفحتين معاً
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
const read = n => fs.readFileSync(path.join(ROOT, n), 'utf8');
const BUILD0 = (read('sw.js').match(/const BUILD = '([0-9a-f]{8})'/) || [])[1];
// الصفحتان كما يقدّمهما الخادم «بعد النشر»: الإصدار المعلَن، وتعديل بلا رفع الإصدار
function pageText(n) {
  let t = read(n);
  if (state.version) t = t.replace('"version": "' + VER + '"', '"version": "' + state.version + '"');
  if (state.tweak) t += '\n<!-- tweak -->';
  if (state.tweak2) t += '\n<!-- tweak2 -->';
  return t;
}
// sw.js «المنشور»: البصمة تُحسب على الصفحتين المنشورتين (لا القديمتين) كما يفعل البناء
function served(n) {
  if (n === 'index.html' || n === 'oil.html') {
    // الصفحة القديمة العالقة: تُقدَّم كما كانت قبل النشر
    if ((n === 'index.html' && state.staleIndex) || (n === 'oil.html' && state.staleOil) || state.staleBuild) return read(n);
    return pageText(n);
  }
  let t = read('sw.js');
  if (state.version) t = t.replace("const VERSION = '" + VER + "'", "const VERSION = '" + state.version + "'");
  return t.replace("const BUILD = '" + BUILD0 + "'", "const BUILD = '" + fnv1a(pageText('index.html') + pageText('oil.html')) + "'");
}

const server = http.createServer((req, res) => {
  // «الإنترنت مقطوع»: لا جواب، كما يرى المتصفح عند انقطاع الشبكة
  if (state.down) { req.socket.destroy(); return; }
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (e) { res.writeHead(400); return res.end(); }
  if (p === '/blank') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<!doctype html><title>blank</title>'); }
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(ROOT, path.normalize(p).replace(/^([\\/])+/, ''));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found'); }
  const name = path.basename(file);
  let body = fs.readFileSync(file);
  if (name === 'sw.js' || name === 'index.html' || name === 'oil.html') body = Buffer.from(served(name));
  // GitHub Pages يردّ للصفحات max-age=600؛ وsw.js بلا تخزين مؤقت دائماً
  const httpCached = state.maxAge && (name === 'index.html' || name === 'oil.html');
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': httpCached ? 'max-age=600' : 'no-cache' });
  res.end(body);
});

async function waitFor(fn, ms = 15000, step = 200) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e.message; }
    await sleep(step);
  }
  return last;
}

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:' + server.address().port + '/';
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cic-offline-'));
  const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', userDataDir: profile, args: ['--no-sandbox'] });
  const errors = [];
  try {
    const pg = await browser.newPage();
    await pg.setViewport({ width: 1280, height: 900 });
    pg.on('pageerror', e => errors.push(e.message));

    const cacheKeys = () => pg.evaluate(() => caches.keys());
    // match with cacheName, never open: open would create the cache it checks
    const cacheHas = (name, url) => pg.evaluate(async (name, url) =>
      !!(await caches.match(url, { cacheName: name })), name, url);
    const workerVersion = () => pg.evaluate(() => new Promise(resolve => {
      const w = navigator.serviceWorker.controller;
      if (!w) return resolve(null);
      const ch = new MessageChannel();
      ch.port1.onmessage = e => resolve(e.data);
      w.postMessage('version', [ch.port2]);
      setTimeout(() => resolve(null), 2000);
    }));

    console.log('\n— الزيارة الأولى —');
    // قبل أن يعمل الدليل: مخزن لتطبيق آخر على النطاق نفسه، ومخازن الدليل
    // بأسمائها القديمة (قبل البادئة cic2025-) كما عند الزملاء الأوائل
    await pg.goto(BASE + 'blank');
    await pg.evaluate(async base => {
      await (await caches.open('other-app-shell')).put(base + 'other-app/index.html', new Response('x'));
      await (await caches.open('shell-v1.0')).put(base + 'index.html', new Response('old'));
      await (await caches.open('pages-v1')).put(base + 'pages/page-7.jpg', new Response('saved-by-reader'));
    }, BASE);

    await pg.goto(BASE, { waitUntil: 'load' });
    const controlled = await waitFor(() => pg.evaluate(() => !!navigator.serviceWorker.controller));
    check('عامل الخدمة يعمل ويخدم الصفحة', controlled === true, controlled);
    const SHELL = 'cic2025-shell-v' + VER + '-' + BUILD0;
    check('الصفحة محفوظة باسميها', await cacheHas(SHELL, BASE) && await cacheHas(SHELL, BASE + 'index.html'));
    check('صفحة النظام الداخلي (التبويب الثاني) محفوظة', await cacheHas(SHELL, BASE + 'oil.html'));
    check('الأيقونات والـ manifest محفوظة', await cacheHas(SHELL, BASE + 'manifest.json') && await cacheHas(SHELL, BASE + 'icon-192.png'));
    // الترحيل يجري في activate؛ انتظر اكتماله كله قبل الحكم
    const keys = await waitFor(async () => { const k = await cacheKeys(); return !k.includes('pages-v1') && !k.includes('shell-v1.0') && k; })
      || await cacheKeys();
    check('مخزن تطبيق آخر على النطاق لم يُمسّ', Array.isArray(keys) && keys.includes('other-app-shell'), keys);
    check('المخزن القديم للصفحة حُذف', Array.isArray(keys) && !keys.includes('shell-v1.0'), keys);
    check('صور الصفحات المحفوظة سابقاً نُقلت إلى الاسم الجديد', await cacheHas('cic2025-pages-v1', BASE + 'pages/page-7.jpg'));

    console.log('\n— صور الصفحات —');
    await pg.click('#nextPage');
    const img8 = BASE + 'pages/page-8.jpg';
    check('صورة الصفحة المعروضة تُحفظ للعمل بلا إنترنت', await waitFor(() => cacheHas('cic2025-pages-v1', img8)) === true);

    console.log('\n— بلا إنترنت —');
    state.down = true;
    await pg.reload({ waitUntil: 'load' });
    check('الدليل يفتح بلا إنترنت', await pg.evaluate(v => typeof data === 'object' && data.version === v && document.querySelectorAll('.chapter-btn').length > 20, VER));
    await pg.click('#nextPage');
    const shown = await waitFor(() => pg.$eval('#chapterImage', e => e.complete && e.naturalWidth > 0 && e.src.endsWith('page-8.jpg')));
    check('الصورة المحفوظة تظهر بلا إنترنت', shown === true, shown);
    const status = await waitFor(() => pg.$eval('#offlineState', e => /يعمل بلا إنترنت|جاهز للعمل بلا إنترنت/.test(e.textContent) && e.textContent));
    check('حالة الحفظ تقول إنه يعمل بلا إنترنت', typeof status === 'string', status);
    const missing = await pg.evaluate(async () => {
      try { const r = await fetch('./not-there.png'); return r.ok ? 'ok ' + r.headers.get('content-type') : 'status ' + r.status; }
      catch (e) { return 'network-error'; }
    });
    check('ملفٌ غير محفوظ يفشل كخطأ شبكة لا كصفحة HTML', missing === 'network-error', missing);
    // التبويب الثاني يفتح بلا إنترنت بصفحته هو، لا بصفحة التعليمات
    await pg.goto(BASE + 'oil.html', { waitUntil: 'load' });
    const oilOk = await pg.evaluate(() => typeof data === 'object' && data.clauses.length > 400 &&
      document.querySelector('.doc-tab[aria-current="page"]').getAttribute('href') === 'oil.html');
    check('النظام الداخلي يفتح بلا إنترنت', oilOk === true, oilOk);
    await pg.goto(BASE, { waitUntil: 'load' });
    state.down = false;

    console.log('\n— لحظة النشر: العامل الجديد قبل صفحته —');
    state.version = '9.98';
    state.staleIndex = true;
    await pg.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()).catch(() => { }));
    await sleep(2500);
    check('لا يُثبَّت إصدار ناقص: العامل القديم باقٍ', await workerVersion() === VER, await workerVersion());
    check('الدليل المحفوظ لم يُمسّ', await cacheHas(SHELL, BASE) && !(await cacheKeys()).includes('cic2025-shell-v9.98'));
    // والأمر نفسه إن تأخرت صفحة النظام الداخلي وحدها
    state.version = '9.97';
    state.staleIndex = false;
    state.staleOil = true;
    await pg.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()).catch(() => { }));
    await sleep(2500);
    check('صفحة النظام الداخلي القديمة تمنع التثبيت كذلك', await workerVersion() === VER && !(await cacheKeys()).includes('cic2025-shell-v9.97'), await workerVersion());

    console.log('\n— تحديث حقيقي —');
    state.version = '9.99';
    state.staleIndex = false;
    state.staleOil = false;
    await pg.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()).catch(() => { }));
    check('الإصدار الجديد يتولّى الخدمة', await waitFor(async () => (await workerVersion()) === '9.99') === true);
    const bar = await waitFor(() => pg.evaluate(() => !document.getElementById('updateBar').hidden && document.getElementById('updateTitle').textContent));
    check('الزملاء يرون «يتوفر إصدار أحدث»', typeof bar === 'string' && /يتوفر إصدار أحدث.*9\.99/.test(bar), bar);
    const after = await waitFor(async () => { const k = await cacheKeys(); return !k.includes(SHELL) && k; });
    check('مخزن الإصدار القديم حُذف', Array.isArray(after) && after.some(k => k.startsWith('cic2025-shell-v9.99-')), after);
    check('صور الصفحات المحفوظة بقيت بعد التحديث', await cacheHas('cic2025-pages-v1', img8));
    await pg.reload({ waitUntil: 'load' });
    const done = await waitFor(() => pg.evaluate(() => data.version === '9.99' && !document.getElementById('updateBar').hidden && document.getElementById('updateTitle').textContent));
    check('بعد الفتح: «تم تحديث الدليل إلى الإصدار 9.99»', typeof done === 'string' && /تم تحديث الدليل إلى الإصدار 9\.99/.test(done), done);

    console.log('\n— بناء جديد بالإصدار نفسه —');
    const shellNow = async () => (await cacheKeys()).filter(k => k.startsWith('cic2025-shell-v'));
    const shell0 = await shellNow();
    const upd = () => pg.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()).catch(() => { }));
    check('بناءان مختلفان بنفس الإصدار يعطيان sw.js مختلفاً',
      (() => { state.tweak = false; const a = served('sw.js'); state.tweak = true; const b = served('sw.js'); state.tweak = false; return a !== b; })());
    // عامل ببناء جديد وصفحة قديمة (لحظة النشر): يُرفض
    state.tweak = true; state.staleBuild = true;
    await upd(); await sleep(2500);
    check('عامل ببناء جديد مع صفحة لا تطابق بصمته يُرفض', JSON.stringify(await shellNow()) === JSON.stringify(shell0), await shellNow());
    // اكتمل النشر: يُثبَّت، ويظهر شريط التحديث للصفحة المحكومة بالعامل القديم
    await pg.evaluate(() => { document.getElementById('updateBar').hidden = true; });
    state.staleBuild = false;
    await upd();
    const shell1 = await waitFor(async () => { const k = await shellNow(); return k.length === 1 && k[0] !== shell0[0] && k; });
    check('البناء الجديد يُثبَّت باسم مخزن هيكل مختلف ويُحذف القديم', Array.isArray(shell1) && shell1[0].startsWith('cic2025-shell-v9.99-'), shell1);
    const bar2 = await waitFor(() => pg.evaluate(() => !document.getElementById('updateBar').hidden && document.getElementById('updateTitle').textContent));
    check('الصفحة القديمة ترى «يتوفر تحديث للدليل»', typeof bar2 === 'string' && /يتوفر تحديث للدليل/.test(bar2), bar2);
    state.tweak = false;

    console.log('\n— ذاكرة HTTP المؤقتة (GitHub يردّ max-age=600) —');
    // نسخة قديمة قدّمها الخادم قبل النشر تبقى في ذاكرة HTTP عشر دقائق؛ والجلب
    // في الخلفية لا يجوز أن يكتبها فوق الصفحة الجديدة التي ثبّتها العامل للتو
    state.maxAge = true;
    await pg.goto(BASE, { waitUntil: 'load' });
    await sleep(1500);                      // الجلب في الخلفية يضع النسخة «القديمة» في ذاكرة HTTP
    const shellBefore = await shellNow();
    state.tweak2 = true;                    // النشر: بناء جديد بالإصدار نفسه
    await upd();
    const shell2 = await waitFor(async () => { const k = await shellNow(); return k.length === 1 && k[0] !== shellBefore[0] && k; });
    check('البناء الجديد ثُبّت قبل الفتح', Array.isArray(shell2), shell2);
    const shellText = () => pg.evaluate(async name => {
      const r = await caches.match(location.origin + '/', { cacheName: name });
      return r ? await r.text() : null;
    }, shell2[0]);
    check('الهيكل المثبّت يحمل الصفحة الجديدة', (await shellText() || '').includes('<!-- tweak2 -->'));
    await pg.goto(BASE, { waitUntil: 'load' });
    await sleep(1500);                      // يكتمل الجلب في الخلفية
    check('الجلب في الخلفية لا يعيد كتابة صفحة قديمة من ذاكرة HTTP', (await shellText() || '').includes('<!-- tweak2 -->'));
    state.maxAge = false;
    state.tweak2 = false;

    console.log('\n— حفظ صور الصفحات كلها —');
    await pg.evaluate(() => document.getElementById('offlineBtn').click());
    const ready = await waitFor(() => pg.evaluate(() => {
      const t = document.getElementById('offlineState').textContent;
      return /جاهز للعمل بلا إنترنت/.test(t) && document.getElementById('offlineBtn').hidden && t;
    }), 120000, 500);
    check('بعد حفظها كلها: «جاهز للعمل بلا إنترنت» ويختفي الزر', typeof ready === 'string', ready);
    const counted = await pg.evaluate(async () => {
      const need = [...new Set(data.clauses.map(c => c.pdfPage))];
      const hits = await Promise.all(need.map(p => caches.match(new URL('./pages/page-' + p + '.jpg', location.href).href, { cacheName: 'cic2025-pages-v1' })));
      return { need: need.length, saved: hits.filter(Boolean).length };
    });
    check('كل الصور المطلوبة في مخزن الدليل', counted.need > 0 && counted.saved === counted.need, counted);

    check('لا أخطاء في الصفحة', errors.length === 0, errors);
  } finally {
    await browser.close();
    server.close();
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { }
  }
  console.log('\n' + passes + ' نجح، ' + failures + ' فشل');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
