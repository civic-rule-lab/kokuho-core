#!/usr/bin/env node
/**
 * test-furusato-dom.cjs — ふるさと納税 控除上限額ページ（生成物 seido-furusato.html）を jsdom で検証
 *
 * 1. Enter の移動（UI 共通ルール §2）: 通常の Enter は次の欄へ、最後の欄では移動しない
 * 2. 日本語入力（IME）の変換確定の Enter（isComposing=true / keyCode 229）では欄を動かさない
 *    （2026-10-07 本番で、確定前に欄を移したため数字が移動先にも入り、最後の欄で二重になった）
 *    ※ IME による文字の挿入そのものは jsdom で再現できない。ここで見るのは「確定の Enter で欄が動かないこと」まで
 * 3. 計算: 単身・所得割 238,500・課税標準 2,410,000・総所得 3,560,000 → 上限 58,187 円（test-furusato.cjs の A と同じ手計算）
 * 4. 入力の取り違え対策（X173-20）: 計算に使った数字の表示と、所得控除が極端に大きいときの桁の注意
 * 5. 寄附の年（2026年中／2027年中）: 初期の年は端末の日付で決まる・年を変えると表示の年度が変わり前の結果が消える・
 *    2027年中の寄附は特例控除が 193万円で止まる
 *
 * 実行: node scripts/generate-seido-furusato.js && node scripts/test-furusato-dom.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
let html = fs.readFileSync(path.join(ROOT, 'seido-furusato.html'), 'utf8');
html = html.replace(/<script src="\/js\/core\/shared\/ui-input\.js\?v=[0-9a-f]+"><\/script>/,
  () => '<script>' + fs.readFileSync(path.join(ROOT, 'js/core/shared/ui-input.js'), 'utf8') + '</script>');
html = html.replace(/<script src="\/js\/core\/furusato\.js\?v=[0-9a-f]+"><\/script>/,
  () => '<script>' + fs.readFileSync(path.join(ROOT, 'js/core/furusato.js'), 'utf8') + '</script>');
html = html.replace(/<script async src="https:\/\/www\.googletagmanager[^<]*<\/script>/g, '');

// 端末の日付を固定する（初期の年が実行日で変わらないように）。引数なしの new Date() だけを差し替える
function fixedClock(...ymdhm) {
  return (win) => {
    const RealDate = win.Date;
    win.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(...ymdhm); } };
  };
}
const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, beforeParse: fixedClock(2026, 11, 31, 23, 59, 0) });
const w = dom.window, d = w.document;
// jsdom はレイアウトを持たず offsetParent が常に null になるため、表示中として扱う
Object.defineProperty(w.HTMLElement.prototype, 'offsetParent', { get() { return this.parentNode; } });

(async () => {
// 入力欄の初期化（setupNumericInput）は DOMContentLoaded で走るので、それを待ってから操作する
if (d.readyState === 'loading') await new Promise((r) => d.addEventListener('DOMContentLoaded', r));

let pass = 0, fail = 0;
const A = (label, cond) => { console.log(`${cond ? '✓' : '✗'} ${label}`); cond ? pass++ : fail++; };
function enter(id, extra) {
  const el = d.getElementById(id);
  el.focus();
  const ev = new w.KeyboardEvent('keydown', Object.assign({ key: 'Enter', bubbles: true, cancelable: true }, extra || {}));
  el.dispatchEvent(ev);
  return d.activeElement && d.activeElement.id;
}
function set(id, v) {
  const el = d.getElementById(id);
  el.value = v; el.dispatchEvent(new w.Event('input')); el.dispatchEvent(new w.Event('blur'));
}

A('通常の Enter: 所得割 → 課税標準額へ移動', enter('shotokuwari') === 'kazeiHyojun');
A('通常の Enter: 総所得金額 → 配偶者控除へ移動（カードをまたぐ）', enter('soShotoku') === 'spouse');
A('IME 変換確定の Enter（isComposing）: 所得割の欄から動かない', enter('shotokuwari', { isComposing: true }) === 'shotokuwari');
A('IME 変換確定の Enter（keyCode 229・Safari 型）: 課税標準額の欄から動かない', enter('kazeiHyojun', { keyCode: 229 }) === 'kazeiHyojun');
A('IME 変換確定の Enter（isComposing）: 総所得金額の欄から動かない', enter('soShotoku', { isComposing: true }) === 'soShotoku');
A('最後の欄（data-step-end）の通常の Enter: 移動しない', enter('selfDisability') === 'selfDisability');
A('チェックボックスは Enter 移動の対象外', enter('sanrinTaishoku') === 'sanrinTaishoku');

set('shotokuwari', '238500'); set('kazeiHyojun', '2410000'); set('soShotoku', '3560000');
A('入力欄はカンマ付きに整形される（3,560,000）', d.getElementById('soShotoku').value === '3,560,000');
w.calcFurusato();
const out = d.getElementById('result').textContent.replace(/\s+/g, '');
A('計算: 上限 58,187 円（手計算と一致）', out.includes('58,187円'));
A('計算: 人的控除差調整額 610,000 円', out.includes('人的控除差調整額610,000円'));

// 入力の取り違え対策（X173-20）
A('入力の表示: 計算に使った3つの数字が結果に出る', out.includes('所得割額238,500円・課税標準額2,410,000円・総所得金額3,560,000円'));
A('通常の入力（所得控除 115万円・総所得の32%）では桁の注意を出さない', !out.includes('桁が合っているか'));
function calcWith(sw, kz, so) {
  set('shotokuwari', sw); set('kazeiHyojun', kz); set('soShotoku', so);
  w.calcFurusato();
  return d.getElementById('result').textContent.replace(/\s+/g, '');
}
A('総所得の桁を1つ多く打った（35,600,000）→ 桁の注意を出す', calcWith('238500', '2410000', '35600000').includes('桁が合っているか'));
A('課税標準の桁を1つ少なく打った（241,000）→ 桁の注意を出す', calcWith('238500', '241000', '3560000').includes('桁が合っているか'));
A('注意を出しても計算結果は出す', calcWith('238500', '241000', '3560000').includes('控除上限額の目安'));
A('総所得が少なく基礎控除だけで8割を超える方（総所得80万・課税標準10万）には出さない', !calcWith('10000', '100000', '800000').includes('桁が合っているか'));
A('所得控除 200万円以上でも総所得の8割未満（総所得600万・課税標準140万＝77%）なら出さない', !calcWith('140000', '1400000', '6000000').includes('桁が合っているか'));

// ── 寄附の年 ──
const txt = (id) => d.getElementById(id).textContent.replace(/\s+/g, '');
const result = () => txt('result');
function pickYear(y) {
  const el = d.getElementById('donationYear' + y);
  el.checked = true; el.dispatchEvent(new w.Event('change', { bubbles: true }));
}
const defY = w.furusatoDefaultDonationYear;
A('初期の年: 2026-12-31 23:59 → 2026', defY(new Date(2026, 11, 31, 23, 59)) === 2026);
A('初期の年: 2027-01-01 00:00 → 2027', defY(new Date(2027, 0, 1, 0, 0)) === 2027);
A('初期の年: 2028年でも 2027（データがある最も新しい年）', defY(new Date(2028, 5, 1)) === 2027);
A('初期の年: 2025年なら 2026（データがある最も古い年）', defY(new Date(2025, 5, 1)) === 2026);
A('年の選択はラジオ（Enter 移動の対象外＝data-step を持たない）', !d.getElementById('donationYear2026').hasAttribute('data-step') && !d.getElementById('donationYear2027').hasAttribute('data-step'));

A('端末が 2026-12-31 23:59 のとき: 2026年中が選ばれている', d.getElementById('donationYear2026').checked && !d.getElementById('donationYear2027').checked);
A('2026年: 家族の基準日は 2026年12月31日', txt('familyDate') === '2026年12月31日');
A('2026年: 制度の注記は 令和8年分・令和9年度分', txt('yearNote') === '2026年中の寄附（所得税は令和8年分・住民税は令和9年度分）');
let o26 = calcWith('238500', '2410000', '3560000');
A('2026年: 上限 58,187 円・所得税は2026年分・住民税は2027年度', o26.includes('58,187円') && o26.includes('所得税（2026年分）') && o26.includes('住民税基本分（2027年度）') && o26.includes('住民税特例分（2027年度）'));

pickYear(2027);
A('年を変えた直後: 前の年の結果が残っていない', result() === 'ここに結果が表示されます');
A('2027年: 家族の基準日は 2027年12月31日', txt('familyDate') === '2027年12月31日');
A('2027年: 制度の注記は 令和9年分・令和10年度分', txt('yearNote') === '2027年中の寄附（所得税は令和9年分・住民税は令和10年度分）');
A('2027年: 目安の注意は「2027年6月に届く通知書で計算し直す」', txt('yearWarn').includes('2027年6月に届く通知書で計算し直すと実際に近づきます'));
w.calcFurusato();
let o27 = result();
A('2027年: 同じ入力で上限 58,187 円（2026年と同じ）', o27.includes('58,187円'));
A('2027年: 所得税は2027年分・住民税は2028年度', o27.includes('所得税（2027年分）') && o27.includes('住民税基本分（2028年度）') && o27.includes('住民税特例分（2028年度）'));
A('2027年: 上限に掛からない人には 193万円の知らせを出さない', !o27.includes('上限の193万円に達しています'));

// 所得割 14,585,000・課税標準 145,850,000・総所得 150,000,000（test-furusato.cjs の手計算と同じ所得割）
//   2027年: 特例分が 1,930,000 で止まり 上限額 4,382,887 → 千円未満切捨てで 4,382,000
//   2026年: 上限額 6,623,268 → 6,623,000
o27 = calcWith('14585000', '145850000', '150000000');
A('2027年 所得割 1,458.5万: 上限額の目安 約 4,382,000 円', o27.includes('約4,382,000円') && o27.includes('4,382,887円'));
A('2027年 所得割 1,458.5万: 「上限の193万円に達しています」を出す', o27.includes('住民税の特例控除が上限の193万円に達しています'));
pickYear(2026);
A('年を戻した直後も、前の年の結果が残っていない', result() === 'ここに結果が表示されます');
A('2026年: 目安の注意は元の文', txt('yearWarn').includes('2026年の収入や家族が2025年と大きく違う方は、上限額もずれます'));
o26 = calcWith('14585000', '145850000', '150000000');
A('2026年 所得割 1,458.5万: 上限額の目安 約 6,623,000 円・193万円の知らせは出さない', o26.includes('約6,623,000円') && !o26.includes('上限の193万円に達しています'));

// 端末の日付が 2027-01-01 のときに開いたページ: 2027年が選ばれている
{
  const dom27 = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, beforeParse: fixedClock(2027, 0, 1, 0, 0, 0) });
  const d27 = dom27.window.document;
  if (d27.readyState === 'loading') await new Promise((r) => d27.addEventListener('DOMContentLoaded', r));
  A('端末が 2027-01-01 のとき: 2027年中が選ばれている', d27.getElementById('donationYear2027').checked && !d27.getElementById('donationYear2026').checked);
  A('端末が 2027-01-01 のとき: 家族の基準日は 2027年12月31日', d27.getElementById('familyDate').textContent === '2027年12月31日');
}
console.log(`\n結果: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
})();
