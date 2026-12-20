#!/usr/bin/env node
/*
 * يبني الوثيقتين من مصادرهما، بالقالب نفسه src/template.html:
 *   src/      ← «تعليمات العقود.html» و index.html (تعليمات تنفيذ العقود 2025)
 *   src-oil/  ← oil.html (النظام الداخلي الموحد لتعاقدات وزارة النفط)
 * لكل وثيقة بياناتها وdoc.json (نصوص الواجهة الخاصة بها) وبصمتها وسجلها.
 * أما النسخة وتاريخ الإصدار و«ما الجديد» فللتطبيق كله: من src/meta.json.
 *
 *   node build.js            بناء عادي
 *   node build.js --check    لا يكتب شيئاً، يخبرك فقط هل المُخرَج مطابق
 *   node build.js --force    يبني فوق مُخرَج عُدِّل باليد
 *
 * الملف المُخرَج مُولَّد: لا تحرّره. حرّر ملفات src ثم أعد البناء.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const SRC = path.join(ROOT, 'src');
const README = path.join(ROOT, 'README.md');

// الوثيقة الأولى هي التطبيق الأصلي: علاماتها في README وأسماء ملفاتها لم
// تتغير، فيبقى مُخرَجها كما كان حرفاً بحرف
const DOCS = [
  {
    dir: SRC,
    outputs: ['تعليمات العقود.html', 'index.html'],
    fpStart: '<!-- سجل البصمة: يُولَّد من src/fingerprints.json بـ«node build.js»، فلا تحرّره هنا -->',
    fpEnd: '<!-- نهاية سجل البصمة -->',
    lead: ''
  },
  {
    dir: path.join(ROOT, 'src-oil'),
    outputs: ['oil.html'],
    fpStart: '<!-- سجل بصمة النظام الداخلي: يُولَّد من src-oil/fingerprints.json بـ«node build.js»، فلا تحرّره هنا -->',
    fpEnd: '<!-- نهاية سجل بصمة النظام الداخلي -->',
    lead: 'النظام الداخلي الموحد لتعاقدات وزارة النفط (oil.html): '
  }
];

const args = process.argv.slice(2);
const CHECK = args.includes('--check');
const FORCE = args.includes('--force');

const lf = s => s.replace(/\r\n/g, '\n');
const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8'));

// نفس دالة البصمة المستعملة داخل الصفحة: FNV-1a 32-bit.
// تشمل المحتوى وحده — النسخة وتاريخ الإصدار خارجها عمداً، فتصحيح مطبعي
// يغيّر البصمة بينما رقم إصدار جديد لا يغيّرها.
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function assemble(DIR) {
  const order = readJson(path.join(DIR, 'order.json'));
  const clauses = [];
  const seen = new Set();

  for (const file of order) {
    const p = path.join(DIR, 'units', file);
    if (!fs.existsSync(p)) throw new Error('وحدة مفقودة: ' + file);
    const unit = readJson(p);
    if (!Array.isArray(unit.clauses)) throw new Error('لا توجد مصفوفة clauses في ' + file);
    for (const c of unit.clauses) {
      if (c.article !== unit.article) {
        throw new Error(file + ': البند ' + c.id + ' يحمل «' + c.article + '» بينما الوحدة «' + unit.article + '»');
      }
      if (seen.has(c.id)) throw new Error('معرّف مكرر: ' + c.id + ' في ' + file);
      seen.add(c.id);
      clauses.push(c);
    }
  }

  // أي ملف وحدة لا يذكره order.json هو عمل ضائع لا يصل إلى الصفحة
  const listed = new Set(order);
  const orphans = fs.readdirSync(path.join(DIR, 'units'))
    .filter(f => f.endsWith('.json') && !listed.has(f));
  if (orphans.length) throw new Error('وحدات غير مذكورة في order.json: ' + orphans.join('، '));

  const chapters = readJson(path.join(DIR, 'chapters.json'));
  const annexes = readJson(path.join(DIR, 'annexes.json'));
  // النسخة والتاريخ و«ما الجديد» للتطبيق كله، والتوقيع لكل وثيقة من بياناتها
  const meta = Object.assign({}, readJson(path.join(SRC, 'meta.json')), { credit: readJson(path.join(DIR, 'meta.json')).credit });
  if (!meta.credit) throw new Error(path.basename(DIR) + '/meta.json: التوقيع credit مفقود');
  // الصفحة تقارن الإصدارات رقماً رقماً (1.9 < 1.15)؛ صيغة أخرى تفسد المقارنة
  if (!/^\d+(\.\d+)*$/.test(String(meta.version))) throw new Error('صيغة الإصدار يجب أن تكون أرقاماً ونقاطاً فقط، مثل 1.16');
  const concepts = readJson(path.join(DIR, 'concepts.json'));

  // رقم أول مادة في كل فصل، بترتيب chapters.json. نطاق صفحات الفصل لا يكفي
  // لمعرفة مواده: صفحته الأولى تحمل غالباً آخر مواد الفصل السابق قبل عنوانه.
  // خارج البصمة كالمفاهيم: هو ترتيبٌ للتنقل لا نصٌّ رسمي.
  const chapterStarts = readJson(path.join(DIR, 'chapter-articles.json'));
  if (!Array.isArray(chapterStarts) || chapterStarts.length !== chapters.length ||
      chapterStarts.some((n, i) => !Number.isInteger(n) || (i && n <= chapterStarts[i - 1]))) {
    throw new Error('chapter-articles.json: يجب أن يكون ' + chapters.length + ' رقماً صحيحاً متزايداً، رقماً لكل فصل');
  }

  const integrity = fnv1a(JSON.stringify({ clauses, chapters, annexes, credit: meta.credit }));

  // ترتيب المفاتيح هنا مقصود: تسلسل الجذر يدخل في البصمة المطبوعة على
  // الصفحة، فتغييره يغيّرها دون أن يتغير حرف واحد من النص.
  // و«المفاهيم» خارج البصمة عمداً كالنسخة والتاريخ: هي أداة تنقّل لا نصّاً
  // رسمياً، فتصحيحُ مترادفٍ يجب ألا يجعل النسخة تبدو معبوثاً بها.
  return {
    data: {
      clauses,
      chapters,
      integrity,
      version: meta.version,
      releaseDate: meta.releaseDate,
      credit: meta.credit,
      annexes,
      concepts,
      chapterStarts,
      // ما الجديد في هذا الإصدار، يُعرض مرة واحدة بعد التحديث؛ خارج البصمة
      changes: Array.isArray(meta.changes) ? meta.changes : []
    },
    integrity
  };
}

// سجل البصمة المنشور في README.md. كل بصمة تُبنى يجب أن تكون آخر سطر في
// src/fingerprints.json بتاريخها ونسختها وسبب تغيّرها، وإلا توقف البناء:
// فلا تتغير البصمة التي بيد الزملاء دون أن يُوثَّق سببها، ولا تُمحى سابقتها.
function fingerprintLog(doc, integrity, meta) {
  const name = path.basename(doc.dir) + '/fingerprints.json';
  const log = readJson(path.join(doc.dir, 'fingerprints.json'));
  if (!Array.isArray(log) || !log.length) throw new Error(name + ' يجب أن يكون مصفوفة غير فارغة');
  if (log[log.length - 1].fingerprint !== integrity) {
    throw new Error('البصمة ' + integrity + ' غير مسجلة في آخر ' + name + ': أضف سطرها بتاريخها ونسختها وسبب تغيّرها، ثم ابنِ من جديد');
  }
  log.forEach((r, i) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !/^\d+(\.\d+)*$/.test(String(r.version)) ||
        !/^[0-9a-f]{8}$/.test(r.fingerprint) || !String(r.reason || '').trim()) {
      throw new Error(name + ': السطر ' + (i + 1) + ' يحتاج date مثل 2026-10-22، وversion، وfingerprint من ثمانية أحرف، وreason');
    }
    if (i && r.date < log[i - 1].date) throw new Error(name + ': السطر ' + (i + 1) + ' أقدم من الذي قبله');
  });
  const cell = s => String(s).replace(/\|/g, '\\|');
  return [
    doc.fpStart,
    doc.lead + 'الإصدار الحالي **' + meta.version + '** (' + meta.releaseDate + ')، والبصمة الرقمية المعتمدة **' + integrity + '**.',
    '',
    '| التاريخ | النسخة | البصمة | سبب التغيير |',
    '|---|---|---|---|',
    ...log.map(r => '| ' + r.date + ' | ' + r.version + ' | `' + r.fingerprint + '` | ' + cell(r.reason) + ' |'),
    doc.fpEnd
  ].join('\n');
}

function withLog(readme, doc, block) {
  const a = readme.indexOf(doc.fpStart);
  const b = readme.indexOf(doc.fpEnd);
  if (a < 0 || b < a) throw new Error('README.md: علامتا سجل البصمة مفقودتان (' + path.basename(doc.dir) + ')');
  return readme.slice(0, a) + block + readme.slice(b + doc.fpEnd.length);
}

// نصوص الواجهة الخاصة بكل وثيقة تُملأ في القالب عند البناء:
//   @@H:key@@  داخل HTML (يُهرَّب له & < > ")
//   @@S:key@@  داخل سلسلة JavaScript بين علامتي ' (يُهرَّب له \ و')
// فلا يحتاج الكود إلى معرفة أي الوثيقتين يعرض، ورمزٌ مجهول يوقف البناء.
function fillDoc(template, doc) {
  const escH = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const escS = v => String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n');
  return template.replace(/@@([HS]):([A-Za-z]+)@@/g, (m, kind, key) => {
    if (!(key in doc)) throw new Error('القالب يطلب «' + key + '» وليس في doc.json');
    return kind === 'H' ? escH(doc[key]) : escS(doc[key]);
  });
}

// شريط التبويبين: رابطٌ لكل وثيقة، والمفتوحة معلَّمة بـaria-current
function tabsFor(doc, docs) {
  const escH = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return docs.map(d => '<a class="doc-tab" href="' + escH(d.webFile) + '"' +
    (d.id === doc.id ? ' aria-current="page"' : '') + '>' + escH(d.tabLabel) + '</a>').join('');
}

function render(data, doc, docs) {
  const template = lf(fs.readFileSync(path.join(SRC, 'template.html'), 'utf8'));
  if (!template.includes('@@APPDATA@@')) throw new Error('القالب لا يحوي العلامة @@APPDATA@@');
  if (!template.includes('@@TABS@@')) throw new Error('القالب لا يحوي العلامة @@TABS@@');
  // الرموز قبل البيانات: نصٌّ في البيانات يشبه رمزاً لا يُمسّ
  return fillDoc(template, doc)
    .replace('@@TABS@@', () => tabsFor(doc, docs))
    .replace('@@APPDATA@@', () => JSON.stringify(data, null, 2));
}

function main() {
  const readmeOld = lf(fs.readFileSync(README, 'utf8'));
  let readme = readmeOld;
  const built = [];
  const docs = DOCS.map(d => readJson(path.join(d.dir, 'doc.json')));
  for (const [i, d] of DOCS.entries()) {
    const doc = docs[i];
    const { data, integrity } = assemble(d.dir);
    const out = render(data, doc, docs);
    readme = withLog(readme, d, fingerprintLog(d, integrity, data));
    const files = d.outputs.map(f => {
      const p = path.join(ROOT, f);
      const existing = fs.existsSync(p) ? lf(fs.readFileSync(p, 'utf8')) : null;
      return { f, p, existing, same: existing === out };
    });
    built.push({ d, data, integrity, out, files, stamp: path.join(d.dir, '.built-hash') });
  }

  // بصمة البناء: تتغير مع كل بناء يغيّر الصفحتين، فيتغير sw.js حتى لو بقي
  // رقم الإصدار، ويلتقط المتصفح عاملاً جديداً. ليست البصمة الرقمية المعتمدة
  // ولا تدخل فيها. تُحسب على ما يُكتب على القرص (index.html وoil.html).
  const pageOut = name => {
    const b = built.find(x => x.d.outputs.includes(name));
    if (!b) throw new Error('لا مُخرَج باسم ' + name);
    return b.out;
  };
  const BUILD = fnv1a(pageOut('index.html') + pageOut('oil.html'));
  const meta = readJson(path.join(SRC, 'meta.json'));
  const swOut = lf(fs.readFileSync(path.join(SRC, 'sw.js'), 'utf8'))
    .replace('@@VERSION@@', meta.version).replace('@@BUILD@@', BUILD);
  const swPath = path.join(ROOT, 'sw.js');

  if (CHECK) {
    const swSame = fs.existsSync(swPath) && lf(fs.readFileSync(swPath, 'utf8')) === swOut;
    const ok = built.every(b => b.files.every(x => x.same)) && readme === readmeOld && swSame;
    console.log(ok ? '✔ المُخرَج مطابق للمصادر' : '✘ المُخرَج يختلف عن المصادر — شغّل «node build.js»');
    process.exit(ok ? 0 : 1);
  }

  // حارس التحرير اليدوي: إن كان الملف الموجود لا يطابق ما بنيناه آخر مرة،
  // فقد حرّره أحد مباشرةً، والبناء سيمحو تعديله. أوقفه واطلب قراراً صريحاً.
  // يُفحص الملف الأول من كل وثيقة، وهو ما يحمل ختم آخر بناء.
  for (const b of built) {
    const first = b.files[0];
    if (first.existing !== null && !first.same && fs.existsSync(b.stamp) && !FORCE) {
      const stamped = fs.readFileSync(b.stamp, 'utf8').trim();
      if (fnv1a(first.existing) !== stamped) {
        console.error('توقف: «' + first.f + '» عُدِّل يدوياً بعد آخر بناء.');
        console.error('البناء سيمحو ذلك التعديل. انقل تغييرك إلى ' + path.basename(b.d.dir) + ' أولاً،');
        console.error('أو شغّل «node build.js --force» إن كنت تقصد إهماله.');
        process.exit(2);
      }
    }
  }

  // index.html نسخة من «تعليمات العقود.html» لأجل النشر على الويب: الرابط
  // العربي يُرمَّز إلى طلاسم في شريط العنوان، و«الصفحة الافتراضية» تحتاج هذا الاسم
  for (const b of built) {
    for (const x of b.files) fs.writeFileSync(x.p, b.out, 'utf8');
    fs.writeFileSync(b.stamp, fnv1a(b.out) + '\n', 'utf8');
  }
  // عامل الخدمة يحمل رقم الإصدار ليُبطل مخزن الإصدار السابق
  fs.writeFileSync(swPath, swOut, 'utf8');
  if (readme !== readmeOld) fs.writeFileSync(README, readme, 'utf8');

  console.log('بصمة البناء (BUILD): ' + BUILD);
  for (const b of built) {
    console.log('— ' + b.files.map(x => x.f).join(' و '));
    console.log('  بنود   : ' + b.data.clauses.length + ' (منها ' + b.data.clauses.filter(c => c.verbatim === true).length + ' حرفياً)');
    console.log('  البصمة : ' + b.integrity);
    console.log('  المُخرَج: ' + (b.files.every(x => x.same) ? 'لم يتغير' : 'تغيّر'));
  }
}

try {
  main();
} catch (e) {
  console.error('فشل البناء: ' + e.message);
  process.exit(1);
}
