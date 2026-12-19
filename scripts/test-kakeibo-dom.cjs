/**
 * test-kakeibo-dom.cjs — 家計簿(city-integrated.html)の結線を jsdom で統合検証。
 *   テンプレを埋め、js/core の全エンジンをインライン化、fetch をローカルデータへモックし、
 *   window.calcAll() を実行して #systems のカードと金額を検査する。
 *   会社員／自営／賞与／年金のみ の全経路と、JSランタイムエラーが無いことを確認。
 * 前提: devDependency jsdom（無ければ `npm i -D jsdom`）。
 * 実行: node scripts/test-kakeibo-dom.cjs
 */
'use strict';
const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');
const ROOT = path.join(__dirname, '..');

let html = fs.readFileSync(path.join(ROOT, 'templates/city-integrated.html'), 'utf8');
const fillMap = {
  '__CITY_SLUG__': 'testcity', '__PREF_SLUG__': 'tokyo', '__CITY_NAME__': 'テスト市',
  '__FISCAL_YEAR_LABEL__': '令和8年度', '__META_DESC__': 'test',
  '__CANONICAL_URL__': 'https://seido-keisan.jp/tokyo/testcity/kakeibo/',
  '__JSON_LD__': '{}', '__CSS_V__': 'x', '__JS_V__': 'x', '__LINK_JUMIN_BLOCK__': '',
  '__LINK_KOKUHO__': 'https://kokuho-keisan.jp/tokyo/testcity/',
  '__JUMIN_KYUCHI__': '1',
  '__SOURCE_SECTION__': '',        // 出典節は生成時に描く（scripts/lib/seido-provenance.cjs）。ここでは計算だけを見る
  '__KAIGO_YEAR__': '2026',       // 介護の年度（registry publishYear.kaigo を生成時に埋める・介護 R9 D1/D2）
  '__HAS_JUMIN_PAGE__': 'true',   // 1級地（期待値の calculateJumin も級地未指定＝1級地）
};
for (const [k, v] of Object.entries(fillMap)) html = html.split(k).join(v);

const engineMap = {
  '/js/core/shared/ui-input.js': 'js/core/shared/ui-input.js',
  '/js/core/shared/income.js': 'js/core/shared/income.js',
  '/js/core/jumin.js': 'js/core/jumin.js',
  '/js/core/kokuho.js': 'js/core/kokuho.js',
  '/js/core/kaigo.js': 'js/core/kaigo.js',
  '/js/core/kouki.js': 'js/core/kouki.js',
  '/js/core/hoiku.js': 'js/core/hoiku.js',
  '/js/core/shaho.js': 'js/core/shaho.js',
  '/js/core/shotoku.js': 'js/core/shotoku.js',
  '/js/core/shogakukin.js': 'js/core/shogakukin.js',
  '/js/core/shogakukin-bridge.js': 'js/core/shogakukin-bridge.js',
  '/js/core/furusato.js': 'js/core/furusato.js',
};
html = html.replace(/<script src="([^"?]+)\?v=x"><\/script>/g, (m, p) =>
  engineMap[p] ? '<script>' + fs.readFileSync(path.join(ROOT, engineMap[p]), 'utf8') + '</script>' : m);
