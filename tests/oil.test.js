#!/usr/bin/env node
/*
 * اختبارات التبويب الثاني: النظام الداخلي لوزارة النفط (oil.html).
 * يُبنى من القالب نفسه ببيانات src-oil، فتتحقق هذه الاختبارات مما يخصه:
 * شريط التبويبين، وفصوله وصوره في pages-oil، وبحثه وسجل بحثه المستقل،
 * وإحالاته بصيغه («المادة (13/خامس عشر)»، «المادة 4/ثانياً»)، وروابط بنوده
 * وبصمته. على نسخة file:// بحجم الحاسوب وبحجم الهاتف، كاختبارات الواجهة.
 */
'use strict';
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const puppeteer = require('puppeteer-core');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'oil.html')).href;
const MAIN = pathToFileURL(path.join(ROOT, 'index.html')).href;
const FP = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-oil', 'fingerprints.json'), 'utf8')).slice(-1)[0].fingerprint;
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

const DEVICES = [
  { name: 'حاسوب', phone: false, viewport: { width: 1400, height: 900 } },
  { name: 'هاتف', phone: true, viewport: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } }
];

async function open(browser, dev, url, errors) {
  const pg = await browser.newPage();
  await pg.setViewport(dev.viewport);
  pg.on('pageerror', e => errors.push(e.message));
  await pg.goto(url, { waitUntil: 'load' });
  await sleep(1200);
  return pg;
}

