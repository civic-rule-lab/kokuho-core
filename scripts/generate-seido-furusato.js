/**
 * generate-seido-furusato.js — ふるさと納税の控除上限額 かんたん計算（全国1ページ）を生成する
 *
 * 入力: templates/seido-furusato.html
 *       data/national/furusato-2027.json（2026年中の寄附の制度値）・furusato-2028.json（2027年中の寄附の制度値）。ページに埋め込む
 *       data/national/shotokuzei-2026.json（令和8年分・令和9年分の所得税の基礎控除の表。ページに埋め込む）
 * 出力: seido-furusato.html（kokuho-core 直下。deploy-seido.sh が seido-keisan の furusato/index.html へコピーする）
 *
 * 実行: node scripts/generate-seido-furusato.js
 * 2回実行して差分が出ないこと（実行日などの可変値を入れない）。
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { createHash } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import organization from './lib/organization.cjs';
import { renderPortalBox } from './lib/furusato-portals.js';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const TMPL = path.join(ROOT, 'templates', 'seido-furusato.html');
const OUT = path.join(ROOT, 'seido-furusato.html');
// 寄附の年 → 制度値のファイル（ファイル名は住民税の年度＝寄附の翌年）
const DATA_BY_DONATION_YEAR = {
  2026: path.join(ROOT, 'data', 'national', 'furusato-2027.json'),
  2027: path.join(ROOT, 'data', 'national', 'furusato-2028.json'),
};

function fileHash(...filePaths) {
  const h = createHash('sha256');
  for (const p of filePaths) if (existsSync(p)) h.update(readFileSync(p));
  return h.digest('hex').slice(0, 8);
}

const CSS_V = fileHash(path.join(ROOT, 'css', 'common.css'));
const JS_V = fileHash(path.join(ROOT, 'js', 'core', 'shared', 'ui-input.js'), path.join(ROOT, 'js', 'core', 'furusato.js'));

// 制度値は JSON の文字列をそのまま埋め込む（parse → stringify を通さない＝数値表記を保つ）。
// JSON.parse で妥当性と、ファイルの中の年が割り当てた年と合っていることを確かめる。
const Shotoku = require(path.join(ROOT, 'js', 'core', 'shotoku.js'));
const shotokuDb = JSON.parse(readFileSync(path.join(ROOT, 'data', 'national', 'shotokuzei-2026.json'), 'utf-8'));
const furusatoText = {};
const kisoByYear = {};
for (const [year, file] of Object.entries(DATA_BY_DONATION_YEAR)) {
  const name = path.basename(file);
  const text = readFileSync(file, 'utf-8').trim();
  const meta = JSON.parse(text).meta;
  if (meta.donationYear !== Number(year)) throw new Error(`${name} の donationYear が ${year} でない（${meta.donationYear}）`);
  if (meta.shotokuYear !== Number(year)) throw new Error(`${name} の shotokuYear が ${year} でない（${meta.shotokuYear}）`);
  // </script> の混入を防ぐ（データに無いことを確かめる）
  if (/<\/script/i.test(text)) throw new Error(`${name} に </script が含まれている`);
  furusatoText[year] = text;
  // loadParams は上限なしを Infinity に正規化する。JSON では null（furusato.js は null を上限なしとして読む）。
  kisoByYear[year] = Shotoku.loadParams(Number(year), shotokuDb).kisoKojo.map(([upTo, amount]) => [Number.isFinite(upTo) ? upTo : null, amount]);
}

const html = readFileSync(TMPL, 'utf-8')
  .replaceAll('__CSS_V__', CSS_V)
  .replace('__PORTALS__', () => renderPortalBox('furusato-simple'))
  .replaceAll('__JS_V__', JS_V)
  .replace('__FURUSATO_DATA_2026__', () => furusatoText[2026])
  .replace('__FURUSATO_DATA_2027__', () => furusatoText[2027])
  .replace('__SHOTOKU_KISO_BY_YEAR__', () => JSON.stringify(kisoByYear))
  .replaceAll('__OPERATOR_FOOTER__', () => organization.operatorFooterHtml('seido-keisan.jp'));

if (/__[A-Z0-9_]+__/.test(html)) throw new Error('未置換のプレースホルダが残っている: ' + html.match(/__[A-Z0-9_]+__/)[0]);
writeFileSync(OUT, html, 'utf-8');
console.log(`✅ ふるさと納税 控除上限額ページを生成しました: ${path.relative(ROOT, OUT)}（JS v=${JS_V}）`);