html = html.replace(/<script async src="https:\/\/www\.googletagmanager[^<]*<\/script>/g, '');

// 保育料経路の統合検証用に、実在自治体の hoiku データを testcity として配信する（標準 inputBasis の自治体を選ぶ）
const HOIKU_FIXTURE = path.join(ROOT, 'data/municipalities/yokohama/hoiku-2026.json');
// 国保の結線検証用（2026-10-04 追加・TASKS X170-12）。介護分の有無を本人の年齢で検査するため、
// 実在自治体の kokuho データを testcity として配信する（介護分の率がある自治体）。
const KOKUHO_FIXTURE = path.join(ROOT, 'data/municipalities/ichihara/kokuho-2026.json');
// 社会保険料控除の一本化（2026-10-11・FN11）の検証用: 介護1号（verified）と後期高齢のデータも同じ自治体から配信する。
const KAIGO_FIXTURE = path.join(ROOT, 'data/municipalities/ichihara/kaigo-2026.json');
const KOUKI_FIXTURE = path.join(ROOT, 'data/municipalities/ichihara/kouki-2026.json');

const fetchLog = [];   // 家計簿が読みに行った URL（介護の年度の検査に使う）
function mkFetch(extra) {
  return (url) => {
    fetchLog.push(url);
    let p = null;
    if (extra && extra[url]) { const j = extra[url]; return Promise.resolve({ ok: true, json: () => Promise.resolve(j) }); }
    if (url.startsWith('/data/shaho/')) p = path.join(ROOT, 'data/shaho', url.split('/').pop());
    else if (url.startsWith('/data/national/')) p = path.join(ROOT, 'data/national', url.split('/').pop());
    else if (url === '/js/core/shogakukin-2026.json') p = path.join(ROOT, 'js/core/shogakukin-2026.json');
    else if (url === '/data/municipalities/testcity/hoiku-2026.json' && fs.existsSync(HOIKU_FIXTURE)) p = HOIKU_FIXTURE;
    else if (url === '/data/municipalities/testcity/kokuho-2026.json' && fs.existsSync(KOKUHO_FIXTURE)) p = KOKUHO_FIXTURE;
    else if (url === '/data/municipalities/testcity/kaigo-2026.json' && fs.existsSync(KAIGO_FIXTURE)) p = KAIGO_FIXTURE;
    else if (url === '/data/municipalities/testcity/kouki-2026.json' && fs.existsSync(KOUKI_FIXTURE)) p = KOUKI_FIXTURE;
    // その他の municipalities は 404（jumin は標準値で計算される）
    if (p && fs.existsSync(p)) { const j = JSON.parse(fs.readFileSync(p, 'utf8')); return Promise.resolve({ ok: true, json: () => Promise.resolve(j) }); }
    return Promise.resolve({ ok: false, status: 404, json: () => Promise.reject(new Error('404')) });
  };
}

// ── 期待値をエンジン直算で用意（DOM の結果と等値比較する） ──
const ShahoN = require('../js/core/shaho.js');
const { calculateJumin } = require('../js/core/jumin.js');
const { calcHoiku } = require('../js/core/hoiku.js');
const shahoData = ShahoN.loadData(path.join(ROOT, 'data', 'shaho'));
function expectShahoAnnual(salary, bonus, age) { // テンプレ shahoAnnual と同式
  const input = { monthlySalary: Math.round(salary / 12), targetMonth: '2026-07', prefSlug: 'tokyo', age, koyoCategory: 'ippan' };
  if (bonus > 0) { input.bonus = bonus; input.bonusYearToDate = 0; }
  const r = ShahoN.calculateShaho(input, shahoData);
  const m = r.health.employee + r.care.employee + r.shienkin.employee + r.koseiNenkin.employee + r.koyo.employee;
  let bE = 0;
  if (r.bonus) { const b = r.bonus; bE = b.health.employee + b.care.employee + b.shienkin.employee + b.koseiNenkin.employee + ((b.koyo && b.koyo.employee) || 0); }
  return Math.round(m * 12 + bE);
}
// ── 奨学金の期待値（テンプレの supporter 構築と同式・bridge 直算） ──
const SG = require('./load-shogakukin.cjs');
function expectShogaku(salary, bonus, spouseSalary, opts) {
  opts = opts || {};
  const bridge = SG.bridge(), spec = SG.spec();
  const children = opts.children || 1;
  const hasSpouse = !(spouseSalary > 0);
  const sup = [{ salary: salary + bonus, pension: opts.pension || 0, age: opts.age || 40,
    socialInsurance: expectShahoAnnual(salary, bonus, opts.age || 40),
    hasSpouseDeduction: hasSpouse, dependents: (hasSpouse ? 1 : 0) + children }];
  if (spouseSalary > 0) sup.push({ salary: spouseSalary, age: 40,
    socialInsurance: expectShahoAnnual(spouseSalary, 0, 40), dependents: children });
  return bridge.calcFromIncome(spec, null, {
    supportersIncome: sup,
    student: { level: opts.level || '大学', schoolType: opts.setti || '私立', attendance: opts.attend || '自宅' },
    childrenCount: children,
  });
}

function expectHoikuMonthly(salary, bonus) { // テンプレ _juminOf→calcHoikuFromSalaries と同式（単親・第1子・1,2歳）
  const M = JSON.parse(fs.readFileSync(HOIKU_FIXTURE, 'utf8'));
  const si = expectShahoAnnual(salary, bonus, 40);
  const f = calculateJumin(null, { salary: salary + bonus, pension: 0, otherIncome: 0, age: 40, socialInsurance: si });
  const input = { age: 'age1_2', hitorioya: false, month: (M.fiscalSwitch || 9),
    father: { shotokuwari: f.hoikuShotokuwari }, mother: { shotokuwari: 0 }, isSeireiNotice: false,
    hikazei: false, childOrder: 1 };
  return calcHoiku(input, M).monthly || 0;
}

(async () => {
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://seido-keisan.jp/tokyo/testcity/kakeibo/' });
  const w = dom.window;
  w.fetch = mkFetch();
  const errs = [];
  w.addEventListener('error', e => errs.push(String(e.error || e.message)));
  await new Promise(r => { if (w.document.readyState === 'complete') r(); else w.addEventListener('load', r); });

  const setVal = (id, v) => { const el = w.document.getElementById(id); if (el) el.value = v; };
  async function run(opts) {
    setVal('salary', String(opts.salary || ''));
    setVal('pension', String(opts.pension || ''));
    setVal('sideIncome', opts.sideIncome ? String(opts.sideIncome) : '');
    setVal('age', String(opts.age || ''));
    setVal('family', '1');
    if (w.document.getElementById('employment')) w.document.getElementById('employment').value = opts.employment || 'kaishain';
    setVal('bonus', opts.bonus != null ? String(opts.bonus) : '');
    // 扶養・配偶者（2026-10-11 X183）: 指定が無ければ「なし」に戻す
    const fam = opts.family || {};
    if (w.document.getElementById('famSpouse')) w.document.getElementById('famSpouse').value = fam.spouse || '';   // 既定＝「選んでください」（2026-11-28）
    setVal('famDepGeneral', fam.general ? String(fam.general) : '');
    setVal('famDepSpecific', fam.specific ? String(fam.specific) : '');
    setVal('famDepElderly', fam.elderly ? String(fam.elderly) : '');
    setVal('famDepParent', fam.parent ? String(fam.parent) : '');
    setVal('famDepYoung', fam.young ? String(fam.young) : '');   // 16歳未満の子（2026-10-23 X223）
    // 本人の区分・障害（2026-10-30 全方向試算 C058）
    if (w.document.getElementById('famSelfStatus')) w.document.getElementById('famSelfStatus').value = fam.selfStatus || 'none';
    if (w.document.getElementById('famSelfDisability')) w.document.getElementById('famSelfDisability').value = fam.selfDisability || 'none';
    // 配偶者の給与年収・働き方（2026-10-12 X184）: 指定が無ければ空欄・会社員に戻す
    setVal('famSpouseSalary', fam.spouseSalary ? String(fam.spouseSalary) : '');
    if (w.document.getElementById('famSpouseWork')) w.document.getElementById('famSpouseWork').value = fam.spouseWork || 'kaishain';
    setVal('famSpouseAge', fam.spouseAge ? String(fam.spouseAge) : '');
    setVal('famSpousePension', fam.spousePension ? String(fam.spousePension) : '');
    await w.calcAll();
    const sys = w.document.getElementById('systems').innerHTML;
    const grand = w.document.getElementById('grandAmt').textContent;
    const heads = [...sys.matchAll(/ci-grp-head[^>]*>([^<]*)<span[^>]*>([^<]*)</g)].map(m => [m[1].trim(), m[2].trim()]);
    return { sys, grand, heads };
  }
  const num = s => Number((s || '').replace(/[^\d]/g, ''));
  const find = (hs, name) => hs.find(h => h[0] === name);

  const r1 = await run({ salary: 6000000, age: 40, employment: 'kaishain' });
  const r2 = await run({ salary: 6000000, age: 40, employment: 'kaishain', bonus: 1000000 });
  const r3 = await run({ salary: 6000000, age: 40, employment: 'jiei' });
  const r4 = await run({ salary: 0, pension: 2500000, age: 67, employment: 'kaishain' });
  // 国保の介護分（2026-10-04 追加）: 自営・本人45歳は介護分あり、本人30歳はなし
  const r5 = await run({ salary: 6000000, age: 45, employment: 'jiei' });
  const r6 = await run({ salary: 6000000, age: 30, employment: 'jiei' });
  // 社会保険料控除の一本化（2026-10-11）: 年金のみ・自営67歳（国保＋介護1号）、年金のみ・自営77歳（後期高齢＋介護1号）
  const r7 = await run({ salary: 0, pension: 2500000, age: 67, employment: 'jiei' });
  const r8 = await run({ salary: 0, pension: 2500000, age: 77, employment: 'jiei' });
  // 軽減判定の年金特別控除（2026-10-24・X221）: 66歳・年金195万（所得85万）の国保、77歳・年金165万（所得55万）の後期
  const p15k = await run({ salary: 0, pension: 1950000, age: 66, employment: 'jiei' });
  // 社保の年齢（2026-10-24・X224）: 会社員 72歳（厚年なし）・76歳（健保なし＝後期高齢者医療）
  const s72 = await run({ salary: 3000000, age: 72, employment: 'kaishain' });
  const s76 = await run({ salary: 3000000, age: 76, employment: 'kaishain' });
  const p15kk = await run({ salary: 0, pension: 1650000, age: 77, employment: 'jiei' });
  // 給与所得者等の数（2026-10-25・全方向試算 B-4）: 自営夫婦35歳、本人の給与50万（55万以下）、配偶者 給与110万（所得45万）
  const ern = await run({ salary: 500000, age: 35, employment: 'jiei', family: { spouseSalary: 1100000, spouseWork: 'jiei', spouseAge: 35 } });
  // 擬制世帯主（2026-10-25・全方向試算 B-3）: 本人 会社員35歳・給与70万（所得5万）、配偶者 自営35歳・給与108万（所得43万）だけが国保
  const gis = await run({ salary: 700000, age: 35, employment: 'kaishain', family: { spouseSalary: 1080000, spouseWork: 'jiei', spouseAge: 35 } });
  // 特定同一世帯所属者（2026-10-25・全方向試算 B-2）: 本人 70歳・年金170万（所得60万）が国保、配偶者 76歳・年金200万（所得90万）が後期
  const tkd = await run({ salary: 0, pension: 1700000, age: 70, employment: 'jiei', family: { spousePension: 2000000, spouseAge: 76 } });
  // 所得金額調整控除（2026-10-25・全方向試算 A-2）: 自営 66歳・給与200万（所得132万）＋年金200万（所得90万）→ 合計所得 212万（10万引く）
  const adj = await run({ salary: 2000000, pension: 2000000, age: 66, employment: 'jiei' });
  //   配偶者 70歳・給与110万（所得45万）＋年金133万（所得23万）→ 68万 − 10万 = 58万 で配偶者控除（引かないと 68万で特別控除）
  const adjSp = await run({ salary: 6000000, age: 45, employment: 'kaishain', family: { spouse: 'elderly', spouseSalary: 1100000, spousePension: 1330000, spouseAge: 70 } });

  // 保育料 opt-in（賞与なし／あり）— エンジン直算との等値検証
  const optIn = w.document.getElementById('hoikuOptIn');
  if (optIn) { optIn.checked = true; }
  const h1 = await run({ salary: 6000000, age: 40, employment: 'kaishain' });
  const h2 = await run({ salary: 6000000, age: 40, employment: 'kaishain', bonus: 1000000 });
  if (optIn) { optIn.checked = false; }
  // 16歳未満の子（2026-10-23 X223）: 給与130万（所得65万）・単身は均等割の非課税限度45万を超えて課税。
  //   子1人を入れると限度101万（35万×2＋10万＋21万・地方税法施行令 第47条の3）で非課税になる
  const y0 = await run({ salary: 1300000, age: 30, employment: 'kaishain' });
  const y1 = await run({ salary: 1300000, age: 30, employment: 'kaishain', family: { young: 1 } });
  if (optIn) { optIn.checked = true; }
  const y2 = await run({ salary: 1300000, age: 30, employment: 'kaishain' });   // 保育料も試算 → 保育所の子1人を16歳未満として数える
  if (optIn) { optIn.checked = false; }

  let pass = 0, fail = 0;
  const A = (l, c) => { console.log(`${c ? '✓' : '✗'} ${l}`); c ? pass++ : fail++; };
  const shaho1 = find(r1.heads, '社会保険（会社員）'), tax1 = find(r1.heads, '所得税');
  A('会社員: 社会保険カードが実額表示', !!shaho1 && /円\/年/.test(shaho1[1]));
  A('会社員: 社会保険が約93万円(±3万)', shaho1 && Math.abs(num(shaho1[1]) - 930000) < 30000);
  A('会社員: 所得税カードが実額表示', !!tax1 && /円\/年/.test(tax1[1]));
  A('会社員: 国保カードは出ない', !/国民健康保険/.test(r1.sys));
  A('自営: 国保枠が出て社保カードは出ない', /国民健康保険/.test(r3.sys) && !find(r3.heads, '社会保険（会社員）'));
  {
    const { calculateKokuho } = require('./lib/kokuho-loader.cjs');
    const { calcSalaryIncome } = require('../js/core/shared/income.js');
    const kd = JSON.parse(fs.readFileSync(KOKUHO_FIXTURE, 'utf8'));
    const income = calcSalaryIncome(6000000);
    const base = { income, family: 1, preschool: 0, under18: 0, salaryPensionCount: 1, fixedAssetTax: 0 };
    const k45 = find(r5.heads, '国民健康保険'), k30 = find(r6.heads, '国民健康保険');
    A('自営45歳: 国保に介護分が入る（care=1 の直算と一致）', !!k45 && num(k45[1]) === calculateKokuho({ ...base, care: 1 }, kd).total);
    A('自営30歳: 国保に介護分は入らない（care=0 の直算と一致）', !!k30 && num(k30[1]) === calculateKokuho({ ...base, care: 0 }, kd).total);
    // 国保カードの内訳（2026-10-04 追加・TASKS X173-5）: 子ども・子育て支援金分の行があり、
    // 医療・支援・介護・子どもの4行の和が見出しの総額と一致する（旧実装は子ども分の行が無く、全自治体でずれていた）。
    // 法定軽減の行は各分から差し引き済みの額の再掲なので和に含めない（軽減なしの所得で検証）。
    const kokuhoCard = r5.sys.split("ci-grp'").find(s => s.includes('国民健康保険'));
    const rowVal = label => { const m = kokuhoCard && kokuhoCard.match(new RegExp('>' + label + '</div><div[^>]*>(-?[\\d,]+) 円')); return m ? num(m[1]) : null; };
    const rows45 = ['医療分', '支援分', '介護分', '子ども・子育て支援金分'].map(rowVal);
    const exp45 = calculateKokuho({ ...base, care: 1 }, kd);
    A('自営45歳: 国保の内訳に子ども・子育て支援金分の行がある（直算と一致）', rows45[3] !== null && rows45[3] === exp45.childcareTotal && exp45.childcareTotal > 0);
    A('自営45歳: 国保の内訳4行の和が総額と一致', rows45.every(v => v !== null) && rows45.reduce((a, b) => a + b, 0) === num(k45[1]));
    // 法定軽減の行は「差し引き済み」と書き、「-」を付けない（2026-10-08・TASKS X173-22）
    A('自営45歳: 国保の法定軽減の行は「上の各分から差し引き済み」と書き、金額に「-」が無い',
      !!kokuhoCard && /法定軽減（上の各分から差し引き済み）<\/div><div[^>]*>[\d,]+ 円/.test(kokuhoCard));
  }
  // ── 社会保険料控除の一本化（2026-10-11・プロジェクト「ふるさと納税」18 §0-1 / FN11）──
  //   自営・年金の社会保険料控除は、同じページで計算した国保・後期高齢・介護1号（＋国民年金データがあれば定額）の実額。
  //   旧実装は給与×14.4%（年金のみは0）。住民税カード・保育料・ふるさと納税の上限は同じ控除から出る。
  {
    const { calculateKokuho } = require('./lib/kokuho-loader.cjs');
    const { calcSalaryIncome, calcPensionIncome } = require('../js/core/shared/income.js');
    const { calculateKaigo } = require('../js/core/kaigo.js');
    const { calculateKouki } = require('../js/core/kouki.js');
    const F = require('../js/core/furusato.js');
    const Shotoku = require('../js/core/shotoku.js');
    const fzData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/national/furusato-2027.json'), 'utf8'));
    const kiso26 = Shotoku.loadParams(2026, JSON.parse(fs.readFileSync(path.join(ROOT, 'data/national/shotokuzei-2026.json'), 'utf8'))).kisoKojo;
    const kd = JSON.parse(fs.readFileSync(KOKUHO_FIXTURE, 'utf8'));
    const kgd = JSON.parse(fs.readFileSync(KAIGO_FIXTURE, 'utf8'));
    const kkd = JSON.parse(fs.readFileSync(KOUKI_FIXTURE, 'utf8'));
    const nenkinPath = path.join(ROOT, 'data/national/kokumin-nenkin-2026.json');
    const nenkinAnnual = fs.existsSync(nenkinPath) ? (JSON.parse(fs.readFileSync(nenkinPath, 'utf8')).monthly || 0) * 12 : 0;
    const siLine = (sys) => { const m = sys.match(/社会保険料控除（住民税・所得税に共通）: ([\d,]+) 円（([^）]*)）/); return m ? { total: num(m[1]), parts: m[2] } : null; };

    // (a) 自営・給与600万・40歳: 控除 = 国保（介護分あり）＋国民年金（データがあれば）
    const inc600 = calcSalaryIncome(6000000);
    const kok600 = calculateKokuho({ income: inc600, family: 1, preschool: 0, under18: 0, care: 1, salaryPensionCount: 1, fixedAssetTax: 0 }, kd).total;
    const si600 = kok600 + nenkinAnnual;
    const sl3 = siLine(r3.sys);
    A('自営600万: 社会保険料控除の行が出て、国保の実額（＋国民年金）に一致', !!sl3 && sl3.total === si600 && /国民健康保険/.test(sl3.parts));
    const j600 = calculateJumin(null, { salary: 6000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: si600 });
    A('自営600万: 住民税カードが国保実額を控除した直算と一致', num(find(r3.heads, '住民税')[1]) === j600.total);
    // ふるさと納税の上限: 令和9年度分で組み立て直す。手計算（2026-10-11・国民年金 17,920円×12=215,040 あり）:
    //   社保 601,018（市原市 国保・介護分あり）+215,040=816,058／給与所得 436万／課税総所得 4,360,000−816,058−430,000=3,113,942→3,113,000／
    //   所得割 311,300−2,500=308,800／調整額 5万+(104万−48万)=61万 → 基準額 2,503,000 → 79.79% → 上限 floor(61,760×100000/79790)+2,000=79,403 → 表示 79,000。
    //   （国民年金データが無い場合: 社保 601,018／課税 3,328,000／所得割 330,300／基準 2,718,000 → 84,792 → 84,000）
    const j27 = calculateJumin(null, { salary: 6000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: si600, fiscalYear: 2027, taxCredits: 0 });
    const fz = F.calcFurusatoLimit({ incomeLevy: j27.incomeLevy, taxableIncome: j27.taxableIncome, humanDeductionDiff: j27.humanDeductionDiff, shotokuBasicDeduction: F.furusatoShotokuBasicDeduction(j27.totalIncome, kiso26) }, fzData);
    const fzHead = find(r3.heads, 'ふるさと納税の上限（目安）');
    A('自営600万: ふるさと納税の上限カードが出る', !!fzHead);
    A(`自営600万: ふるさと納税の上限が国保実額ベースの直算と一致（${Math.floor(fz.limit / 1000) * 1000}円＝手計算 ${nenkinAnnual ? '79,000' : '84,000'}円）`,
      !!fzHead && num(fzHead[1]) === Math.floor(fz.limit / 1000) * 1000 && num(fzHead[1]) === (nenkinAnnual ? 79000 : 84000));
    A('自営600万: ふるさと納税の上限は年間負担の合計に入らない', num(r3.grand) === r3.heads.filter(h => h[0] !== 'ふるさと納税の上限（目安）').reduce((a, h) => a + num(h[1]), 0));

    // (b) 年金のみ250万・67歳・自営: 控除 = 国保（介護分なし）＋介護1号。国民年金は60歳以上なので入らない
    const pInc = calcPensionIncome(2500000, 67);
    const kok67 = calculateKokuho({ income: pInc, family: 1, preschool: 0, under18: 0, care: 0, salaryPensionCount: 1, fixedAssetTax: 0 }, kd).total;
    const jPre = calculateJumin(null, { salary: 0, pension: 2500000, otherIncome: 0, age: 67, socialInsurance: kok67 });
    const kg67 = calculateKaigo(kgd, { pensionIncome: 2500000, totalIncome: pInc, sumIncome: 2500000, isSelfTaxable: !!jPre.isTaxable, isHouseholdAllNonTaxable: !jPre.isTaxable });
    const si67 = kok67 + kg67.annual;
    const sl7 = siLine(r7.sys);
    A('年金250万・67歳: 社会保険料控除 = 国保＋介護1号（直算と一致・旧実装は0）', !!sl7 && sl7.total === si67 && /国民健康保険/.test(sl7.parts) && /介護保険/.test(sl7.parts) && !/国民年金/.test(sl7.parts));
    const j67 = calculateJumin(null, { salary: 0, pension: 2500000, otherIncome: 0, age: 67, socialInsurance: si67 });
    A('年金250万・67歳: 住民税カードが国保＋介護を控除した直算と一致', num(find(r7.heads, '住民税')[1]) === j67.total);
    A('年金250万・67歳: 介護保険（第1号）カードが社会保険料控除と同じ額', !!find(r7.heads, '介護保険（第1号）') && num(find(r7.heads, '介護保険（第1号）')[1]) === kg67.annual);
    A('年金250万・67歳: 住民税は控除0の旧実装より少ない', j67.total < calculateJumin(null, { salary: 0, pension: 2500000, otherIncome: 0, age: 67, socialInsurance: 0 }).total);

    // (c) 年金のみ250万・77歳・自営: 控除 = 後期高齢＋介護1号。国保カードは出ない
    const pInc77 = calcPensionIncome(2500000, 77);
    const kk77 = calculateKouki({ totalIncome: pInc77 }, kkd).total;
    const jPre77 = calculateJumin(null, { salary: 0, pension: 2500000, otherIncome: 0, age: 77, socialInsurance: kk77 });
    const kg77 = calculateKaigo(kgd, { pensionIncome: 2500000, totalIncome: pInc77, sumIncome: 2500000, isSelfTaxable: !!jPre77.isTaxable, isHouseholdAllNonTaxable: !jPre77.isTaxable });
    const sl8 = siLine(r8.sys);
    A('年金250万・77歳: 後期高齢者医療カードが実額で出る（直算と一致）', !!find(r8.heads, '後期高齢者医療') && num(find(r8.heads, '後期高齢者医療')[1]) === kk77);
    A('年金250万・77歳: 社会保険料控除 = 後期高齢＋介護1号（直算と一致）', !!sl8 && sl8.total === kk77 + kg77.annual && /後期高齢者医療/.test(sl8.parts));
    A('年金250万・77歳: 国保カードは出ない', !/国民健康保険/.test(r8.sys));
  }
  A('賞与ありは合計が大きい', num(r2.grand) > num(r1.grand));
  A('賞与ありは住民税も所得税も増える（給与＋賞与で課税）',
    num(find(r2.heads, '住民税')[1]) > num(find(r1.heads, '住民税')[1]) &&
    num(find(r2.heads, '所得税')[1]) > num(find(r1.heads, '所得税')[1]));

  // ── 保育料の結線（賞与→住民税→保育料指数の伝播をエンジン直算と等値比較） ──
  const hoiku1 = find(h1.heads, '保育料（認可・0〜2歳）');
  const hoiku2 = find(h2.heads, '保育料（認可・0〜2歳）');
  const exp1 = expectHoikuMonthly(6000000, 0);
  const exp2 = expectHoikuMonthly(6000000, 1000000);
  A('保育料カードが出る（opt-in・実データ）', !!hoiku1 && !!hoiku2);
  A(`保育料(賞与なし)がエンジン直算と一致（月額 ${exp1.toLocaleString()}円）`, hoiku1 && num(hoiku1[1]) === exp1 * 12);
  A(`保育料(賞与100万)がエンジン直算と一致（月額 ${exp2.toLocaleString()}円）`, hoiku2 && num(hoiku2[1]) === exp2 * 12);
  A('賞与は保育料を下げない（賞与込み指数で判定）', exp2 >= exp1 && hoiku2 && num(hoiku2[1]) >= num(hoiku1[1]));

  // ── 奨学金の結線（opt-in・支援カード＝合計に加算しない・bridge 直算と等値比較） ──
  const sgOptIn = w.document.getElementById('shogakuOptIn');
  const setSel = (id, v) => { const el = w.document.getElementById(id); if (el) el.value = v; };
  if (sgOptIn) sgOptIn.checked = true;

  // (a) 会社員600万・配偶者なし・子1人・大学私立自宅
  setVal('shogakuSpouse', ''); setSel('shogakuLevel', '大学'); setSel('shogakuSetti', '私立');
  setSel('shogakuAttend', '自宅'); setSel('shogakuChildren', '1');
  const s1 = await run({ salary: 6000000, age: 40, employment: 'kaishain' });
  const e1 = expectShogaku(6000000, 0, 0, {});
  // (b) 会社員250万・配偶者なし（低所得帯＝区分あり想定）
  const s2 = await run({ salary: 2500000, age: 40, employment: 'kaishain' });
  const e2 = expectShogaku(2500000, 0, 0, {});
  // (c) 会社員1,200万・子3人以上＝多子世帯（減免満額・給付0）
  setSel('shogakuChildren', '3');
  const s3 = await run({ salary: 12000000, age: 40, employment: 'kaishain' });
  const e3 = expectShogaku(12000000, 0, 0, { children: 3 });
  // (d) 共働き 600万＋300万・子2人
  setSel('shogakuChildren', '2'); setVal('shogakuSpouse', '3000000');
  const s4 = await run({ salary: 6000000, age: 40, employment: 'kaishain' });
  const e4 = expectShogaku(6000000, 0, 3000000, { children: 2 });
  if (sgOptIn) sgOptIn.checked = false;
  setVal('shogakuSpouse', '');

  const sgName = '奨学金（給付型＋授業料減免）';
  const sgShortOf = (r) => r.kubunCode
    ? (r.kubun + '（' + (r.ratioLabel === '満額' ? '満額' : '支援' + r.ratioLabel) + '）')
    : (r.isTashiSetai ? '多子世帯' : '対象外（目安）');
  const grantOf = (sys) => { const m = sys.match(/給付奨学金（月額）<\/div><div[^>]*>([\d,]+) 円/); return m ? num(m[1]) : null; };
  const redOf = (sys) => { const m = sys.match(/授業料減免（年額上限）<\/div><div[^>]*>([\d,]+) 円/); return m ? num(m[1]) : null; };

  const sg1 = find(s1.heads, sgName), sg2 = find(s2.heads, sgName), sg3 = find(s3.heads, sgName), sg4 = find(s4.heads, sgName);
  A('奨学金カードが出る（opt-in）', !!sg1 && !!sg2 && !!sg3 && !!sg4);
  A(`奨学金(600万・子1) 区分が bridge 直算と一致（${sgShortOf(e1)}）`, sg1 && sg1[1] === sgShortOf(e1));
  A(`奨学金(250万・子1) 区分が bridge 直算と一致（${sgShortOf(e2)}）`, sg2 && sg2[1] === sgShortOf(e2));
  A(`奨学金(250万) 給付月額一致（${e2.grantMonthly.toLocaleString()}円）`,
    e2.grantMonthly > 0 ? grantOf(s2.sys) === e2.grantMonthly : grantOf(s2.sys) === null);
  A(`奨学金(250万) 減免上限一致（${e2.reductionCap.tuition.toLocaleString()}円）`,
    e2.reductionCap.tuition > 0 ? redOf(s2.sys) === e2.reductionCap.tuition : redOf(s2.sys) === null);
  A(`奨学金(1200万・子3) 多子世帯＝減免満額・給付なし（${sgShortOf(e3)}）`,
    sg3 && sg3[1] === sgShortOf(e3) && grantOf(s3.sys) === null &&
    (e3.reductionCap.tuition > 0 ? redOf(s3.sys) === e3.reductionCap.tuition : true));
  A(`奨学金(共働き900万・子2) 区分一致（${sgShortOf(e4)}）`, sg4 && sg4[1] === sgShortOf(e4));
  A('奨学金は合計に加算しない（支援カード）', num(s1.grand) === num(r1.grand));

  // ── 扶養・配偶者の入力（2026-10-11 X183）: 住民税・所得税・ふるさと納税の上限に同じ家族構成が効く ──
  {
    const F = require('../js/core/furusato.js');
    const Shotoku = require('../js/core/shotoku.js');
    const fzData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/national/furusato-2027.json'), 'utf8'));
    const shotokuDb = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/national/shotokuzei-2026.json'), 'utf8'));
    const eng = Shotoku.createEngineFromDB(2026, shotokuDb);
    const kiso26 = Shotoku.loadParams(2026, shotokuDb).kisoKojo;
    const { calculateKokuho } = require('./lib/kokuho-loader.cjs');
    const { calcSalaryIncome } = require('../js/core/shared/income.js');
    const kd = JSON.parse(fs.readFileSync(KOKUHO_FIXTURE, 'utf8'));
    const nenkinPath = path.join(ROOT, 'data/national/kokumin-nenkin-2026.json');
    const nenkinAnnual = fs.existsSync(nenkinPath) ? (JSON.parse(fs.readFileSync(nenkinPath, 'utf8')).monthly || 0) * 12 : 0;
    const fam = { spouse: 'general', general: 1, specific: 1 };
    // 住民税の控除: 配偶者33万＋一般扶養33万＋特定扶養45万＝111万。人的控除差: 5万＋5万＋5万＋18万＝33万（第37条第1号イ）
    const famJ = { spouseDeduction: 330000, dependentDeduction: 1110000 - 330000, dependents: 3, humanDeductionDiff: 330000 };
    A('人的控除差: 配偶者＋一般扶養1＋特定扶養1 ＝ 33万（furusato.js の表引き）', F.furusatoHumanDeductionDiff({ selfTotalIncome: 3560000, spouse: 'general', dependentGeneral: 1, dependentSpecific: 1 }, fzData) === 330000);

    // (a) 会社員 500万・40歳・配偶者＋子2（一般1・特定1）
    const f1 = await run({ salary: 5000000, age: 40, employment: 'kaishain', family: fam });
    const si1 = expectShahoAnnual(5000000, 0, 40);
    const j1 = calculateJumin(null, Object.assign({ salary: 5000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: si1 }, famJ));
    A('会社員500万・家族あり: 住民税カードが控除込みの直算と一致', num(find(f1.heads, '住民税')[1]) === j1.total);
    const j0 = calculateJumin(null, { salary: 5000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: si1 });
    A('会社員500万・家族あり: 住民税は家族なしより少ない', j1.total < j0.total);
    const st1 = eng.calcShotokuzei({ salary: 5000000, socialInsurance: si1, spouse: { income: 0, age70plus: false }, dependents: { general: 1, specific: 1, elderly: 0, elderlyCoRes: 0 } });
    A('会社員500万・家族あり: 所得税カードが配偶者・扶養控除込みの直算と一致', num(find(f1.heads, '所得税')[1]) === Math.round(st1.annualTax));
    const j27 = calculateJumin(null, Object.assign({ salary: 5000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: si1, fiscalYear: 2027, taxCredits: 0 }, famJ));
    const fz1 = F.calcFurusatoLimit({ incomeLevy: j27.incomeLevy, taxableIncome: j27.taxableIncome, humanDeductionDiff: j27.humanDeductionDiff, shotokuBasicDeduction: F.furusatoShotokuBasicDeduction(j27.totalIncome, kiso26) }, fzData);
    const fzHead1 = find(f1.heads, 'ふるさと納税の上限（目安）');
    A('会社員500万・家族あり: ふるさと納税の上限が家族込みの直算と一致', !!fzHead1 && num(fzHead1[1]) === Math.floor(fz1.limit / 1000) * 1000);
    A('会社員500万・家族あり: 控除内訳の行に配偶者・扶養控除 1,110,000 円と人的控除差 330,000 円が出る', /配偶者・扶養控除（住民税）: 1,110,000 円（人的控除差 330,000 円）/.test(f1.sys));

    // (b) 自営 500万・40歳・同じ家族: 社会保険料控除は国保（家族入力は国保の世帯人数とは別）＋国民年金
    const f2 = await run({ salary: 5000000, age: 40, employment: 'jiei', family: fam });
    const kok = calculateKokuho({ income: calcSalaryIncome(5000000), family: 1, preschool: 0, under18: 0, care: 1, salaryPensionCount: 1, fixedAssetTax: 0 }, kd).total;
    const j2 = calculateJumin(null, Object.assign({ salary: 5000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: kok + nenkinAnnual }, famJ));
    A('自営500万・家族あり: 住民税カードが国保実額＋家族控除の直算と一致', num(find(f2.heads, '住民税')[1]) === j2.total);

    // (c) 家族入力を戻すと従来どおり（r3 と同じ値）
    const f3 = await run({ salary: 6000000, age: 40, employment: 'jiei' });
    A('家族入力なしに戻すと自営600万の住民税は従来値', num(find(f3.heads, '住民税')[1]) === num(find(r3.heads, '住民税')[1]));
  }

  // ── 配偶者の収入入力（2026-10-12 X184）: 配偶者控除／配偶者特別控除を所得から自動判定し、住民税・所得税・保育料・奨学金に効く ──
  //   期待値（住民税の控除額）は地方税法 第34条第1項第10号・第10号の2 を手で当てたもの（検証メモ X184）。
  //   給与→所得（令和8年度分）: 190万以下は 給与−65万。190万超360万以下は 給与×0.7−8万（切捨て）。
  {
    const Shotoku = require('../js/core/shotoku.js');
    const { calcSalaryIncome } = require('../js/core/shared/income.js');
    const shotokuDb = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/national/shotokuzei-2026.json'), 'utf8'));
    const eng = Shotoku.createEngineFromDB(2026, shotokuDb);
    const si5 = expectShahoAnnual(5000000, 0, 40);
    const spLine = (sys) => { const m = sys.match(/配偶者の給与年収 ([\d,]+) 円（合計所得 ([\d,]+) 円）＝([^<\d]+?)(?: ([\d,]+) 円)?<\/div>/); return m ? { salary: num(m[1]), income: num(m[2]), kind: m[3].trim(), ded: m[4] ? num(m[4]) : 0 } : null; };
    // [配偶者の給与年収, 期待する合計所得, 期待する住民税の控除額, 区分の表示]
    const cases = [
      [1_230_000,   580_000, 330_000, '配偶者控除'],       // 58万以下＝配偶者控除
      [1_230_001,   580_001, 330_000, '配偶者特別控除'],   // 58万超＝特別控除 (1)
      [1_650_000, 1_000_000, 330_000, '配偶者特別控除'],   // (1) の上限
      [1_650_001, 1_000_001, 310_000, '配偶者特別控除'],   // (2) 38万−7万
      [1_700_000, 1_050_000, 310_000, '配偶者特別控除'],
      [1_700_001, 1_050_001, 260_000, '配偶者特別控除'],
      // 190万円以上は別表第五の 4,000円刻み（年調給与額 A）。給与だけでは所得が 2,800円刻みでしか動かない（2026-10-29 C022）
      [1_971_999, 1_297_600,  60_000, '配偶者特別控除'],   // (2) の範囲の最後の階級（A 1,968,000）
      [1_972_000, 1_300_400,  30_000, '配偶者特別控除'],   // (3)（A 1,972,000）
      [2_016_000, 1_331_200,       0, '配偶者控除なし'],   // 133万超＝対象外（2,012,000〜2,015,999 は 1,328,400）
    ];
    for (const [spSal, spInc, ded, kindLabel] of cases) {
      A(`配偶者給与 ${spSal.toLocaleString()}: 住民税の給与所得が ${spInc.toLocaleString()}`, calcSalaryIncome(spSal) === spInc);
      const f = await run({ salary: 5000000, age: 40, employment: 'kaishain', family: { spouseSalary: spSal } });
      const jExp = calculateJumin(null, { salary: 5000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: si5,
        spouseDeduction: ded, dependentDeduction: 0, dependents: (kindLabel === '配偶者控除' ? 1 : 0), humanDeductionDiff: (kindLabel === '配偶者控除' ? 100000 : 50000) });
      A(`配偶者給与 ${spSal.toLocaleString()}（所得 ${spInc.toLocaleString()}）: 住民税カードが控除 ${ded.toLocaleString()} 円の直算と一致`, num(find(f.heads, '住民税')[1]) === jExp.total);
      const sl = spLine(f.sys);
      A(`配偶者給与 ${spSal.toLocaleString()}: 内訳の行に「${kindLabel}」${ded ? ded.toLocaleString() + ' 円' : ''}`, !!sl && sl.income === spInc && sl.kind === kindLabel && sl.ded === ded);
      const stExp = eng.calcShotokuzei({ salary: 5000000, socialInsurance: si5, spouse: { income: eng.kyuyoShotoku(spSal), age70plus: false }, dependents: { general: 0, specific: 0, elderly: 0, elderlyCoRes: 0 } });
      A(`配偶者給与 ${spSal.toLocaleString()}: 所得税カードが配偶者（特別）控除込みの直算と一致`, num(find(f.heads, '所得税')[1]) === Math.round(stExp.annualTax));
    }
    // 配偶者控除の選択「受ける」のまま収入なし＝従来どおり所得0の控除対象配偶者
    const g0 = await run({ salary: 5000000, age: 40, employment: 'kaishain', family: { spouse: 'general' } });
    const g0Exp = calculateJumin(null, { salary: 5000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: si5, spouseDeduction: 330000, dependentDeduction: 0, dependents: 1, humanDeductionDiff: 100000 });
    A('配偶者「受ける」・収入なし: 従来どおり配偶者控除 33万', num(find(g0.heads, '住民税')[1]) === g0Exp.total);
    // 「受けない」のまま配偶者の給与だけ入れても、配偶者ありとして判定する
    const g1 = await run({ salary: 5000000, age: 40, employment: 'kaishain', family: { spouse: 'none', spouseSalary: 1650001 } });
    const g1Exp = calculateJumin(null, { salary: 5000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: si5, spouseDeduction: 310000, dependentDeduction: 0, dependents: 0, humanDeductionDiff: 50000 });
    A('配偶者「受けない」＋給与 1,650,001: 給与から特別控除 31万と判定', num(find(g1.heads, '住民税')[1]) === g1Exp.total);
    // 本人の合計所得 900万超: 2/3（1万未満切上げ）。給与 1,200万 → 所得 1,005万 は 1,000万超で対象外。給与 1,100万 → 所得 905万 → 2/3
    A('給与1,100万の合計所得は 905万（900万超950万以下）', calcSalaryIncome(11000000) === 9050000);
    const si11 = expectShahoAnnual(11000000, 0, 40);
    const g2 = await run({ salary: 11000000, age: 40, employment: 'kaishain', family: { spouseSalary: 1650001 } });
    const g2Exp = calculateJumin(null, { salary: 11000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: si11, spouseDeduction: 210000, dependentDeduction: 0, dependents: 0, humanDeductionDiff: 50000 });
    A('本人 給与1,100万＋配偶者所得 100万1円: 特別控除は 2/3 の 21万（31万×2/3＝20.67万→切上げ）', num(find(g2.heads, '住民税')[1]) === g2Exp.total);

    // 保育料: 保護者2の欄が空なら「扶養・配偶者」の年収を使う（会社員＝shaho 実額）
    const optIn2 = w.document.getElementById('hoikuOptIn');
    if (optIn2) optIn2.checked = true;
    setVal('hoikuSpouse', '');
    const hA = await run({ salary: 6000000, age: 40, employment: 'kaishain', family: { spouseSalary: 3000000 } });
    setVal('famSpouseSalary', ''); w.syncSpouseSalaries();   // 上の欄を消すと自動で入った値も消える（2026-11-28 連動）。そのあと保護者2の欄に手で入れる
    setVal('hoikuSpouse', '3000000');
    const hB = await run({ salary: 6000000, age: 40, employment: 'kaishain' });
    setVal('hoikuSpouse', '');
    if (optIn2) optIn2.checked = false;
    const hCardA = find(hA.heads, '保育料（認可・0〜2歳）'), hCardB = find(hB.heads, '保育料（認可・0〜2歳）');
    A('保育料: 家族欄の配偶者給与 300万は、保護者2の欄に 300万を入れたのと同じ月額', !!hCardA && !!hCardB && num(hCardA[1]) === num(hCardB[1]));
    A('保育料: 配偶者給与 300万を入れると配偶者なしより高いか同じ（指数が増える向き）', !!hCardA && num(hCardA[1]) >= num(hoiku1[1]));

    // 奨学金: 生計維持者2の欄が空なら「扶養・配偶者」の年収を使う
    if (sgOptIn) sgOptIn.checked = true;
    setVal('shogakuSpouse', ''); setSel('shogakuChildren', '2'); setSel('shogakuLevel', '大学'); setSel('shogakuSetti', '私立'); setSel('shogakuAttend', '自宅');
    const sA = await run({ salary: 6000000, age: 40, employment: 'kaishain', family: { spouseSalary: 3000000 } });
    if (sgOptIn) sgOptIn.checked = false;
    const sgA = find(sA.heads, sgName);
    A(`奨学金: 家族欄の配偶者給与 300万で共働き（600万＋300万・子2）と同じ区分（${sgShortOf(e4)}）`, !!sgA && sgA[1] === sgShortOf(e4));
  }

  // ── 配偶者が自営・社会保険なし（2026-10-13・X184 の残り）: 国保は世帯で計算、配偶者の控除は国民年金のみ ──
  //   期待値は国保エンジン（市原フィクスチャ）の直算。旧実装は配偶者の保険料を給与×14.4% で置き、本人の国保に配偶者所得を入れていなかった。
  {
    const { calculateKokuho } = require('./lib/kokuho-loader.cjs');
    const { calcSalaryIncome } = require('../js/core/shared/income.js');
    const kd = JSON.parse(fs.readFileSync(KOKUHO_FIXTURE, 'utf8'));
    const nenkinPath = path.join(ROOT, 'data/national/kokumin-nenkin-2026.json');
    const nenkinAnnual = fs.existsSync(nenkinPath) ? (JSON.parse(fs.readFileSync(nenkinPath, 'utf8')).monthly || 0) * 12 : 0;
    const spInc = calcSalaryIncome(2000000);
    // (A) 本人 自営500万・40歳 ＋ 配偶者 自営 給与200万・45歳: 同じ世帯の国保（所得を1人ずつ基礎控除・介護分2人・均等割2人）
    const a0 = await run({ salary: 5000000, age: 40, employment: 'jiei' });
    const a1 = await run({ salary: 5000000, age: 40, employment: 'jiei', family: { spouseSalary: 2000000, spouseWork: 'jiei', spouseAge: 45 } });
    const kA = calculateKokuho({ income: calcSalaryIncome(5000000) + spInc, members: [{ income: calcSalaryIncome(5000000), careTarget: true }, { income: spInc, careTarget: true }],
      family: 2, preschool: 0, under18: 0, care: 2, salaryPensionCount: 2, fixedAssetTax: 0 }, kd);
    const kA0 = calculateKokuho({ income: calcSalaryIncome(5000000), family: 1, preschool: 0, under18: 0, care: 1, salaryPensionCount: 1, fixedAssetTax: 0 }, kd);
    const cardA = find(a1.heads, '国民健康保険（配偶者の所得を含む世帯分）');
    A('自営＋自営配偶者: 国保カードが「配偶者の所得を含む世帯分」の見出しで、members 直算と一致', !!cardA && num(cardA[1]) === kA.total);
    A('自営＋自営配偶者: 国保は配偶者なしより高い（所得合算・均等割2人）', kA.total > kA0.total && num(cardA[1]) > num(find(a0.heads, '国民健康保険')[1]));
    // 配偶者の給与所得 132万（130万超133万以下）＝配偶者特別控除 3万（第34条第1項第10号の2 (3)）。人的控除差なし
    const jA = calculateJumin(null, { salary: 5000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: kA.total + nenkinAnnual,
      spouseDeduction: 30000, dependentDeduction: 0, dependents: 0, humanDeductionDiff: 50000 });
    A('自営＋自営配偶者（配偶者所得132万＝特別控除3万）: 本人の住民税は世帯分の国保＋本人の国民年金を控除した直算と一致', num(find(a1.heads, '住民税')[1]) === jA.total);
    const nkSp = find(a1.heads, '国民年金（配偶者1人分）');
    A('自営＋自営配偶者: 「国民年金（配偶者1人分）」カードが出て額が月額×12', nenkinAnnual > 0 ? (!!nkSp && num(nkSp[1]) === nenkinAnnual) : !nkSp);
    // 合計の差 = 国保の差 ＋ 配偶者の国民年金 ＋ 本人の住民税の差 ＋ 本人の所得税の差（控除が増えて税が減る分）
    {
      const Shotoku2 = require('../js/core/shotoku.js');
      const eng2 = Shotoku2.createEngineFromDB(2026, JSON.parse(fs.readFileSync(path.join(ROOT, 'data/national/shotokuzei-2026.json'), 'utf8')));
      const j0 = calculateJumin(null, { salary: 5000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: kA0.total + nenkinAnnual, spouseDeduction: 0, dependentDeduction: 0, dependents: 0, humanDeductionDiff: 50000 }).total;
      const st0 = Math.round(eng2.calcShotokuzei({ salary: 5000000, socialInsurance: kA0.total + nenkinAnnual, spouse: null, dependents: { general: 0, specific: 0, elderly: 0, elderlyCoRes: 0 } }).annualTax);
      const st1 = Math.round(eng2.calcShotokuzei({ salary: 5000000, socialInsurance: kA.total + nenkinAnnual, spouse: { income: eng2.kyuyoShotoku(2000000), age70plus: false }, dependents: { general: 0, specific: 0, elderly: 0, elderlyCoRes: 0 } }).annualTax);
      // 配偶者の所得税（控除は配偶者の国民年金のみ。世帯分の国保は本人側）
      const stSpA = Math.round(eng2.calcShotokuzei({ salary: 2000000, socialInsurance: nenkinAnnual, spouse: null, dependents: { general: 0, specific: 0, elderly: 0, elderlyCoRes: 0 } }).annualTax);
      const expDiff = (kA.total - kA0.total) + nenkinAnnual + (jA.total - j0) + (st1 - st0) + stSpA;
      A('自営＋自営配偶者: 合計の増分 = 国保の差 ＋ 配偶者の国民年金 ＋ 住民税の差 ＋ 所得税の差 ＋ 配偶者の所得税', (num(a1.grand) - num(a0.grand)) === expDiff);
    }
    // (B) 本人 会社員600万・40歳 ＋ 配偶者 自営 給与300万・40歳: 配偶者だけが国保加入者（軽減判定は本人所得を含む）
    const b0 = await run({ salary: 6000000, age: 40, employment: 'kaishain' });
    const b1 = await run({ salary: 6000000, age: 40, employment: 'kaishain', family: { spouseSalary: 3000000, spouseWork: 'jiei', spouseAge: 40 } });
    const spInc3 = calcSalaryIncome(3000000);
    const kB = calculateKokuho({ income: spInc3, members: [{ income: spInc3, careTarget: true }], family: 1, preschool: 0, under18: 0, care: 1, salaryPensionCount: 1, fixedAssetTax: 0,
      reductionJudgmentIncome: spInc3 + calcSalaryIncome(6000000) }, kd);
    const cardB = find(b1.heads, '国民健康保険（配偶者）');
    A('会社員＋自営配偶者: 「国民健康保険（配偶者）」カードが配偶者単独の直算と一致', !!cardB && num(cardB[1]) === kB.total);
    A('会社員＋自営配偶者: 本人の国保カードは出ない', !find(b1.heads, '国民健康保険') && !find(b1.heads, '国民健康保険（配偶者の所得を含む世帯分）'));
    A('会社員＋自営配偶者: 本人の社会保険（会社員）は変わらない', num(find(b1.heads, '社会保険（会社員）')[1]) === num(find(b0.heads, '社会保険（会社員）')[1]));
    const nkSpB = find(b1.heads, '国民年金（配偶者1人分）');
    A('会社員＋自営配偶者: 国民年金（配偶者1人分）カードが出る', nenkinAnnual > 0 ? (!!nkSpB && num(nkSpB[1]) === nenkinAnnual) : !nkSpB);
    // 配偶者所得 202万（133万超）なので配偶者控除なし＝本人の住民税・所得税は配偶者なしと同じ。合計の差は配偶者の国保＋国民年金のみ
    {
      const Shotoku4 = require('../js/core/shotoku.js');
      const eng4 = Shotoku4.createEngineFromDB(2026, JSON.parse(fs.readFileSync(path.join(ROOT, 'data/national/shotokuzei-2026.json'), 'utf8')));
      const stSpB = Math.round(eng4.calcShotokuzei({ salary: 3000000, socialInsurance: kB.total + nenkinAnnual, spouse: null, dependents: { general: 0, specific: 0, elderly: 0, elderlyCoRes: 0 } }).annualTax);
      A('会社員＋自営配偶者: 合計の増分 = 配偶者の国保 ＋ 配偶者の国民年金 ＋ 配偶者の所得税', num(b1.grand) - num(b0.grand) === kB.total + nenkinAnnual + stSpB);
    }
    // (C) 配偶者が会社員・パート（従来どおり shaho 実額・国保カードなし）
    const c1 = await run({ salary: 5000000, age: 40, employment: 'jiei', family: { spouseSalary: 2000000, spouseWork: 'kaishain', spouseAge: 45 } });
    A('自営＋会社員配偶者: 本人の国保は配偶者なしと同じ（配偶者は社保）', num(find(c1.heads, '国民健康保険')[1]) === kA0.total);
    A('自営＋会社員配偶者: 配偶者の国保・国民年金カードは出ない', !find(c1.heads, '国民健康保険（配偶者）') && !find(c1.heads, '国民年金（配偶者1人分）'));
    // (D) 保育料・奨学金に配偶者（自営）の実額が流れる: 保護者2の社保控除が 14.4% 概算より大きい/小さいに関わらず、直算の月額と一致
    const optIn3 = w.document.getElementById('hoikuOptIn'); if (optIn3) optIn3.checked = true;
    setVal('hoikuSpouse', '');
    const d1 = await run({ salary: 6000000, age: 40, employment: 'kaishain', family: { spouseSalary: 3000000, spouseWork: 'jiei', spouseAge: 40 } });
    if (optIn3) optIn3.checked = false;
    const hd = find(d1.heads, '保育料（認可・0〜2歳）');
    A('会社員＋自営配偶者: 保育料カードが出る（配偶者の社保控除＝国保＋国民年金で判定）', !!hd && num(hd[1]) > 0);
  }

  // ── 配偶者 75歳以上は後期高齢者医療／配偶者の所得税カード（2026-10-13） ──
  {
    const { calculateKokuho } = require('./lib/kokuho-loader.cjs');
    const { calculateKouki } = require('../js/core/kouki.js');
    const { calcSalaryIncome } = require('../js/core/shared/income.js');
    const Shotoku3 = require('../js/core/shotoku.js');
    const eng3 = Shotoku3.createEngineFromDB(2026, JSON.parse(fs.readFileSync(path.join(ROOT, 'data/national/shotokuzei-2026.json'), 'utf8')));
    const kd = JSON.parse(fs.readFileSync(KOKUHO_FIXTURE, 'utf8'));
    const kkd = JSON.parse(fs.readFileSync(KOUKI_FIXTURE, 'utf8'));
    const nenkinPath = path.join(ROOT, 'data/national/kokumin-nenkin-2026.json');
    const nenkinAnnual = fs.existsSync(nenkinPath) ? (JSON.parse(fs.readFileSync(nenkinPath, 'utf8')).monthly || 0) * 12 : 0;
    // (E) 本人 自営500万・50歳 ＋ 配偶者 自営 給与200万・78歳: 配偶者は後期（国保に合算しない・国民年金なし）
    const e1 = await run({ salary: 5000000, age: 50, employment: 'jiei', family: { spouseSalary: 2000000, spouseWork: 'jiei', spouseAge: 78 } });
    const spInc = calcSalaryIncome(2000000);
    // 配偶者 78歳＝国保から移って5年以内の特定同一世帯所属者、加入者は本人1人＝特定世帯（平等割 1/2・施行令 第29条の7 第2項第8号ロ・2026-10-25 B-6）
    const kSelf = calculateKokuho({ income: calcSalaryIncome(5000000), family: 1, preschool: 0, under18: 0, care: 1, salaryPensionCount: 1, fixedAssetTax: 0,
      tokuteiDouitsuCount: 1, tokuteiSetaiKubun: 'tokutei', reductionJudgmentIncome: calcSalaryIncome(5000000) + spInc }, kd).total;
    const kkSp = calculateKouki({ totalIncome: spInc }, kkd).total;
    A('自営＋配偶者78歳: 本人の国保は配偶者を含まない1人分（見出しも「国民健康保険」）', !!find(e1.heads, '国民健康保険') && num(find(e1.heads, '国民健康保険')[1]) === kSelf);
    A('自営＋配偶者78歳: 「後期高齢者医療（配偶者）」カードが後期エンジン直算と一致', !!find(e1.heads, '後期高齢者医療（配偶者）') && num(find(e1.heads, '後期高齢者医療（配偶者）')[1]) === kkSp);
    A('自営＋配偶者78歳: 国民年金（配偶者）・国保（配偶者）カードは出ない', !find(e1.heads, '国民年金（配偶者1人分）') && !find(e1.heads, '国民健康保険（配偶者）'));
    // (F) 会社員600万 ＋ 配偶者 会社員300万・40歳: 所得税（配偶者）= 配偶者の給与と shaho 実額
    const f1 = await run({ salary: 6000000, age: 40, employment: 'kaishain', family: { spouseSalary: 3000000, spouseWork: 'kaishain', spouseAge: 40 } });
    const siSp = expectShahoAnnual(3000000, 0, 40);
    const stSpK = Math.round(eng3.calcShotokuzei({ salary: 3000000, socialInsurance: siSp, spouse: null, dependents: { general: 0, specific: 0, elderly: 0, elderlyCoRes: 0 } }).annualTax);
    A('会社員＋会社員配偶者300万: 「所得税（配偶者）」カードが shaho 実額控除の直算と一致', !!find(f1.heads, '所得税（配偶者）') && num(find(f1.heads, '所得税（配偶者）')[1]) === stSpK);
    // (G) 会社員600万 ＋ 配偶者 自営300万・40歳: 所得税（配偶者）= 配偶者単独の国保＋国民年金を控除
    const g1 = await run({ salary: 6000000, age: 40, employment: 'kaishain', family: { spouseSalary: 3000000, spouseWork: 'jiei', spouseAge: 40 } });
    const spInc3 = calcSalaryIncome(3000000);
    const kB = calculateKokuho({ income: spInc3, members: [{ income: spInc3, careTarget: true }], family: 1, preschool: 0, under18: 0, care: 1, salaryPensionCount: 1, fixedAssetTax: 0, reductionJudgmentIncome: spInc3 + calcSalaryIncome(6000000) }, kd).total;
    const stSpJ = Math.round(eng3.calcShotokuzei({ salary: 3000000, socialInsurance: kB + nenkinAnnual, spouse: null, dependents: { general: 0, specific: 0, elderly: 0, elderlyCoRes: 0 } }).annualTax);
    A('会社員＋自営配偶者300万: 「所得税（配偶者）」が国保＋国民年金控除の直算と一致', !!find(g1.heads, '所得税（配偶者）') && num(find(g1.heads, '所得税（配偶者）')[1]) === stSpJ);
    A('会社員＋自営配偶者300万: 合計の増分 = 配偶者の国保 ＋ 国民年金 ＋ 配偶者の所得税', num(g1.grand) - num((await run({ salary: 6000000, age: 40, employment: 'kaishain' })).grand) === kB + nenkinAnnual + stSpJ);
    // (H) 配偶者給与 150万（所得税 0）: カードは出るが 0 円
    const h1 = await run({ salary: 6000000, age: 40, employment: 'kaishain', family: { spouseSalary: 1500000, spouseWork: 'kaishain', spouseAge: 40 } });
    A('会社員＋パート配偶者150万: 所得税（配偶者）は 0 円', !!find(h1.heads, '所得税（配偶者）') && num(find(h1.heads, '所得税（配偶者）')[1]) === 0);
    A('配偶者なしでは所得税（配偶者）カードは出ない', !find(r1.heads, '所得税（配偶者）'));
  }

  // ── 配偶者の年金収入・介護保険第1号（配偶者・65歳以上）（2026-10-13） ──
  {
    const { calculateKokuho } = require('./lib/kokuho-loader.cjs');
    const { calculateKaigo } = require('../js/core/kaigo.js');
    const { calcSalaryIncome, calcPensionIncome } = require('../js/core/shared/income.js');
    const kd = JSON.parse(fs.readFileSync(KOKUHO_FIXTURE, 'utf8'));
    const kgd = JSON.parse(fs.readFileSync(KAIGO_FIXTURE, 'utf8'));
    // (L) 本人 会社員600万・40歳 ＋ 配偶者 年金150万・70歳（給与なし＝社保なし側）: 配偶者単独の国保（年金所得）・介護1号（配偶者）・配偶者控除33万
    const l0 = await run({ salary: 6000000, age: 40, employment: 'kaishain' });
    const l1 = await run({ salary: 6000000, age: 40, employment: 'kaishain', family: { spousePension: 1500000, spouseAge: 70 } });
    const spIncL = calcPensionIncome(1500000, 70);
    const kL = calculateKokuho({ income: spIncL, members: [{ income: spIncL, careTarget: false }], family: 1, preschool: 0, under18: 0, care: 0, salaryPensionCount: 1, fixedAssetTax: 0, reductionJudgmentIncome: spIncL + calcSalaryIncome(6000000) }, kd);
    A('会社員＋年金配偶者70歳: 配偶者の年金所得は 40万（150万−110万）', spIncL === 400000);
    A('会社員＋年金配偶者70歳: 「国民健康保険（配偶者）」が年金所得ベースの直算と一致（介護分なし）', !!find(l1.heads, '国民健康保険（配偶者）') && num(find(l1.heads, '国民健康保険（配偶者）')[1]) === kL.total && kL.careTotal === 0);
    const rjSpL = calculateJumin(null, { salary: 0, pension: 1500000, age: 70, socialInsurance: kL.total });
    const kgL = calculateKaigo(kgd, { pensionIncome: 1500000, totalIncome: spIncL, sumIncome: 1500000, isSelfTaxable: !!rjSpL.isTaxable, isHouseholdAllNonTaxable: false });
    A('会社員＋年金配偶者70歳: 「介護保険（第1号・配偶者）」が介護エンジン直算と一致（本人課税のため世帯非課税ではない）', !!find(l1.heads, '介護保険（第1号・配偶者）') && num(find(l1.heads, '介護保険（第1号・配偶者）')[1]) === kgL.annual && kgL.annual > 0);
    A('会社員＋年金配偶者70歳: 国民年金（配偶者）カードは出ない（60歳以上）', !find(l1.heads, '国民年金（配偶者1人分）'));
    A('会社員＋年金配偶者70歳: 所得税（配偶者）のカードは出ない（年金がある配偶者は計算しない・注記に明記）', !find(l1.heads, '所得税（配偶者）') && !/所得税（配偶者）/.test(l1.sys));
    const si6 = expectShahoAnnual(6000000, 0, 40);
    const jL = calculateJumin(null, { salary: 6000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: si6, spouseDeduction: 330000, dependentDeduction: 0, dependents: 1, humanDeductionDiff: 100000 });
    A('会社員＋年金配偶者70歳（所得40万≦58万）: 本人の住民税は配偶者控除33万の直算と一致', num(find(l1.heads, '住民税')[1]) === jL.total);
    A('会社員＋年金配偶者70歳: 合計の増分 = 配偶者の国保 ＋ 介護1号（配偶者） ＋ 本人の住民税・所得税の減少分', (num(l1.grand) - num(l0.grand)) === kL.total + kgL.annual + (num(find(l1.heads, '住民税')[1]) - num(find(l0.heads, '住民税')[1])) + (num(find(l1.heads, '所得税')[1]) - num(find(l0.heads, '所得税')[1])));
    // (K) 本人 年金250万・67歳・自営 ＋ 配偶者 年金180万・66歳: 同じ世帯の国保（年金所得2人・介護分なし）＋介護1号が2人分
    const k1 = await run({ salary: 0, pension: 2500000, age: 67, employment: 'jiei', family: { spousePension: 1800000, spouseAge: 66 } });
    const selfInc = calcPensionIncome(2500000, 67), spIncK = calcPensionIncome(1800000, 66);
    const kK = calculateKokuho({ income: selfInc + spIncK, members: [{ income: selfInc, careTarget: false }, { income: spIncK, careTarget: false }], family: 2, preschool: 0, under18: 0, care: 0, salaryPensionCount: 2, fixedAssetTax: 0 }, kd);
    A('年金夫婦（67歳・66歳）: 国保カードが「配偶者の所得を含む世帯分」で members 直算と一致', !!find(k1.heads, '国民健康保険（配偶者の所得を含む世帯分）') && num(find(k1.heads, '国民健康保険（配偶者の所得を含む世帯分）')[1]) === kK.total);
    A('年金夫婦: 介護保険（第1号）が本人と配偶者の2枚出る', !!find(k1.heads, '介護保険（第1号）') && !!find(k1.heads, '介護保険（第1号・配偶者）'));
    // 配偶者（所得70万＝58万超）は特別控除33万（人的控除差なし）。配偶者の介護1号は配偶者自身の課税状況（社保控除0＝世帯分は本人側）で段階判定
    const rjSpK = calculateJumin(null, { salary: 0, pension: 1800000, age: 66, socialInsurance: 0 });
    const kgSelfPre = calculateJumin(null, { salary: 0, pension: 2500000, age: 67, socialInsurance: kK.total, spouseDeduction: 330000, dependentDeduction: 0, dependents: 0, humanDeductionDiff: 50000 });
    const kgSelf = calculateKaigo(kgd, { pensionIncome: 2500000, totalIncome: selfInc, sumIncome: 2500000, isSelfTaxable: !!kgSelfPre.isTaxable, isHouseholdAllNonTaxable: !kgSelfPre.isTaxable });
    const rjSelfK = calculateJumin(null, { salary: 0, pension: 2500000, age: 67, socialInsurance: kK.total + kgSelf.annual, spouseDeduction: 330000, dependentDeduction: 0, dependents: 0, humanDeductionDiff: 50000 });
    const kgK = calculateKaigo(kgd, { pensionIncome: 1800000, totalIncome: spIncK, sumIncome: 1800000, isSelfTaxable: !!rjSpK.isTaxable, isHouseholdAllNonTaxable: (!rjSpK.isTaxable && !rjSelfK.isTaxable) });
    A('年金夫婦: 介護保険（第1号・配偶者）が直算と一致', num(find(k1.heads, '介護保険（第1号・配偶者）')[1]) === kgK.annual);
    A('年金夫婦: 本人の住民税は 世帯分の国保＋本人の介護1号 を控除・配偶者特別控除33万 の直算と一致', num(find(k1.heads, '住民税')[1]) === rjSelfK.total);
    A('年金夫婦: 内訳の行に配偶者の年金収入と合計所得が出る', /配偶者の年金収入 1,800,000 円（合計所得 700,000 円）＝配偶者特別控除 330,000 円/.test(k1.sys));
  }

  // ── 副業などの所得（2026-10-15・構想 第2フェーズ）: 給与所得に加えて住民税・所得税・ふるさと納税の上限・保育料指数に効く。会社員の社保は不変 ──
  {
    const { calcSalaryIncome } = require('../js/core/shared/income.js');
    const Shotoku = require('../js/core/shotoku.js');
    const F = require('../js/core/furusato.js');
    const P26 = Shotoku.loadParams(2026, JSON.parse(fs.readFileSync(path.join(ROOT, 'data/national/shotokuzei-2026.json'), 'utf8')));
    const fzData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/national/furusato-2027.json'), 'utf8'));
    const s0 = await run({ salary: 5000000, age: 40, employment: 'kaishain' });
    const s1 = await run({ salary: 5000000, age: 40, employment: 'kaishain', sideIncome: 500000 });
    const siS = expectShahoAnnual(5000000, 0, 40);
    const jS0 = calculateJumin(null, { salary: 5000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: siS });
    const jS1 = calculateJumin(null, { salary: 5000000, pension: 0, otherIncome: 500000, age: 40, socialInsurance: siS });
    A('会社員＋副業50万: 社会保険（会社員）は副業なしと同額', num(find(s1.heads, '社会保険（会社員）')[1]) === num(find(s0.heads, '社会保険（会社員）')[1]));
    A(`会社員＋副業50万: 住民税 ${num(find(s1.heads, '住民税')[1])} が otherIncome=50万 の直算 ${jS1.total} と一致し、副業なし ${jS0.total} より増える`, num(find(s1.heads, '住民税')[1]) === jS1.total && jS1.total > jS0.total && num(find(s0.heads, '住民税')[1]) === jS0.total);
    const stS1 = Shotoku.calcShotokuzei({ salary: 5000000, otherIncome: 500000, socialInsurance: siS, spouse: null, dependents: { general: 0, specific: 0, elderly: 0, elderlyCoRes: 0 } }, P26);
    const stS0 = Shotoku.calcShotokuzei({ salary: 5000000, otherIncome: 0, socialInsurance: siS, spouse: null, dependents: { general: 0, specific: 0, elderly: 0, elderlyCoRes: 0 } }, P26);
    A(`会社員＋副業50万: 所得税 ${num(find(s1.heads, '所得税')[1])} が otherIncome 込みの直算 ${stS1.annualTax} と一致（課税所得は副業なしより 50万 増）`, num(find(s1.heads, '所得税')[1]) === stS1.annualTax && stS1.kazeiShotoku - stS0.kazeiShotoku === 500000);
    const j27S1 = calculateJumin(null, { salary: 5000000, pension: 0, otherIncome: 500000, age: 40, socialInsurance: siS, fiscalYear: 2027, taxCredits: 0 });
    const fzS1 = F.calcFurusatoLimit({ incomeLevy: j27S1.incomeLevy, taxableIncome: j27S1.taxableIncome, humanDeductionDiff: j27S1.humanDeductionDiff, shotokuBasicDeduction: F.furusatoShotokuBasicDeduction(j27S1.totalIncome, P26.kisoKojo) }, fzData);
    const fzShown = (r) => { const m = r.sys.match(/ふるさと納税の上限（目安）<span[^>]*>約 ([\d,]+) 円/); return m ? num(m[1]) : null; };
    A(`会社員＋副業50万: ふるさと納税の上限 ${fzShown(s1)} が直算 ${Math.floor(fzS1.limit / 1000) * 1000} と一致し、副業なし ${fzShown(s0)} より大きい`, fzShown(s1) === Math.floor(fzS1.limit / 1000) * 1000 && fzShown(s1) > fzShown(s0));
    A('会社員＋副業50万: 内訳の行に副業の所得が出る', /副業などの所得 500,000 円 を給与所得に加えて計算/.test(s1.sys));
    // 自営＋副業（事業所得が2本ある形）: 国保の所得にも入る
    const { calculateKokuho } = require('./lib/kokuho-loader.cjs');
    const kd2 = JSON.parse(fs.readFileSync(KOKUHO_FIXTURE, 'utf8'));
    const s2 = await run({ salary: 5000000, age: 45, employment: 'jiei', sideIncome: 500000 });
    const kS2 = calculateKokuho({ income: calcSalaryIncome(5000000) + 500000, family: 1, preschool: 0, under18: 0, care: 1, salaryPensionCount: 1, fixedAssetTax: 0 }, kd2);
    A(`自営45歳＋副業50万: 国保 ${num(find(s2.heads, '国民健康保険')[1])} が所得に副業を加えた直算 ${kS2.total} と一致`, num(find(s2.heads, '国民健康保険')[1]) === kS2.total);
    // 副業のみ（給与0・年金0）でも計算できる
    const s3 = await run({ salary: 0, age: 40, employment: 'jiei', sideIncome: 3000000 });
    A('副業（事業）のみ 300万・自営: 住民税・国保・所得税カードが出る', !!find(s3.heads, '住民税') && !!find(s3.heads, '国民健康保険') && !!find(s3.heads, '所得税'));
    // 保育料（opt-in）: 本人の副業所得が指数に入る
    const optIn2 = w.document.getElementById('hoikuOptIn');
    if (optIn2) optIn2.checked = true;
    const hS0 = await run({ salary: 6000000, age: 40, employment: 'kaishain' });
    const hS1 = await run({ salary: 6000000, age: 40, employment: 'kaishain', sideIncome: 1000000 });
    if (optIn2) optIn2.checked = false;
    const M2 = JSON.parse(fs.readFileSync(HOIKU_FIXTURE, 'utf8'));
    const fH = calculateJumin(null, { salary: 6000000, pension: 0, otherIncome: 1000000, age: 40, socialInsurance: expectShahoAnnual(6000000, 0, 40) });
    const expH1 = calcHoiku({ age: 'age1_2', hitorioya: false, month: (M2.fiscalSwitch || 9), father: { shotokuwari: fH.hoikuShotokuwari }, mother: { shotokuwari: 0 }, isSeireiNotice: false, hikazei: false, childOrder: 1 }, M2).monthly || 0;
    const hc0 = find(hS0.heads, '保育料（認可・月額換算）') || hS0.heads.find(h => h[0].startsWith('保育料')), hc1 = find(hS1.heads, '保育料（認可・月額換算）') || hS1.heads.find(h => h[0].startsWith('保育料'));
    A(`保育料: 副業100万を本人の所得割に入れた直算（月額 ${expH1.toLocaleString()}円）と一致し、副業なし以上`, !!hc1 && num(hc1[1]) === expH1 * 12 && !!hc0 && num(hc1[1]) >= num(hc0[1]));
  }

  A('JSランタイムエラーなし', errs.length === 0);
  if (errs.length) console.log('  JSエラー:', errs);
  {
    const jy0 = find(y0.heads, '住民税'), jy1 = find(y1.heads, '住民税'), jy2 = find(y2.heads, '住民税');
    A(`16歳未満の子なし・給与130万: 住民税が掛かる（${jy0 && jy0[1]}）`, !!jy0 && num(jy0[1]) > 0);
    A(`16歳未満の子1人・給与130万: 住民税 0 円（非課税）（${jy1 && jy1[1]}）`, !!jy1 && num(jy1[1]) === 0);
    A(`保育料も試算・給与130万: 保育所の子を数えて住民税 0 円（${jy2 && jy2[1]}）`, !!jy2 && num(jy2[1]) === 0);
  }
  {
    // 国民健康保険法施行令 附則第5条: 65歳以上の公的年金所得から15万円を差し引いて軽減判定（所得割には差し引かない）
    const { calculateKokuho } = require('./lib/kokuho-loader.cjs');
    const { calculateKouki } = require('../js/core/kouki.js');
    const kd = JSON.parse(fs.readFileSync(KOKUHO_FIXTURE, 'utf8')), kkd = JSON.parse(fs.readFileSync(KOUKI_FIXTURE, 'utf8'));
    const kBase = { income: 850000, family: 1, preschool: 0, under18: 0, care: 0, salaryPensionCount: 1, fixedAssetTax: 0 };
    const kWith = calculateKokuho({ ...kBase, reductionJudgmentIncome: 700000 }, kd), kWithout = calculateKokuho(kBase, kd);
    const kc = find(p15k.heads, '国民健康保険');
    A(`66歳・年金195万: 国保 ${kc && kc[1]} が判定所得70万（85万−15万）の直算 ${kWith.total}（${kWith.reductionLabel}）と一致`, !!kc && num(kc[1]) === kWith.total);
    A(`66歳・年金195万: 15万を引かない場合（${kWithout.total}・${kWithout.reductionLabel}）より安い`, kWith.total < kWithout.total);
    const kkWith = calculateKouki({ totalIncome: 550000, reductionJudgmentIncome: 400000 }, kkd), kkWithout = calculateKouki({ totalIncome: 550000 }, kkd);
    const kkc = p15kk.heads.find(h => h[0].includes('後期'));
    A(`77歳・年金165万: 後期 ${kkc && kkc[1]} が判定所得40万（55万−15万）の直算 ${kkWith.total} と一致`, !!kkc && num(kkc[1]) === kkWith.total);
    A(`77歳・年金165万: 15万を引かない場合（${kkWithout.total}）より安い`, kkWith.total < kkWithout.total);
  }
  {
    // 厚生年金保険法 第9条: 70歳以上は厚年なし。健康保険法 第3条第1項第7号・高齢者医療確保法 第50条: 75歳以上は健保なし＝後期高齢者医療
    const { calculateKouki } = require('../js/core/kouki.js');
    const { calcSalaryIncome } = require('../js/core/shared/income.js');
    const kkd = JSON.parse(fs.readFileSync(KOUKI_FIXTURE, 'utf8'));
    const shCard = (r) => r.sys.split("ci-grp'").find(x => x.includes('社会保険（会社員）')) || '';
    const rowNum = (cardHtml, label) => { const m = cardHtml.match(new RegExp(label + '[^<]*</div><div[^>]*>([\\d,]+) 円')); return m ? num(m[1]) : null; };
    const c72 = shCard(s72), c76 = shCard(s76);
    A('72歳・会社員: 厚生年金は「70歳以上は対象外」で 0 円', /厚生年金（70歳以上は対象外）/.test(c72) && rowNum(c72, '厚生年金') === 0);
    A('72歳・会社員: 健康保険はかかる（> 0）', rowNum(c72, '健康保険') > 0);
    A('76歳・会社員: 健康保険は「後期高齢者医療のため対象外」で 0 円', /75歳以上は後期高齢者医療のため対象外/.test(c76) && rowNum(c76, '健康保険') === 0);
    const kk76 = find(s76.heads, '後期高齢者医療');
    const inc = calcSalaryIncome(3000000);
    const exp76 = calculateKouki({ totalIncome: inc, reductionJudgmentIncome: inc }, kkd).total;
    A(`76歳・会社員: 後期高齢者医療のカードが出て、直算 ${exp76} と一致（${kk76 && kk76[1]}）`, !!kk76 && num(kk76[1]) === exp76);
  }
  {
    // 租税特別措置法 第41条の3の11 第2項（住民税は地方税法 第313条第2項で同じ計算）
    const { calculateKokuho } = require('./lib/kokuho-loader.cjs');
    const kd = JSON.parse(fs.readFileSync(KOKUHO_FIXTURE, 'utf8'));
    const kBase = { family: 1, preschool: 0, under18: 0, care: 0, salaryPensionCount: 1, fixedAssetTax: 0 };
    const kAdj = calculateKokuho({ ...kBase, income: 2120000, reductionJudgmentIncome: 1970000 }, kd);
    const kNo  = calculateKokuho({ ...kBase, income: 2220000, reductionJudgmentIncome: 2070000 }, kd);
    const kc = find(adj.heads, '国民健康保険');
    A(`66歳・給与200万＋年金200万: 国保 ${kc && kc[1]} が合計所得212万（10万引く）の直算 ${kAdj.total} と一致`, !!kc && num(kc[1]) === kAdj.total);
    A(`66歳・給与200万＋年金200万: 引かない場合（${kNo.total}）より安い`, kAdj.total < kNo.total);
    A('配偶者 70歳・給与110万＋年金133万: 合計所得 580,000 円で配偶者控除', /合計所得 580,000 円）＝配偶者控除 /.test(adjSp.sys));
  }
  // ── 所得税カードに本人の年金を入れる（2026-10-25）。旧実装は calcShotokuzei に年金を渡さず、
  //   給与200万＋年金200万でも給与だけで課税し、年金のみの人にはカードが出なかった。
  //   年金所得＝公的年金等控除後（所得税法35条4項・65歳以上は租特法41条の15の3）、給与もあれば所得金額調整控除（租特法41条の3の11第2項）を
  //   所得税の給与所得（別表第五方式）と年金所得で計算して引く。社会保険料控除はページの表示値（住民税と共通）を使う。
  {
    const Shotoku = require('../js/core/shotoku.js');
    const { calcPensionIncome, calcIncomeAdjustmentDeduction } = require('../js/core/shared/income.js');
    const eng = Shotoku.createEngineFromDB(2026, JSON.parse(fs.readFileSync(path.join(ROOT, 'data/national/shotokuzei-2026.json'), 'utf8')));
    const siOf = (sys) => { const m = sys.match(/社会保険料控除（住民税・所得税に共通）: ([\d,]+) 円/); return m ? num(m[1]) : 0; };
    const expTax = (salary, pension, age, sys) => {
      const pInc = calcPensionIncome(pension, age);
      const net = pInc - (salary > 0 ? calcIncomeAdjustmentDeduction(eng.kyuyoShotoku(salary), pInc) : 0);
      return eng.calcShotokuzei({ salary, otherIncome: net, socialInsurance: siOf(sys), spouse: null }).annualTax;
    };
    // (a) 自営66歳・給与200万（所得税の給与所得 1,320,000）＋年金200万（年金所得 900,000）→ 調整控除 10万・合計所得 2,120,000
    const tA = find(adj.heads, '所得税'), eA = expTax(2000000, 2000000, 66, adj.sys);
    const eAnoPen = eng.calcShotokuzei({ salary: 2000000, otherIncome: 0, socialInsurance: siOf(adj.sys), spouse: null }).annualTax;
    A(`66歳・給与200万＋年金200万: 所得税 ${tA && tA[1]} が年金所得を含めた直算 ${eA} と一致`, !!tA && num(tA[1]) === eA);
    A(`66歳・給与200万＋年金200万: 年金を入れない場合（${eAnoPen}）より高い`, eA > eAnoPen);
    // (b) 年金のみ・自営67歳・250万（年金所得 1,400,000）: カードが出て直算と一致
    const tB = find(r7.heads, '所得税'), eB = expTax(0, 2500000, 67, r7.sys);
    A(`年金のみ自営67歳・250万: 所得税カードが出て直算 ${eB} と一致`, !!tB && num(tB[1]) === eB && eB > 0);
    // (c) 年金のみ・会社員を選んだ67歳・250万（旧テストは「カードなし」を期待していた）
    const tC = find(r4.heads, '所得税'), eC = expTax(0, 2500000, 67, r4.sys);
    A(`年金のみ（会社員選択）67歳・250万: 所得税カードが出て直算 ${eC} と一致`, !!tC && num(tC[1]) === eC);
    // (d) 65歳未満の年金（公的年金等控除の最低60万）: 自営62歳・年金300万（年金所得 1,975,000＝控除 102.5万。67歳なら 110万で 1,900,000）
    const r62 = await run({ salary: 0, pension: 3000000, age: 62, employment: 'jiei' });
    const tD = find(r62.heads, '所得税'), eD = expTax(0, 3000000, 62, r62.sys);
    A(`年金のみ自営62歳・300万: 所得税カードが直算 ${eD} と一致（65歳未満の控除）`, !!tD && num(tD[1]) === eD && eD > 0);
    A('年金300万の年金所得: 62歳 1,975,000 / 67歳 1,900,000 円（控除 102.5万 / 110万）', calcPensionIncome(3000000, 62) === 1975000 && calcPensionIncome(3000000, 67) === 1900000);
  }
  {
    // 国民健康保険法施行令 第29条の7 第6項第1号: 軽減判定の所得に特定同一世帯所属者の所得を入れ、5割・2割の人数にも数える
    const { calculateKokuho } = require('./lib/kokuho-loader.cjs');
    const kd = JSON.parse(fs.readFileSync(KOKUHO_FIXTURE, 'utf8'));
    const kb = { income: 600000, family: 1, preschool: 0, under18: 0, care: 0, salaryPensionCount: 1, fixedAssetTax: 0 };
    //   判定所得 = 本人 60万 − 15万 ＋ 配偶者 90万 − 15万 = 120万（人数 2: 5割 105万を超え、2割 157万以下）
    //   加入者は本人1人・配偶者76歳（移って5年以内）なので特定世帯＝平等割 1/2（施行令 第29条の7 第2項第8号ロ・2026-10-25 B-6）
    const kNew = calculateKokuho({ ...kb, tokuteiDouitsuCount: 1, reductionJudgmentIncome: 1200000, tokuteiSetaiKubun: 'tokutei' }, kd);
    const kOld = calculateKokuho({ ...kb, reductionJudgmentIncome: 450000 }, kd);
    const kNoTokuteiSetai = calculateKokuho({ ...kb, tokuteiDouitsuCount: 1, reductionJudgmentIncome: 1200000 }, kd);
    A(`同上: 特定世帯の平等割 1/2 で ${kNoTokuteiSetai.total} → ${kNew.total} に下がる`, kNew.total < kNoTokuteiSetai.total);
    const kc = find(tkd.heads, '国民健康保険');
    A(`本人70歳（国保）・配偶者76歳（後期）: 国保 ${kc && kc[1]} が特定同一世帯所属者を入れた直算 ${kNew.total}（${kNew.reductionLabel}）と一致。入れないと ${kOld.total}（${kOld.reductionLabel}）`,
      !!kc && num(kc[1]) === kNew.total && kNew.reductionLabel === '2割軽減' && kOld.reductionLabel === '5割軽減');
  }
  {
    // 国民健康保険法施行令 第29条の7 第6項第1号: 給与所得者等の数は世帯主（擬制世帯主を含む）と加入者のうちで数える
    const { calculateKokuho } = require('./lib/kokuho-loader.cjs');
    const kd = JSON.parse(fs.readFileSync(KOKUHO_FIXTURE, 'utf8'));
    const kb = { income: 430000, members: [{ income: 430000, careTarget: false }], family: 1, preschool: 0, under18: 0, care: 0, fixedAssetTax: 0, reductionJudgmentIncome: 480000 };
    const kNew = calculateKokuho({ ...kb, salaryPensionCount: 2, giseiSetainushi: true }, kd);
    const kOld = calculateKokuho({ ...kb, salaryPensionCount: 1 }, kd);
    const kc = find(gis.heads, '国民健康保険（配偶者）');
    A(`擬制世帯主（会社員・給与70万）＋配偶者（自営・給与108万）: 国保 ${kc && kc[1]} が給与所得者等2人の直算 ${kNew.total}（${kNew.reductionLabel}）と一致。1人だと ${kOld.total}（${kOld.reductionLabel}）`,
      !!kc && num(kc[1]) === kNew.total && kNew.reductionLabel === '7割軽減' && kOld.reductionLabel === '5割軽減');
  }
  {
    // 国民健康保険法施行令 第29条の7 第6項第1号: 給与収入55万円以下の本人は給与所得者等に数えない（旧実装は 2 固定）
    const { calculateKokuho } = require('./lib/kokuho-loader.cjs');
    const kd = JSON.parse(fs.readFileSync(KOKUHO_FIXTURE, 'utf8'));
    const kb = { income: 450000, members: [{ income: 0, careTarget: false }, { income: 450000, careTarget: false }], family: 2, preschool: 0, under18: 0, care: 0, fixedAssetTax: 0, reductionJudgmentIncome: 450000 };
    const kNew = calculateKokuho({ ...kb, salaryPensionCount: 1 }, kd), kOld = calculateKokuho({ ...kb, salaryPensionCount: 2 }, kd);
    const kc = find(ern.heads, '国民健康保険（配偶者の所得を含む世帯分）');
    A(`自営夫婦・本人給与50万＋配偶者給与110万: 国保 ${kc && kc[1]} が給与所得者等1人の直算 ${kNew.total}（${kNew.reductionLabel}）と一致。2人だと ${kOld.total}（${kOld.reductionLabel}）`,
      !!kc && num(kc[1]) === kNew.total && kNew.reductionLabel === '5割軽減' && kOld.reductionLabel === '7割軽減');
  }

  // ── 2026-10-30 全方向試算 C058・C066・C068・C069・C083 ──
  {
    // C058: 本人がひとり親・寡婦・障害者、または未成年者（18歳未満）で合計所得135万円以下なら住民税は非課税（地方税法 第295条第1項第2号）
    //   会社員・給与185万（合計所得120万）。区分なしは課税
    const z0 = await run({ salary: 1850000, age: 40, employment: 'kaishain' });
    A(`給与185万・区分なし: 住民税が掛かる（${find(z0.heads, '住民税')[1]}）`, num(find(z0.heads, '住民税')[1]) > 0);
    for (const [fam, label] of [[{ selfStatus: 'mother' }, 'ひとり親（母）'], [{ selfStatus: 'widow' }, '寡婦'], [{ selfDisability: 'general' }, '障害者']]) {
      const z = await run({ salary: 1850000, age: 40, employment: 'kaishain', family: fam });
      A(`給与185万・${label}: 住民税 0 円 → 実際 ${find(z.heads, '住民税')[1]}`, num(find(z.heads, '住民税')[1]) === 0);
    }
    const zm = await run({ salary: 1850000, age: 17, employment: 'kaishain' });
    A(`給与185万・17歳（未成年者）: 住民税 0 円 → 実際 ${find(zm.heads, '住民税')[1]}`, num(find(zm.heads, '住民税')[1]) === 0);
    // ひとり親控除 30万は合計所得500万円以下が要件。給与500万（所得356万）なら控除が入り住民税が下がる
    const sp0 = await run({ salary: 5000000, age: 40, employment: 'kaishain' });
    const sp1 = await run({ salary: 5000000, age: 40, employment: 'kaishain', family: { selfStatus: 'father' } });
    const spExp = calculateJumin(null, { salary: 5000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: expectShahoAnnual(5000000, 0, 40), kyuchi: 1,
      spouseDeduction: 0, dependentDeduction: 0, dependents: 0, humanDeductionDiff: 60000, singleParentDeduction: 300000, disabilityDeduction: 0, selfDisabled: false, minor: false, under23Dependent: false });
    A(`給与500万・ひとり親（父）: 控除30万・人的控除差6万の直算 ${spExp.total} → 実際 ${find(sp1.heads, '住民税')[1]}（区分なし ${find(sp0.heads, '住民税')[1]}）`,
      num(find(sp1.heads, '住民税')[1]) === spExp.total && spExp.total < num(find(sp0.heads, '住民税')[1]));
  }
  {
    // C083: 給与1,100万・16歳未満の子1人 → 所得金額調整控除15万（租税特別措置法 第41条の3の11第1項）
    const u = await run({ salary: 11000000, age: 40, employment: 'kaishain', family: { young: 1 } });
    const uExp = calculateJumin(null, { salary: 11000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: expectShahoAnnual(11000000, 0, 40), kyuchi: 1,
      spouseDeduction: 0, dependentDeduction: 0, dependents: 1, humanDeductionDiff: 50000, singleParentDeduction: 0, disabilityDeduction: 0, selfDisabled: false, minor: false, under23Dependent: true });
    const uNo = calculateJumin(null, { salary: 11000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: expectShahoAnnual(11000000, 0, 40), kyuchi: 1, dependents: 1, humanDeductionDiff: 50000 });
    A(`給与1,100万・16歳未満の子1人: 住民税が調整控除込みの直算 ${uExp.total}（無しなら ${uNo.total}）→ 実際 ${find(u.heads, '住民税')[1]}`,
      num(find(u.heads, '住民税')[1]) === uExp.total && uExp.total < uNo.total);
  }
  {
    // C066: 本人 67歳・年金150万（自営・非課税）の介護保険（第1号）は、配偶者が住民税課税なら「世帯に課税者がいる」段階になる
    const k0 = await run({ salary: 0, pension: 1500000, age: 67, employment: 'jiei', family: { spouse: 'general' } });
    const k1 = await run({ salary: 0, pension: 1500000, age: 67, employment: 'jiei', family: { spouseSalary: 4000000, spouseAge: 60 } });
    const a0 = find(k0.heads, '介護保険（第1号）'), a1 = find(k1.heads, '介護保険（第1号）');
    A(`本人67歳・年金150万: 配偶者が収入なし ${a0 && a0[1]} ＜ 配偶者が給与400万（課税）${a1 && a1[1]}`, !!a0 && !!a1 && num(a1[1]) > num(a0[1]));
  }
  {
    // C068・C069: 奨学金に住民税カードと同じ配偶者控除・扶養控除・人数・人的控除差を渡す。
    //   本人 会社員400万・配偶者 給与100万（所得35万＝配偶者控除33万）・進学する子を「扶養（19〜22歳）」に1人
    if (sgOptIn) sgOptIn.checked = true;
    setVal('shogakuSpouse', ''); setSel('shogakuLevel', '大学'); setSel('shogakuSetti', '私立'); setSel('shogakuAttend', '自宅'); setSel('shogakuChildren', '1');
    const g = await run({ salary: 4000000, age: 40, employment: 'kaishain', family: { spouseSalary: 1000000, specific: 1 } });
    if (sgOptIn) sgOptIn.checked = false;
    const bridge = SG.bridge(), spec = SG.spec();
    const sup = [{ salary: 4000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: expectShahoAnnual(4000000, 0, 40),
      spouseDeduction: 330000, dependentDeduction: 450000, dependents: 2, humanDeductionDiff: 50000 + 50000 + 180000 },
      { salary: 1000000, pension: 0, age: 40, socialInsurance: expectShahoAnnual(1000000, 0, 40), dependents: 1 }];
    const ge = bridge.calcFromIncome(spec, null, { supportersIncome: sup, student: { level: '大学', schoolType: '私立', attendance: '自宅' }, childrenCount: 1 });
    const gOld = bridge.calcFromIncome(spec, null, { supportersIncome: [Object.assign({}, sup[0], { spouseDeduction: undefined, dependentDeduction: undefined, humanDeductionDiff: undefined, hasSpouseDeduction: false, dependents: 1 }), sup[1]],
      student: { level: '大学', schoolType: '私立', attendance: '自宅' }, childrenCount: 1 });
    const gc = find(g.heads, sgName);
    A(`奨学金（本人400万・配偶者100万・19〜22歳の子1人）: 家族の控除込みの直算 ${sgShortOf(ge)}（旧の渡し方なら ${sgShortOf(gOld)}）→ 実際 ${gc && gc[1]}`,
      !!gc && gc[1] === sgShortOf(ge) && grantOf(g.sys) === (ge.grantMonthly > 0 ? ge.grantMonthly : null));
    // 「扶養（19〜22歳）」が空欄なら進学する子1人を特定扶養として足す（配偶者控除だけ入れた世帯）
    if (sgOptIn) sgOptIn.checked = true;
    const h = await run({ salary: 2000000, age: 40, employment: 'kaishain', family: { spouse: 'general' } });
    if (sgOptIn) sgOptIn.checked = false;
    const he = bridge.calcFromIncome(spec, null, { supportersIncome: [{ salary: 2000000, pension: 0, otherIncome: 0, age: 40, socialInsurance: expectShahoAnnual(2000000, 0, 40),
      spouseDeduction: 330000, dependentDeduction: 450000, dependents: 2, humanDeductionDiff: 50000 + 50000 + 180000 }],
      student: { level: '大学', schoolType: '私立', attendance: '自宅' }, childrenCount: 1 });
    const hc = find(h.heads, sgName);
    A(`奨学金（本人200万・配偶者控除・19〜22歳の欄は空）: 進学する子を特定扶養に足した直算 ${sgShortOf(he)} → 実際 ${hc && hc[1]}`, !!hc && hc[1] === sgShortOf(he));
  }

  {
    // 本人の区分（寡婦）・本人の障害を奨学金にも渡す（2026-11-22）。
    //   旧実装はひとり親（母・父）だけを渡し、寡婦・障害者を選んでも奨学金カードが変わらず、支援区分が不利に出ていた。
    //   期待値はブリッジの直算（渡した場合）。旧の渡し方（渡さない場合）と区分が違う入力を選び、画面が「渡した場合」と一致することを見る
    const bridge = SG.bridge(), spec = SG.spec();
    const st = { level: '大学', schoolType: '私立', attendance: '自宅' };
    const direct = (sup) => bridge.calcFromIncome(spec, null, { supportersIncome: [sup], student: st, childrenCount: 1 });
    const page = async (opts) => {
      if (sgOptIn) sgOptIn.checked = true;
      setVal('shogakuSpouse', ''); setSel('shogakuLevel', '大学'); setSel('shogakuSetti', '私立'); setSel('shogakuAttend', '自宅'); setSel('shogakuChildren', '1');
      const r = await run(opts);
      if (sgOptIn) sgOptIn.checked = false;
      return r;
    };
    const base = (salary) => ({ salary, pension: 0, otherIncome: 0, age: 40, socialInsurance: expectShahoAnnual(salary, 0, 40) });
    // (1) 寡婦・会社員 200万・家族欄は空（配偶者はいない）
    const w1 = await page({ salary: 2000000, age: 40, employment: 'kaishain', family: { selfStatus: 'widow' } });
    const w1Old = direct(Object.assign(base(2000000), { hasSpouseDeduction: false, dependents: 1 }));
    const w1New = direct(Object.assign(base(2000000), { hasSpouseDeduction: false, dependents: 1, singleParent: 'widow', minor: false, under23Dependent: false }));
    const w1c = find(w1.heads, sgName);
    A(`奨学金（寡婦・200万）: 寡婦を渡した直算 ${sgShortOf(w1New)}（渡さないと ${sgShortOf(w1Old)}）→ 実際 ${w1c && w1c[1]}`,
      !!w1c && w1c[1] === sgShortOf(w1New) && sgShortOf(w1New) !== sgShortOf(w1Old) && grantOf(w1.sys) === (w1New.grantMonthly > 0 ? w1New.grantMonthly : null));
    // (2) 障害者・会社員 260万・家族欄は空（配偶者控除ありの近似）
    const d1 = await page({ salary: 2600000, age: 40, employment: 'kaishain', family: { selfDisability: 'general' } });
    const d1Old = direct(Object.assign(base(2600000), { hasSpouseDeduction: true, dependents: 2 }));
    const d1New = direct(Object.assign(base(2600000), { hasSpouseDeduction: true, dependents: 2, selfDisability: 'general', minor: false, under23Dependent: false }));
    const d1c = find(d1.heads, sgName);
    A(`奨学金（障害者・260万）: 障害を渡した直算 ${sgShortOf(d1New)}（渡さないと ${sgShortOf(d1Old)}）→ 実際 ${d1c && d1c[1]}`,
      !!d1c && d1c[1] === sgShortOf(d1New) && sgShortOf(d1New) !== sgShortOf(d1Old) && grantOf(d1.sys) === (d1New.grantMonthly > 0 ? d1New.grantMonthly : null));
    // (3) 特別障害者・会社員 370万・家族欄は空。特別障害者は所得金額調整控除の要件（under23Dependent）も満たす（住民税カードと同じ）
    const d2 = await page({ salary: 3700000, age: 40, employment: 'kaishain', family: { selfDisability: 'special' } });
    const d2Old = direct(Object.assign(base(3700000), { hasSpouseDeduction: true, dependents: 2 }));
    const d2New = direct(Object.assign(base(3700000), { hasSpouseDeduction: true, dependents: 2, selfDisability: 'special', minor: false, under23Dependent: true }));
    const d2c = find(d2.heads, sgName);
    A(`奨学金（特別障害者・370万）: 障害を渡した直算 ${sgShortOf(d2New)}（渡さないと ${sgShortOf(d2Old)}）→ 実際 ${d2c && d2c[1]}`,
      !!d2c && d2c[1] === sgShortOf(d2New) && sgShortOf(d2New) !== sgShortOf(d2Old));
    // (4) 家族欄を入れた経路: 障害者・会社員 360万・配偶者控除（一般）。人的控除差は住民税カードと同じ額を渡し、障害者控除の額はブリッジが決める
    const f1 = await page({ salary: 3600000, age: 40, employment: 'kaishain', family: { spouse: 'general', selfDisability: 'general' } });
    const famSup = Object.assign(base(3600000), { spouseDeduction: 330000, dependentDeduction: 450000, dependents: 2, humanDeductionDiff: 50000 + 50000 + 10000 + 180000 });
    const f1Old = direct(famSup);
    const f1New = direct(Object.assign({}, famSup, { selfDisability: 'general', minor: false, under23Dependent: false }));
    const f1c = find(f1.heads, sgName);
    A(`奨学金（障害者・360万・配偶者控除・家族欄あり）: 障害を渡した直算 ${sgShortOf(f1New)}（渡さないと ${sgShortOf(f1Old)}）→ 実際 ${f1c && f1c[1]}`,
      !!f1c && f1c[1] === sgShortOf(f1New) && sgShortOf(f1New) !== sgShortOf(f1Old));
    // (5) 区分を選ばない人は変わらない（寡婦・障害なしの 260万は旧の渡し方と同じ）
    const n1 = await page({ salary: 2600000, age: 40, employment: 'kaishain', family: {} });
    const n1c = find(n1.heads, sgName);
    A(`奨学金（区分なし・260万）: 旧の渡し方の直算 ${sgShortOf(d1Old)} のまま → 実際 ${n1c && n1c[1]}`, !!n1c && n1c[1] === sgShortOf(d1Old));
  }

  // ── 介護の年度（2026-11-10 介護 R9 D1/D2）──────────────────────────────
  //   (1) KAIGO_YEAR=2026: 介護は kaigo-2026.json だけを読み、前年度へは下がらない。年度の注記は出ない（いまの表示と同じ）
  //   (2) KAIGO_YEAR=2027: 介護は kaigo-2027.json を読み、kaigo-2026.json は読まない（R9 の JSON を置いても registry を上げるまでは読まない、の裏返し）。
  //       他制度（国保 2026）と年度が違うので「※介護保険料は令和9年度の公表値で計算しています。」を出す
  {
    const kaigoUrls = fetchLog.filter(u => /\/kaigo-\d{4}\.json$/.test(u));
    A(`介護年度 2026: 介護の JSON は kaigo-2026.json だけを読む（実際: ${[...new Set(kaigoUrls)].join(', ') || 'なし'}）`,
      kaigoUrls.length > 0 && kaigoUrls.every(u => u === '/data/municipalities/testcity/kaigo-2026.json'));
    A('介護年度 2026: 介護カードに年度の注記は出ない（いまの表示と同じ）', !/介護保険料は令和/.test(r7.sys));

    const k27 = JSON.parse(fs.readFileSync(KAIGO_FIXTURE, 'utf8'));
    k27.fiscalYear = 2027;
    const html27 = html.replace('const KAIGO_YEAR = 2026;', 'const KAIGO_YEAR = 2027;');
    A('介護年度 2027: テンプレの KAIGO_YEAR 宣言を差し替えられる（宣言の形が変わっていない）', html27 !== html);
    const dom27 = new JSDOM(html27, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://seido-keisan.jp/tokyo/testcity/kakeibo/' });
    const w27 = dom27.window;
    fetchLog.length = 0;
    w27.fetch = mkFetch({ '/data/municipalities/testcity/kaigo-2027.json': k27 });
    await new Promise(r => { if (w27.document.readyState === 'complete') r(); else w27.addEventListener('load', r); });
    const set27 = (id, v) => { const el = w27.document.getElementById(id); if (el) el.value = v; };
    set27('salary', ''); set27('pension', '2500000'); set27('age', '67'); set27('family', '1');
    if (w27.document.getElementById('employment')) w27.document.getElementById('employment').value = 'jiei';
    await w27.calcAll();
    const sys27 = w27.document.getElementById('systems').innerHTML;
    const kUrls27 = fetchLog.filter(u => /\/kaigo-\d{4}\.json$/.test(u));
    A(`介護年度 2027: 介護の JSON は kaigo-2027.json だけを読む（実際: ${[...new Set(kUrls27)].join(', ') || 'なし'}）`,
      kUrls27.length > 0 && kUrls27.every(u => u === '/data/municipalities/testcity/kaigo-2027.json'));
    const heads27 = [...sys27.matchAll(/ci-grp-head[^>]*>([^<]*)<span[^>]*>([^<]*)</g)].map(m => [m[1].trim(), m[2].trim()]);
    const kg27 = find(heads27, '介護保険（第1号）'), kg26 = find(r7.heads, '介護保険（第1号）');
    A('介護年度 2027: 介護カードが出て、額は同じ段階表なら 2026 と同じ', !!kg27 && !!kg26 && kg27[1] === kg26[1]);
    A('介護年度 2027: 「※介護保険料は令和9年度の公表値で計算しています。」を出す', /介護保険料は令和9年度の公表値で計算しています/.test(sys27));
    A('介護年度 2027: 国保など他制度には年度の注記を出さない（他制度は 2026 のまま）', !/令和9年度の料率で計算/.test(sys27));
  }

  {
    // ── 奨学金欄の「扶養する子の人数」を上の扶養欄と連動（2026-11-27・オーナー実機指摘） ──
    //   上で子を 3 人と入れても、奨学金欄が 1 人のままだと「対象外」と出ていた。上の欄から数えて自動で入れ、手で直した値は優先する。
    const doc = w.document;
    const sel = doc.getElementById('shogakuChildren'), hint = doc.getElementById('shogakuKidsHint');
    const fire = (id, type) => doc.getElementById(id).dispatchEvent(new w.Event(type, { bubbles: true }));
    const type = (id, v) => { setVal(id, v); fire(id, 'input'); };          // 利用者が欄に入れる
    const pick = (v) => { sel.value = v; fire('shogakuChildren', 'change'); }; // 利用者が奨学金欄を選び直す
    const resetAuto = () => { ['famDepYoung', 'famDepGeneral', 'famDepSpecific'].forEach(id => setVal(id, '')); sel.value = w.syncShogakuKids().last; w.syncShogakuKids(); };
    A('連動: 数える関数と連動の関数がある', typeof w.kidsFromFamily === 'function' && typeof w.syncShogakuKids === 'function' && !!sel && !!hint);
    setVal('shogakuSpouse', ''); setSel('shogakuLevel', '大学'); setSel('shogakuSetti', '私立'); setSel('shogakuAttend', '自宅');
    if (sgOptIn) sgOptIn.checked = true;
    if (w.document.getElementById('hoikuOptIn')) w.document.getElementById('hoikuOptIn').checked = false;

    // (1) 空欄ならいままでどおり 1 人・内訳は出さない
    resetAuto();
    A(`連動: 上の扶養欄が空なら 1 人のまま・内訳は出さない（実際 ${sel.value}人・表示 ${hint.style.display}）`, sel.value === '1' && hint.style.display === 'none');
    const k0 = await run({ salary: 6000000, age: 40, employment: 'kaishain' });
    const k0c = find(k0.heads, sgName);
    A(`連動: 上が空欄のときの判定はいままでと同じ（${sgShortOf(expectShogaku(6000000, 0, 0, {}))}）→ 実際 ${k0c && k0c[1]}`,
      !!k0c && k0c[1] === sgShortOf(expectShogaku(6000000, 0, 0, {})) && !/奨学金欄で選んだ/.test(k0.sys));

    // (2) 上に入れると自動で変わる（16歳未満 2 ＋ 19〜22歳 1 ＝ 3 人）
    type('famDepYoung', '2');
    A(`連動: 16歳未満 2 人を入れると 2 人になる（実際 ${sel.value}人）`, sel.value === '2');
    type('famDepSpecific', '1');
    A(`連動: 19〜22歳 1 人を足すと 3 人以上になる（実際 ${sel.value}）`, sel.value === '3');
    A(`連動: 内訳を出す（${hint.textContent.slice(0, 40)}…）`, hint.style.display === 'block' && /から 3人と数えました（16歳未満 2人、19〜22歳 1人）/.test(hint.textContent) && /ここで直せます/.test(hint.textContent));
    type('famDepGeneral', '1');
    A(`連動: 16〜18歳・23〜69歳の欄も数える（4 人・選択は 3 人以上）`, sel.value === '3' && /から 4人と数えました/.test(hint.textContent) && /16〜18歳・23〜69歳 1人/.test(hint.textContent));
    type('famDepGeneral', '');

    // (3) 計算だけ押しても連動する（オーナーの例: 上で 3 人 → 多子世帯）
    resetAuto();
    const k3 = await run({ salary: 7000000, age: 48, employment: 'kaishain', family: { young: 2, specific: 1 } });
    const k3c = find(k3.heads, sgName);
    A(`連動: 上で子 3 人（16歳未満 2・19〜22歳 1）→ 奨学金欄を触らなくても 多子世帯（実際 ${k3c && k3c[1]}・欄 ${sel.value}）`,
      !!k3c && k3c[1] === '多子世帯' && sel.value === '3' && !/奨学金欄で選んだ/.test(k3.sys));

    // (4) 手で直した値を優先し、食い違いを結果に出す
    pick('1');
    A(`連動: 手で 1 人に直すと、食い違いを欄の下に出す（${hint.textContent.slice(0, 30)}…）`, sel.value === '1' && /では 3人（16歳未満 2人、19〜22歳 1人）ですが、ここで選んだ「1人」で判定します/.test(hint.textContent));
    const k4 = await run({ salary: 7000000, age: 48, employment: 'kaishain', family: { young: 2, specific: 1 } });
    const k4c = find(k4.heads, sgName);
    A(`連動: 手で直した 1 人で判定する（多子世帯にしない・実際 ${k4c && k4c[1]}）`, !!k4c && k4c[1] !== '多子世帯' && sel.value === '1');
    A('連動: 食い違いを奨学金のカードに出す', /上の「扶養・配偶者」欄では子が 3人ですが、奨学金欄で選んだ 1人 で判定しました。/.test(k4.sys));
    type('famDepYoung', '3');
    A(`連動: 手で直したあとは、上を変えても上書きしない（実際 ${sel.value}人）`, sel.value === '1');
    // (5) 上と同じ値に直すと自動に戻る
    pick('3');
    A('連動: 上と同じ値に直すと食い違いの表示が消える', /と数えました/.test(hint.textContent));
    type('famDepYoung', ''); type('famDepSpecific', '1');
    A(`連動: 自動に戻ったあとは上に合わせて変わる（実際 ${sel.value}人）`, sel.value === '1');

    // (6) 16歳未満の子だけを入れたときも、上の欄で計算する（旧実装は近似＝配偶者控除ありで計算していた）
    resetAuto();
    const bridge = SG.bridge(), spec = SG.spec();
    const newOf = (S) => bridge.calcFromIncome(spec, null, { supportersIncome: [{ salary: S, pension: 0, otherIncome: 0, age: 40, socialInsurance: expectShahoAnnual(S, 0, 40),
      spouseDeduction: 0, dependentDeduction: 450000, dependents: 3, humanDeductionDiff: 50000 + 180000 }],
      student: { level: '大学', schoolType: '私立', attendance: '自宅' }, childrenCount: 2 });
    let S6 = 3000000;
    for (let S = 2000000; S <= 6000000; S += 100000) { if (sgShortOf(newOf(S)) !== sgShortOf(expectShogaku(S, 0, 0, { children: 2 }))) { S6 = S; break; } }
    const k6 = await run({ salary: S6, age: 40, employment: 'kaishain', family: { young: 2 } });
    const k6c = find(k6.heads, sgName);
    A(`連動: 16歳未満 2 人だけ・${S6 / 10000}万: 上の欄での直算 ${sgShortOf(newOf(S6))}（旧の近似なら ${sgShortOf(expectShogaku(S6, 0, 0, { children: 2 }))}）→ 実際 ${k6c && k6c[1]}`,
      !!k6c && k6c[1] === sgShortOf(newOf(S6)) && sel.value === '2');

    // (7) 保育料も試算するとき、保育所の子を 16歳未満の下限に数える（住民税カードと同じ数え方）
    resetAuto();
    const hOpt = doc.getElementById('hoikuOptIn'), hSib = doc.getElementById('hoikuSiblings');
    if (hOpt && hSib) {
      hOpt.checked = true; hSib.value = '1'; fire('hoikuOptIn', 'change');
      A(`連動: 保育料を試算（保育所の子＋きょうだい 1 人）すると 2 人（実際 ${sel.value}人）`, sel.value === '2' && /16歳未満 2人/.test(hint.textContent));
      hOpt.checked = false; hSib.value = '0'; fire('hoikuOptIn', 'change');
      A(`連動: 保育料の試算をやめると 1 人に戻る（実際 ${sel.value}人）`, sel.value === '1' && hint.style.display === 'none');
    }
    if (sgOptIn) sgOptIn.checked = false;
    resetAuto();
  }

  {
    // 保育料の「兄・姉」欄の選択肢に順位（第1子・第2子）を書かない（2026-11-28・オーナー指摘。小学生以上の兄・姉がいれば第1子とは限らない）
    const selH = w.document.getElementById('hoikuSiblings'), hintH = w.document.getElementById('hoikuSiblingsHint');
    const optsH = selH ? [...selH.options].map(o => o.textContent) : [];
    A(`保育料の兄・姉の選択肢は人数だけ（実際 ${optsH.join('／')}）`, optsH.join('|') === '0人|1人|2人以上' && !/第\s*[1-3１-３]\s*子/.test(optsH.join('')));
    A('保育料: 小学生以上の兄・姉は「在園していない年上のきょうだい」に入れると案内する',
      !!hintH && /小学生以上の兄・姉は「在園していない年上のきょうだい」に数えます/.test(hintH.textContent) && !!w.document.getElementById('hoikuOlderOut'));
  }

  {
    // ── 保育料の「在園していない年上のきょうだい」を上の扶養欄と連動（2026-11-28・オーナー指摘。同じ子を 2 回聞いていた） ──
    const doc = w.document;
    const selO = doc.getElementById('hoikuOlderOut'), hintO = doc.getElementById('hoikuOlderHint'), hOpt = doc.getElementById('hoikuOptIn'), hSib = doc.getElementById('hoikuSiblings');
    const fire = (id, type) => doc.getElementById(id).dispatchEvent(new w.Event(type, { bubbles: true }));
    const type = (id, v) => { setVal(id, v); fire(id, 'input'); };
    const pick = (v) => { selO.value = v; fire('hoikuOlderOut', 'change'); };
    const resetAuto = () => { ['famDepYoung', 'famDepGeneral', 'famDepSpecific'].forEach(id => setVal(id, '')); hSib.value = '0'; selO.value = w.syncHoikuOlder().last; w.syncHoikuOlder(); };
    A('保育料の連動: 連動の関数と表示欄がある', typeof w.syncHoikuOlder === 'function' && !!selO && !!hintO);
    hOpt.checked = true; if (sgOptIn) sgOptIn.checked = false;
    resetAuto();
    A(`保育料の連動: 上が空なら 0 人・内訳は出さない（実際 ${selO.value}人）`, selO.value === '0' && hintO.style.display === 'none');
    type('famDepYoung', '1');
    A(`保育料の連動: 16歳未満 1 人（保育所の子だけ）なら 0 人のまま（実際 ${selO.value}人）`, selO.value === '0');
    type('famDepYoung', '3');
    A(`保育料の連動: 16歳未満 3 人なら、保育所の子を除いて 2 人（実際 ${selO.value}人）`, selO.value === '2' && /から 2人と数えました（16歳未満 2人/.test(hintO.textContent));
    hSib.value = '1'; fire('hoikuSiblings', 'change');
    A(`保育料の連動: 在園の兄・姉 1 人を選ぶと、その分も除いて 1 人（実際 ${selO.value}人）`, selO.value === '1');
    type('famDepGeneral', '1'); type('famDepSpecific', '1');
    A(`保育料の連動: 16〜18歳・19〜22歳も数える（実際 ${selO.value}）`, selO.value === '3' && /16〜18歳・23〜69歳 1人、19〜22歳 1人/.test(hintO.textContent));
    pick('0');
    A('保育料の連動: 手で 0 人に直すと食い違いを出す', selO.value === '0' && /では 3人（.*）ですが、ここで選んだ「0人」で順位を決めます/.test(hintO.textContent));
    type('famDepYoung', '4');
    A(`保育料の連動: 手で直したあとは上を変えても上書きしない（実際 ${selO.value}人）`, selO.value === '0');
    resetAuto();
    pick('1');
    A('保育料の連動: 上が空のまま手で 1 人にすると、上の欄にも入れるよう案内する', /上の「扶養・配偶者」欄にも年齢別に入れてください/.test(hintO.textContent));
    // 計算: 上に 16歳未満 2 人（保育所の子＋小学生の兄姉）→ 触らなくても在園外 1 人で計算する。手で 0 人にした結果と比べる
    resetAuto();
    const hkName = '保育料（認可・0〜2歳）';
    //   （低所得で在園外のきょうだいを数える帯＝施行令14条。数える年収を探して、差が出ることまで見る）
    let hit = null;
    for (const S of [2400000, 2600000, 2800000, 3000000, 3200000]) {
      resetAuto();
      const q1 = await run({ salary: S, age: 40, employment: 'kaishain', family: { young: 2 } });
      const v1 = selO.value, c1 = find(q1.heads, hkName);
      pick('0');
      const q0 = await run({ salary: S, age: 40, employment: 'kaishain', family: { young: 2 } });
      const c0 = find(q0.heads, hkName);
      if (v1 === '1' && c1 && c0 && num(c1[1]) < num(c0[1]) && selO.value === '0') { hit = { S, auto: c1[1], zero: c0[1] }; break; }
    }
    A(`保育料の連動: 上で 16歳未満 2 人 → 欄を触らなくても在園外 1 人で計算する（年収 ${hit && hit.S / 10000}万: ${hit && hit.auto} ＜ 0 人に直すと ${hit && hit.zero}）`, !!hit);
    hOpt.checked = false; resetAuto();
  }

  {
    // ── 配偶者の欄: 初期値は「選んでください」。決めつけず、選ばないまま計算したら結果に一言出す（2026-11-28・オーナー決定＝案A） ──
    const selS = w.document.getElementById('famSpouse');
    const optV = [...selS.options].map(o => o.value), optT = [...selS.options].map(o => o.textContent);
    A(`配偶者の欄: 選択肢は 5 つ・先頭が「選んでください」（${optT.join('／')}）`,
      optV.join('|') === '|none|general|elderly|kyodo' && optT[0] === '選んでください' && selS.options[0].defaultSelected && [...selS.options].filter(o => o.defaultSelected).length === 1);
    if (sgOptIn) sgOptIn.checked = false;
    const jm = (r) => { const c = find(r.heads, '住民税'); return c ? num(c[1]) : null; };
    const noteOn = (r) => /配偶者控除は入れていません。配偶者がいる方は、上の「扶養・配偶者」の欄で選んでください/.test(r.sys);
    const base = { salary: 5000000, age: 40, employment: 'kaishain' };
    const u = await run(base);
    const n = await run(Object.assign({}, base, { family: { spouse: 'none' } }));
    const k = await run(Object.assign({}, base, { family: { spouse: 'kyodo' } }));
    const g = await run(Object.assign({}, base, { family: { spouse: 'general' } }));
    const e = await run(Object.assign({}, base, { family: { spouse: 'elderly' } }));
    const us = await run(Object.assign({}, base, { family: { spouseSalary: 1000000 } }));
    A(`配偶者の欄: 選ばないと「いない」と同じ額（住民税 ${jm(u)}円）で、結果に一言出す`, jm(u) > 0 && jm(u) === jm(n) && noteOn(u));
    A('配偶者の欄: 「いない」を選ぶと一言は出ない', !noteOn(n));
    A(`配偶者の欄: 「いる（控除は受けない）」は「いない」と同じ額で、一言は出ない（${jm(k)}円）`, jm(k) === jm(n) && !noteOn(k));
    A(`配偶者の欄: 「いる（控除を受ける）」は住民税が下がり、一言は出ない（${jm(n)}円 → ${jm(g)}円）`, jm(g) < jm(n) && !noteOn(g));
    A(`配偶者の欄: 70歳以上は 70歳未満以下の額（${jm(e)}円 ≤ ${jm(g)}円）`, jm(e) <= jm(g) && !noteOn(e));
    A('配偶者の欄: 選ばなくても、配偶者の年収を入れた人には一言を出さない（所得から自動で判定）', !noteOn(us) && jm(us) < jm(u));
    // 奨学金: 「いない」「控除は受けない」を選んだ人には、配偶者控除ありの近似を使わない。未選択はこれまでどおり近似
    if (sgOptIn) sgOptIn.checked = true;
    setVal('shogakuSpouse', ''); setSel('shogakuLevel', '大学'); setSel('shogakuSetti', '私立'); setSel('shogakuAttend', '自宅');
    const bridge = SG.bridge(), spec = SG.spec();
    const noSp = (S) => bridge.calcFromIncome(spec, null, { supportersIncome: [{ salary: S, pension: 0, age: 40, socialInsurance: expectShahoAnnual(S, 0, 40), hasSpouseDeduction: false, dependents: 1 }],
      student: { level: '大学', schoolType: '私立', attendance: '自宅' }, childrenCount: 1 });
    let S9 = 3000000;
    for (let S = 2000000; S <= 6000000; S += 100000) { if (sgShortOf(noSp(S)) !== sgShortOf(expectShogaku(S, 0, 0, {}))) { S9 = S; break; } }
    const su = await run({ salary: S9, age: 40, employment: 'kaishain' });
    const sn = await run({ salary: S9, age: 40, employment: 'kaishain', family: { spouse: 'none' } });
    const sk = await run({ salary: S9, age: 40, employment: 'kaishain', family: { spouse: 'kyodo' } });
    const cu = find(su.heads, sgName), cn = find(sn.heads, sgName), ck = find(sk.heads, sgName);
    A(`奨学金（${S9 / 10000}万）: 未選択は近似（${sgShortOf(expectShogaku(S9, 0, 0, {}))}）→ 実際 ${cu && cu[1]}`, !!cu && cu[1] === sgShortOf(expectShogaku(S9, 0, 0, {})));
    A(`奨学金（${S9 / 10000}万）: 「いない」「控除は受けない」は配偶者控除なしの直算（${sgShortOf(noSp(S9))}）→ 実際 ${cn && cn[1]}／${ck && ck[1]}`,
      !!cn && !!ck && cn[1] === sgShortOf(noSp(S9)) && ck[1] === sgShortOf(noSp(S9)) && sgShortOf(noSp(S9)) !== sgShortOf(expectShogaku(S9, 0, 0, {})));
    if (sgOptIn) sgOptIn.checked = false;
  }

  {
    // ── 保育料・奨学金の「配偶者の給与年収」に、上の「扶養・配偶者」の年収を自動で表示する（2026-11-28・オーナー指摘） ──
    const doc = w.document;
    const hk = doc.getElementById('hoikuSpouse'), sg = doc.getElementById('shogakuSpouse'), hkH = doc.getElementById('hoikuSpouseHint'), sgH = doc.getElementById('shogakuSpouseHint');
    const fire = (id, t) => doc.getElementById(id).dispatchEvent(new w.Event(t, { bubbles: true }));
    const type = (id, v) => { setVal(id, v); fire(id, 'input'); };
    const digits = (el) => el.value.replace(/[^\d]/g, '');
    const reset = () => { setVal('famSpouseSalary', ''); setVal('hoikuSpouse', ''); setVal('shogakuSpouse', ''); w.syncSpouseSalaries(); };
    A('年収の連動: 連動の関数と表示欄がある', typeof w.syncSpouseSalaries === 'function' && !!hk && !!sg && !!hkH && !!sgH);
    reset();
    A('年収の連動: 上が空なら 2 つの欄も空・表示なし', hk.value === '' && sg.value === '' && hkH.style.display === 'none' && sgH.style.display === 'none');
    type('famSpouseSalary', '3000000');
    A(`年収の連動: 上に 300万を入れると 2 つの欄に自動で出る（${hk.value}／${sg.value}）`, hk.value === '3,000,000' && sg.value === '3,000,000'
      && /年収（3,000,000 円）を入れています/.test(hkH.textContent) && /年収（3,000,000 円）を入れています/.test(sgH.textContent));
    type('famSpouseSalary', '3500000');
    A(`年収の連動: 上を書き換えると追いかける（${hk.value}）`, digits(hk) === '3500000' && digits(sg) === '3500000');
    type('hoikuSpouse', '2000000');
    A('年収の連動: 保育料の欄を書き換えると、その額を優先し、食い違いを出す（奨学金の欄は自動のまま）',
      digits(hk) === '2000000' && /年収は 3,500,000 円ですが、ここに入れた 2,000,000 円で計算します/.test(hkH.textContent) && digits(sg) === '3500000');
    type('famSpouseSalary', '4000000');
    A(`年収の連動: 書き換えたあとは上を変えても上書きしない（保育料 ${hk.value}・奨学金 ${sg.value}）`, digits(hk) === '2000000' && digits(sg) === '4000000');
    type('hoikuSpouse', '');
    A(`年収の連動: 欄を空にすると自動に戻る（${hk.value}）`, digits(hk) === '4000000' && /を入れています/.test(hkH.textContent));
    type('famSpouseSalary', '');
    A('年収の連動: 上を消すと自動で入った値も消える', hk.value === '' && sg.value === '' && hkH.style.display === 'none');
    // 計算: 自動で入った値で計算した結果は、欄が空のとき（これまで）と同じ。書き換えた額はその額で計算する
    const hOptIn = doc.getElementById('hoikuOptIn'); hOptIn.checked = true; if (sgOptIn) sgOptIn.checked = false;
    const hkName2 = '保育料（認可・0〜2歳）';
    reset();
    const a1 = await run({ salary: 6000000, age: 40, employment: 'kaishain', family: { spouseSalary: 3000000 } });
    const a1v = hk.value, a1c = find(a1.heads, hkName2);
    const a2 = await run({ salary: 6000000, age: 40, employment: 'kaishain', family: { spouseSalary: 3000000 } });   // 2 回目は欄に 3,000,000 が入った状態
    const a2c = find(a2.heads, hkName2);
    A(`年収の連動: 計算すると欄に上の年収が出て（${a1v}）、欄が空のときと同じ額（${a1c && a1c[1]}）`, a1v === '3,000,000' && !!a1c && !!a2c && a1c[1] === a2c[1]);
    type('hoikuSpouse', '1000000');
    const a3 = await run({ salary: 6000000, age: 40, employment: 'kaishain', family: { spouseSalary: 3000000 } });
    const a3c = find(a3.heads, hkName2);
    A(`年収の連動: 書き換えた 100万で計算する（${a3c && a3c[1]} ≤ ${a1c && a1c[1]}・欄 ${hk.value}）`, !!a3c && num(a3c[1]) <= num(a1c[1]) && digits(hk) === '1000000');
    hOptIn.checked = false; reset();
  }

  {
    // ── 「保育料も試算する」で、上の「16歳未満の子」に保育所の子の人数を自動で入れる（2026-11-28・オーナー決定＝案A） ──
    const doc = w.document;
    const yg = doc.getElementById('famDepYoung'), ygH = doc.getElementById('famDepYoungHint'), hOpt = doc.getElementById('hoikuOptIn'), hSib = doc.getElementById('hoikuSiblings');
    const fire = (id, t) => doc.getElementById(id).dispatchEvent(new w.Event(t, { bubbles: true }));
    const tick = (v) => { hOpt.checked = v; fire('hoikuOptIn', 'change'); };
    const sib = (v) => { hSib.value = v; fire('hoikuSiblings', 'change'); };
    const enter = (v) => { setVal('famDepYoung', v); fire('famDepYoung', 'change'); };   // 利用者が入れて確定する
    const clean = () => { hOpt.checked = false; hSib.value = '0'; w.syncYoungFromHoiku(); setVal('famDepYoung', ''); setVal('famDepGeneral', ''); setVal('famDepSpecific', ''); w.syncYoungFromHoiku(); };
    A('16歳未満の自動入力: 関数と表示欄がある', typeof w.syncYoungFromHoiku === 'function' && !!yg && !!ygH);
    if (sgOptIn) sgOptIn.checked = false;
    clean();
    A('16歳未満の自動入力: 印が無ければ空のまま・表示なし', yg.value === '' && ygH.style.display === 'none');
    tick(true);
    A(`16歳未満の自動入力: 印を付けると 1 人が入り、理由を出す（${yg.value}人）`, yg.value === '1' && /保育料を試算するので、保育所のお子さんを含めて 1人にしました/.test(ygH.textContent));
    sib('1');
    A(`16歳未満の自動入力: 在園の兄・姉 1 人を選ぶと 2 人になる（${yg.value}人）`, yg.value === '2' && /保育所のお子さんと在園の兄・姉を含めて 2人にしました/.test(ygH.textContent));
    sib('0');
    A(`16歳未満の自動入力: 兄・姉を 0 人に戻すと 1 人に戻る（${yg.value}人）`, yg.value === '1');
    tick(false);
    A(`16歳未満の自動入力: 印を外すと元（空）に戻り、表示も消える（"${yg.value}"）`, yg.value === '' && ygH.style.display === 'none');
    // 利用者が入れた値は触らない
    enter('3'); tick(true);
    A(`16歳未満の自動入力: 3 人と入れてあれば、そのまま（${yg.value}人・表示なし）`, yg.value === '3' && ygH.style.display === 'none');
    tick(false);
    A(`16歳未満の自動入力: 印を外しても、利用者の 3 人は消さない（${yg.value}人）`, yg.value === '3');
    // 足りないときは足し、外したら元の値に戻す
    enter('1'); tick(true); sib('1');
    A(`16歳未満の自動入力: 1 人と入れてあり兄・姉 1 人なら 2 人に足す（${yg.value}人）`, yg.value === '2' && ygH.style.display === 'block');
    tick(false);
    A(`16歳未満の自動入力: 印を外すと元の 1 人に戻す（${yg.value}人）`, yg.value === '1');
    // 自動で入った値を利用者が書き換えたら、その値を優先する
    clean(); tick(true); enter('4');
    A(`16歳未満の自動入力: 自動の 1 人を 4 人に書き換えると、その値を優先（${yg.value}人・表示なし）`, yg.value === '4' && ygH.style.display === 'none');
    tick(false);
    A(`16歳未満の自動入力: そのあと印を外しても 4 人のまま（${yg.value}人）`, yg.value === '4');
    // 連動先: 自動で入った 1 人は「在園していない年上のきょうだい」に数えない
    clean(); tick(true);
    A(`16歳未満の自動入力: 自動の 1 人は在園外のきょうだいに数えない（${doc.getElementById('hoikuOlderOut').value}人）`, doc.getElementById('hoikuOlderOut').value === '0');
    // 計算: 欄を触らずに計算しても入り、結果は 1 人と入れたときと同じ
    clean();
    const hkN = '保育料（認可・0〜2歳）';
    hOpt.checked = true;   // イベントなし＝計算のときに揃える経路
    const y1 = await run({ salary: 2400000, age: 40, employment: 'kaishain' });
    const y1v = yg.value, y1c = find(y1.heads, hkN), y1j = find(y1.heads, '住民税');
    const y2 = await run({ salary: 2400000, age: 40, employment: 'kaishain', family: { young: 1 } });
    const y2c = find(y2.heads, hkN), y2j = find(y2.heads, '住民税');
    A(`16歳未満の自動入力: 計算すると 1 人が入り（${y1v}）、1 人と入れたときと保育料・住民税が同じ（${y1c && y1c[1]}・${y1j && y1j[1]}）`,
      y1v === '1' && !!y1c && !!y2c && y1c[1] === y2c[1] && !!y1j && !!y2j && y1j[1] === y2j[1]);
    clean();
  }

  {
    // ── 保育料の年齢の選択肢（2026-12-10・年齢区分 age2 の追加） ──
    //   既存の市（2歳児クラスを分けない）は 1・2歳／0歳 のまま。2歳児クラスを分ける市（東大阪型＝freePolicy.ages）だけ 0・1歳／2歳 に差し替える。
    const optsOf = (doc) => [...doc.getElementById('hoikuChildAge').options].map(o => `${o.value}:${o.textContent}${o.selected ? '*' : ''}`).join('|');
    A(`保育の年齢: 既存の市は選択肢が変わらない（実際 ${optsOf(w.document)}）`, optsOf(w.document) === 'age1_2:1・2歳*|age0:0歳');
    const hk2 = Object.assign({}, JSON.parse(fs.readFileSync(HOIKU_FIXTURE, 'utf8')), { freePolicy: { ages: ['age2'] } });
    const domA = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://seido-keisan.jp/tokyo/testcity/kakeibo/' });
    const wA = domA.window; const errsA = [];
    wA.fetch = mkFetch({ '/data/municipalities/testcity/hoiku-2026.json': hk2 });
    wA.addEventListener('error', e => errsA.push(String(e.error || e.message)));
    await new Promise(r => { if (wA.document.readyState === 'complete') r(); else wA.addEventListener('load', r); });
    for (let i = 0; i < 50 && wA.document.getElementById('hoikuBlock').style.display !== 'block'; i++) await new Promise(r => setTimeout(r, 10));
    A(`保育の年齢（2歳無料の市）: 選択肢は 0・1歳／2歳（実際 ${optsOf(wA.document)}）`, optsOf(wA.document) === 'age1_2:0・1歳*|age2:2歳');
    const setA = (id, v) => { const el = wA.document.getElementById(id); if (el) el.value = v; };
    const runA = async (ageKey) => { setA('salary', '6000000'); setA('pension', ''); setA('age', '40'); setA('family', '1');
      if (wA.document.getElementById('employment')) wA.document.getElementById('employment').value = 'kaishain';
      wA.document.getElementById('hoikuOptIn').checked = true; setA('hoikuChildAge', ageKey); await wA.calcAll();
      const heads = [...wA.document.getElementById('systems').innerHTML.matchAll(/ci-grp-head[^>]*>([^<]*)<span[^>]*>([^<]*)</g)].map(m => [m[1].trim(), m[2].trim()]);
      return find(heads, '保育料（認可・0〜2歳）'); };
    const cA1 = await runA('age1_2'), cA2 = await runA('age2');
    A(`保育の年齢（2歳無料の市）: 0・1歳は表の額（${cA1 && cA1[1]}＝既存の市の同条件 ${hoiku1 && hoiku1[1]}）`, !!cA1 && !!hoiku1 && num(cA1[1]) > 0 && cA1[1] === hoiku1[1]);
    A(`保育の年齢（2歳無料の市）: 2歳を選ぶと保育料は 0円（実際 ${cA2 && cA2[1]}）`, !!cA2 && num(cA2[1]) === 0);
    A('保育の年齢（2歳無料の市）: JSランタイムエラーなし', errsA.length === 0);
    if (errsA.length) console.log('  JSエラー:', errsA);
  }

  console.log(`\n結果: ${pass} passed, ${fail} failed`);
  process.exitCode = fail > 0 ? 1 : 0;
})().catch(e => { console.error('HARNESS ERROR:', e); process.exit(1); });