async function run(dev, browser) {
  console.log('\n— النظام الداخلي: ' + dev.name + ' —');
  const errors = [];
  const pg = await open(browser, dev, URL, errors);

  // شريط التبويبين
  const tabs = await pg.evaluate(() => [...document.querySelectorAll('.doc-tab')].map(a => ({
    text: a.textContent, href: a.getAttribute('href'), current: a.getAttribute('aria-current')
  })));
  check('تبويبان، والمفتوح النظام الداخلي', tabs.length === 2 && tabs[1].current === 'page' && tabs[1].href === 'oil.html' && !tabs[0].current, tabs);
  // نسخة منزّلة ملفاً واحداً: التبويب الآخر على الموقع المنشور
  check('تبويب التعليمات في النسخة المنزّلة يشير إلى الموقع المنشور',
    tabs[0].href === 'https://usama-kh75.github.io/contract-instructions-2025-offline/index.html', tabs[0].href);
  check('العنوان والبصمة والتوقيع', await pg.evaluate(fp =>
    document.title.startsWith('النظام الداخلي الموحد') &&
    document.getElementById('fingerprint').textContent === 'البصمة الرقمية المعتمدة: ' + fp &&
    document.getElementById('creditText').textContent === 'إعداد المهندس أسامة خليل هاشم' &&
    !document.querySelector('.tamper-banner'), FP));

  // الفصول وصورها
  const nav = await pg.evaluate(() => ({
    chapters: document.querySelectorAll('.chapter-btn[data-kind="chapter"]').length,
    annexes: document.querySelectorAll('.chapter-btn[data-kind="annex"]').length,
    groups: [...document.querySelectorAll('.nav-group-title')].map(e => e.textContent)
  }));
  check('أربعة فصول ولا ملاحق', nav.chapters === 4 && nav.annexes === 0 && nav.groups.join() === 'فصول النظام (4)', nav);
  check('الفصل 1 في الصفحة المطبوعة 3', await pg.$eval('#chapterPrinted', e => e.textContent) === 'الصفحة المطبوعة 3');
  const img = await pg.$eval('#chapterImage', e => ({ src: e.getAttribute('src'), ok: e.complete && e.naturalWidth > 0 }));
  check('صورة الصفحة من pages-oil وتظهر', img.src === './pages-oil/page-6.jpg' && img.ok, img);
  await pg.evaluate(() => [...document.querySelectorAll('.chapter-btn')].find(b => b.dataset.number === '4').click());
  await sleep(500);
  check('الفصل 4 يبدأ بالصفحة المطبوعة 17', await pg.$eval('#chapterPrinted', e => e.textContent) === 'الصفحة المطبوعة 17');

  // البحث: نتائجه من النظام وحده، وما لا نتيجة له في سجله هو لا سجل التعليمات
  const found = await pg.evaluate(async () => {
    performSearch('التأمينات الأولية');
    await new Promise(r => setTimeout(r, 500));
    const ids = [...document.querySelectorAll('.result-card')].map(b => b.dataset.id);
    return { n: ids.length, allOil: ids.every(id => id.startsWith('oil-')) };
  });
  check('بحث «التأمينات الأولية» يجد بنوداً من النظام', found.n > 0 && found.allOil, found);
  // «على» و«إلى» تُهملان في البحث: كانت القائمة بصيغتهما الأصلية والبحث
  // يقارن بعد التطبيع («علي» و«الي»)، فتُشترطان في كل بند. بند نصه بلا
  // «علي» ولا «الي» يجب أن يبقى في النتائج حين تُضاف إليه إحداهما.
  const stop = await pg.evaluate(() => {
    const text = x => x.title + ' ' + x.official + ' ' + x.explain + ' ' + x.keywords + ' ' + x.meta;
    const cand = idx.find(x => !text(x).includes('علي') && !text(x).includes('الي') && q(x.c.title).split(' ').some(w => w.length > 3));
    if (!cand) return { none: true };
    const word = q(cand.c.title).split(' ').find(w => w.length > 3);
    const has = v => search(v).some(c => c.id === cand.c.id);
    return { word, id: cand.c.id, plain: has(word), ala: has(word + ' على'), ila: has('إلى ' + word) };
  });
  check('«على» و«إلى» لا تُشترطان في نتائج البحث', !stop.none && stop.plain && stop.ala && stop.ila, stop);
  // «العطاء الموزون» لفظ ميداني لا يرد في النظام: يصل إلى بنود «أوطأ عطاء
  // متوازن» الثلاثة نتائجَ مباشرة، وكل تنبيه بأنه لا يرد حرفياً يسمّي النظام
  // لا التعليمات (كانت العبارات ثابتة بلفظ التعليمات في القالب)
  const weighted = await pg.evaluate(async () => {
    performSearch('العطاء الموزون');
    await new Promise(r => setTimeout(r, 500));
    const txt = s => [...document.querySelectorAll(s)].map(e => e.textContent);
    return {
      ids: [...document.querySelectorAll('.result-card')].map(b => b.dataset.id).sort(),
      badges: txt('.via-concept'),
      bar: txt('.concept-top').join(' '),
      chips: txt('.concept-chip')
    };
  });
  check('«العطاء الموزون» يجد بنود «متوازن» الثلاثة وحدها',
    weighted.ids.join() === ['oil-a12-2-1-works-award-basis', 'oil-a12-3-1-supply-award-basis', 'oil-a13-11-final-minutes'].join(), weighted.ids);
  check('شارة «لا يرد حرفياً» تسمّي النظام، والشريط يذكر أن النظام لا يحدد آلية',
    weighted.badges.length === 3 && weighted.badges.every(b => b === 'مصطلح مفاهيمي — لا يرد حرفياً في نص النظام') &&
    weighted.bar.includes('ولا يرد حرفياً في النظام.') && weighted.bar.includes('ولا طريقة لتعديل أسعاره') &&
    !weighted.bar.includes('التعليمات') && weighted.chips.some(c => c.startsWith('عطاء متوازن (3)')), weighted);
  // حجم صور الصفحات في بطاقة التثبيت من بيانات الوثيقة: كان نصاً ثابتاً
  // بحجم صور التعليمات (31 م.ب) فظهر في صفحة النظام وصوره 5 م.ب
  const html = { oil: fs.readFileSync(path.join(ROOT, 'oil.html'), 'utf8'), main: fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8') };
  check('حجم صور الصفحات بعد التثبيت: 5 م.ب في النظام و31 في التعليمات',
    html.oil.includes("'احفظ صور الصفحات (5 م.ب)'") && !html.oil.includes('31 م.ب') && html.main.includes("'احفظ صور الصفحات (31 م.ب)'"));
  const misses = await pg.evaluate(async () => {
    localStorage.removeItem('cic2025-oil-misses');
    const before = localStorage.getItem('cic2025-misses');
    performSearch('كلمةلاوجودلها');
    await new Promise(r => setTimeout(r, 500));
    return { oil: localStorage.getItem('cic2025-oil-misses') || '', main: localStorage.getItem('cic2025-misses') === before };
  });
  check('البحث بلا نتيجة يُسجَّل في سجل النظام لا سجل التعليمات', misses.oil.includes('كلمةلاوجودلها') && misses.main, misses);
  const jump = await pg.evaluate(async () => {
    performSearch('المادة 13');
    await new Promise(r => setTimeout(r, 500));
    return document.querySelectorAll('.result-card').length;
  });
  check('«المادة 13» تنتقل إلى المادة', jump > 0, jump);

  // الإحالات: 15 في النص، كلها روابط
  const refs = await pg.evaluate(() => {
    let n = 0;
    const titles = [];
    for (const c of data.clauses) {
      const f = linkRefs(c.officialText, c.article, c.clause);
      if (!f) continue;
      f.querySelectorAll('.ref-link').forEach(b => { n++; titles.push(c.id + ' → ' + b.title); });
    }
    return { n, titles };
  });
  check('إحالات النظام الخمس عشرة كلها روابط', refs.n === 15, refs);
  const special = t => refs.titles.find(x => x.startsWith(t));
  // ترتيبي تحت مجموعة حرفية (ج / ثانيا)، وترتيبي يقابل بنداً مرقماً (3)،
  // وترتيبي بلا أقواس بعد «في»: كانت الأولى والثانية تقف عند رأس المادة
  check('«المادة 4/ثانياً» تصل إلى ج / ثانيا', /المادة \(4\) \/ ج \/ ثانيا$/.test(special('oil-a13-16-1-simultaneous') || ''), special('oil-a13-16-1-simultaneous'));
  check('«المادة (14/ثالثاً)» تصل إلى البند 3', /المادة \(14\) \/ 3$/.test(special('oil-a17-1-1-b-no-performance') || ''), special('oil-a17-1-1-b-no-performance'));
  check('«ما ورد في أولاً من هذه المادة» رابط إلى أولا', /المادة \(6\) \/ أولا$/.test(special('oil-a6-works-intro') || ''), special('oil-a6-works-intro'));
  check('«المادة (13/خامس عشر)» تصل إلى خامس عشر', /المادة \(13\) \/ خامس عشر/.test(special('oil-a10-2-7-exceed-estimate') || ''), special('oil-a10-2-7-exceed-estimate'));
  check('«بالمادة 12/أولاً/10» تصل إلى أولاً / 10', /المادة \(12\) \/ أولا \/ 10/.test(special('oil-a13-9-verification') || ''), special('oil-a13-9-verification'));

  // رابط البند على صفحة النظام لا على صفحة التعليمات
  const link = await pg.evaluate(() => clauseLink(data.clauses.find(x => x.id === 'oil-a13-4-best-bid')));
  check('رابط البند على oil.html', link === 'https://usama-kh75.github.io/contract-instructions-2025-offline/oil.html#c/oil-a13-4-best-bid', link);

  if (dev.phone) {
    check('لا تمرير أفقي على الهاتف', await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }

  // تحويم روابط شريط الأدوات فوق صورة الصفحة: كان --accent-gold (3.06:1 نهاراً).
  // القاعدة نفسها تُقرأ من ورقة الأنماط، ولونها يُقاس على خلفية الشريط الفعلية.
  const hover = await pg.evaluate(() => {
    let rule = null;
    for (const s of document.styleSheets) {
      let rules;
      try { rules = s.cssRules; } catch (e) { continue; } // ورقة خارجية لا تُقرأ قواعدها
      for (const r of rules) {
        if (r.selectorText && r.selectorText.includes('.toolbar a:hover')) rule = r.style.getPropertyValue('color').trim();
      }
    }
    const bar = document.querySelector('.toolbar');
    const probe = document.createElement('span');
    probe.style.color = rule;
    bar.appendChild(probe);
    const rgb = s => s.match(/[\d.]+/g).slice(0, 4).map(Number);
    const fg = rgb(getComputedStyle(probe).color);
    probe.remove();
    let el = bar, bg;
    while (el) {
      const c = rgb(getComputedStyle(el).backgroundColor);
      if (c.length < 4 || c[3] > 0) { bg = c; break; }
      el = el.parentElement;
    }
    bg = bg || [255, 255, 255];
    const lum = c => {
      const v = c.slice(0, 3).map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
      return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    };
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    return { rule, ratio: Math.round((a + 0.05) / (b + 0.05) * 100) / 100 };
  });
  check('تحويم روابط شريط الأدوات بالذهبي الغامق وتباينه 4.5 على الأقل', hover.rule === 'var(--gold-text)' && hover.ratio >= 4.5, hover);

  check('لا أخطاء في الصفحة', errors.length === 0, errors);
  await pg.close();

  // الفتح من رابط بند
  const errs2 = [];
  const pg2 = await open(browser, dev, URL + '#c/oil-a13-4-best-bid', errs2);
  const landed = await pg2.evaluate(() => ({
    page: document.getElementById('chapterPrinted').textContent,
    title: (document.querySelector('.pi-item[aria-expanded=true] .pi-title') || {}).textContent
  }));
  const want = await pg2.evaluate(() => { const c = data.clauses.find(x => x.id === 'oil-a13-4-best-bid'); return { page: 'الصفحة المطبوعة ' + c.printedPage, title: c.title }; });
  check('رابط البند يفتحه في صفحته', landed.page === want.page && landed.title === want.title, { landed, want });
  check('لا أخطاء عند الفتح من رابط', errs2.length === 0, errs2);
  await pg2.close();

  // والتبويب الأول يعرف التبويبين كذلك
  const errs3 = [];
  const pg3 = await open(browser, dev, MAIN, errs3);
  const mainTabs = await pg3.evaluate(() => [...document.querySelectorAll('.doc-tab')].map(a => a.getAttribute('aria-current')));
  check('في صفحة التعليمات: التبويب الأول هو المفتوح', mainTabs.length === 2 && mainTabs[0] === 'page' && !mainTabs[1], mainTabs);
  check('لا أخطاء في صفحة التعليمات', errs3.length === 0, errs3);
  await pg3.close();
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: 'new',
    args: ['--no-sandbox', '--allow-file-access-from-files']
  });
  try {
    for (const dev of DEVICES) await run(dev, browser);
  } finally {
    await browser.close();
  }
  console.log('\n' + passes + ' نجح، ' + failures + ' فشل');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
