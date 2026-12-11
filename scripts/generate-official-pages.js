/**
 * 正式版ページ生成スクリプト
 *
 * registry/index.json に登録された全自治体の正式版HTMLページを
 * {prefSlug}/{citySlug}/ 以下に生成する。
 *
 * 生成されるファイル（自治体ごと）:
 *   {prefSlug}/{citySlug}/index.html    かんたん計算ページ
 *   {prefSlug}/{citySlug}/income.html   所得ベース計算ページ
 *
 * URL例:
 *   kokuho-keisan.jp/kanagawa/chigasaki/
 *   kokuho-keisan.jp/tokyo/shinjuku/income.html
 *
 * テンプレート:
 *   templates/kokuho-simple.html
 *   templates/kokuho-income.html
 *
 * 実行:
 *   node scripts/generate-official-pages.js
 *   node scripts/generate-official-pages.js chigasaki  （特定自治体のみ）
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs";
import { createHash } from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import organization from "./lib/organization.cjs";
import { createRequire } from "module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT      = path.join(__dirname, "..");
// 出力先だけを差し替えられるようにする（既定 = リポジトリ直下 ＝ 従来どおり）。
// 例: GEN_OUT_DIR=/tmp/preview node scripts/generate-official-pages.js adachi
// サンプル数枚を目視したいだけのときに作業ツリーを 1,700 ファイル dirty にしないため。
const OUT_ROOT  = process.env.GEN_OUT_DIR ? path.resolve(process.env.GEN_OUT_DIR) : ROOT;
const TMPL_DIR  = path.join(ROOT, "templates");
const REGISTRY  = path.join(ROOT, "registry", "index.json");
const BASE_URL  = "https://kokuho-keisan.jp";

const _require = createRequire(import.meta.url);
const { PREFECTURE_INFO } = _require("../js/core/prefecture-info.js");
const { calculateKokuho } = _require("../js/core/kokuho.js");
const { calcSalaryPensionIncome } = _require("../js/core/shared/income.js");

// 世帯モデル別の計算例（市ごとに数字が変わる固有コンテンツ＝SEO索引対策）。
// 収入は世帯主1人。ラベルの年齢どおりに介護分（40〜64歳）と18歳未満の人数を入れる。
// 旧実装は全モデルを care/under18=0 で計算しており、「40代」と書いたモデルに介護分が入っていなかった
// （2026-10-04 修正・X170-12 C。大田区の夫婦2人で 465,300円→576,959円）。
// かんたん計算は年齢ごとの人数（介護分・18歳未満を含む）を入力できる（2026-11-12）。計算例は世帯主1人に所得がある世帯なので、同じ条件を入れれば計算できる。
const CALC_EXAMPLE_MODELS = [
  { label: "単身（40代・年収300万円）",                      salary: 3_000_000, pension: 0,         age: 40, family: 1, care: 1, under18: 0 },
  { label: "夫婦2人（40代・年収500万円）",                   salary: 5_000_000, pension: 0,         age: 40, family: 2, care: 2, under18: 0 },
  { label: "夫婦（40代）＋子ども2人（小中学生）・年収600万円", salary: 6_000_000, pension: 0,         age: 40, family: 4, care: 2, under18: 2 },
  { label: "年金暮らしの夫婦（年金250万円・65歳）",          salary: 0,         pension: 2_500_000, age: 65, family: 2, care: 0, under18: 0 },
];
const [MODEL_SINGLE, MODEL_COUPLE, MODEL_FAMILY] = CALC_EXAMPLE_MODELS;

// モデル世帯 → calculateKokuho の入力。計算例・FAQ・前年比較・近隣比較はすべてここを通す。
function modelInputs(m) {
  return {
    income:             calcSalaryPensionIncome(m.salary || 0, m.pension || 0, m.age),   // 給与と年金の両方があれば所得金額調整控除を引く
    family:             m.family,
    preschool:          0,
    under18:            m.under18 || 0,
    care:               m.care || 0,
    salaryPensionCount: 1,
    fixedAssetTax:      0,
  };
}

function buildCalcExamples(cityName, data, publishYear) {
  if (!data) return "";
  const rows = CALC_EXAMPLE_MODELS.map(m => {
    const r = calculateKokuho(modelInputs(m), data);
    return { label: m.label, total: r.total, monthly: r.monthly };
  });

  const thStyle = "padding:6px 10px;background:#f3f4f6;font-size:12px;font-weight:600;text-align:left;border:1px solid #e5e7eb;";
  const tdStyle = "padding:6px 10px;font-size:12px;border:1px solid #e5e7eb;";
  const tdR     = tdStyle + "text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;";

  const body = rows.map(r =>
    `<tr><td style="${tdStyle}">${r.label}</td>` +
    `<td style="${tdR}">約 ${fmtYen(r.total)}</td>` +
    `<td style="${tdR}">約 ${fmtYen(r.monthly)}</td></tr>`
  ).join("\n      ");

  return `
  <section style="margin-top:36px;padding:16px;background:#f9fafb;border-radius:10px;border:1px solid #e5e7eb;">
    <h2>${cityName}の国民健康保険料の計算例（${buildFiscalYearLabel(publishYear)}）</h2>
    <p style="font-size:12px;color:#6b7280;margin:0 0 12px;">${cityName}の料率で、代表的な世帯モデルの年間保険料の目安を試算しました（収入は世帯主1人・40〜64歳の方は介護分を含む概算）。かんたん計算に同じ所得と年齢ごとの人数を入れると、この表と同じ条件で計算できます。</p>
    <div style="overflow-x:auto;">
      <table style="width:100%;border-collapse:collapse;font-size:12px;">
        <thead><tr><th style="${thStyle}">世帯モデル</th><th style="${thStyle}">年間保険料（概算）</th><th style="${thStyle}">月額目安</th></tr></thead>
        <tbody>
      ${body}
        </tbody>
      </table>
    </div>
  </section>`;
}

// ─────────────────────────────────────────────────────────────────
// 計算例 enrichment ①: R7→R8 料率変化（市固有コンテンツ＝SEO索引対策）
// ─────────────────────────────────────────────────────────────────

// 近隣比較・前年比較で同じ JSON を何度も読むためのキャッシュ
const _cityDataCache = new Map();
function loadCityDataCached(citySlug, publishYear) {
  const key = `${citySlug}:${publishYear}`;
  if (!_cityDataCache.has(key)) _cityDataCache.set(key, loadCityData(citySlug, publishYear));
  return _cityDataCache.get(key);
}

// 比較用の代表モデル（計算例の「夫婦2人」と同じ前提・介護分を含む）
const COMPARE_MODEL = MODEL_COUPLE;

function calcModelTotal(data, model = COMPARE_MODEL) {
  return calculateKokuho(modelInputs(model), data).total;
}

function sumRate(data)      { const r = data?.rate ?? {};      return (r.medical || 0) + (r.support || 0) + (r.care || 0); }
function sumPerCapita(data) { const p = data?.perCapita ?? {}; return (p.medical || 0) + (p.support || 0) + (p.care || 0); }

// 前年比較に使う R7 データ。meta.status が verified のものに限る。
// unverified の R7 には県標準保険料率（理論値）が入っているものがあり、
// 熊本県は 45 件すべてが県の令和7年度実税率一覧と一致しなかった（2026-09-29）。
function loadVerifiedPrevYear(citySlug) {
  const prev = loadCityDataCached(citySlug, 2025);
  return prev?.meta?.status === "verified" ? prev : null;
}

// R7→R8 の料率変化セクション。publishYear=2026 のページで、verified の 2025 データがある場合のみ生成。
function buildRateChangeSection(cityName, citySlug, data, publishYear) {
  if (publishYear !== 2026 || !data) return "";
  const prev = loadVerifiedPrevYear(citySlug);
  if (!prev) return "";

  const isStandard = data.meta?.lifecycle?.r8Stage === "standard_r8" || data.meta?.source?.type === "prefecture_standard";

  const r7Rate = sumRate(prev), r8Rate = sumRate(data);
  const r7Pc   = sumPerCapita(prev), r8Pc = sumPerCapita(data);
  const r7Total = calcModelTotal(prev), r8Total = calcModelTotal(data);

  const trend = (a, b, up = "上昇", down = "引き下げ", flat = "据え置き") =>
    b > a ? up : b < a ? down : flat;

  // 索引対策の核となる固有プローズ（「9.6%→9.87%に上昇」型）
  const rateSentence = r8Rate === r7Rate
    ? `${cityName}の国保の所得割率（医療分＋支援金分＋介護分の合計）は、令和7年度から${fmtRate(r8Rate)}で据え置きです。`
    : `${cityName}の国保の所得割率（医療分＋支援金分＋介護分の合計）は、令和7年度の${fmtRate(r7Rate)}から令和8年度は${fmtRate(r8Rate)}に${r8Rate > r7Rate ? "上昇" : "低下"}しました。`;
  const diffYen = r8Total - r7Total;
  const totalSentence = diffYen === 0
    ? `${COMPARE_MODEL.label}のモデル世帯では、年間保険料の目安は約${fmtYen(r8Total)}で前年度と同水準です。`
    : `${COMPARE_MODEL.label}のモデル世帯では、年間保険料の目安は約${fmtYen(r7Total)}→約${fmtYen(r8Total)}（${diffYen > 0 ? "＋" : "−"}${fmtYen(Math.abs(diffYen))}）となります。`;

  const standardCaveat = isStandard
    ? `<p style="font-size:11px;color:#6b7280;margin:8px 0 0;">※令和8年度の値は県の標準保険料率（参考値）に基づく比較です。市が決定する実際の料率とは異なる場合があります。</p>`
    : "";

  const thStyle = "padding:6px 10px;background:#f3f4f6;font-size:12px;font-weight:600;text-align:left;border:1px solid #e5e7eb;white-space:nowrap;";
  const tdStyle = "padding:6px 10px;font-size:12px;border:1px solid #e5e7eb;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;";
  const tdL     = "padding:6px 10px;font-size:12px;border:1px solid #e5e7eb;font-weight:600;";

  const row = (label, a, b, fmt) =>
    `<tr><td style="${tdL}">${label}</td><td style="${tdStyle}">${fmt(a)}</td><td style="${tdStyle}">${fmt(b)}</td>` +
    `<td style="${tdStyle}">${b === a ? "→ 据え置き" : (b > a ? "↑ 上昇" : "↓ 低下")}</td></tr>`;

  return `
  <section style="margin-top:36px;padding:16px;background:#f9fafb;border-radius:10px;border:1px solid #e5e7eb;">
    <h2>${cityName}の国保料率の推移（令和7年度→令和8年度）</h2>
    <p style="font-size:12px;color:#4b5563;line-height:1.8;margin:0 0 12px;">${rateSentence}${totalSentence}</p>
    <div style="overflow-x:auto;">
      <table style="width:100%;border-collapse:collapse;font-size:12px;">
        <thead><tr><th style="${thStyle}">項目</th><th style="${thStyle}">令和7年度</th><th style="${thStyle}">令和8年度</th><th style="${thStyle}">増減</th></tr></thead>
        <tbody>
      ${row("所得割率（合計）", r7Rate, r8Rate, fmtRate)}
      ${row("均等割額（合計・1人あたり）", r7Pc, r8Pc, fmtYen)}
      ${row(`モデル世帯の年間保険料（${COMPARE_MODEL.label}）`, r7Total, r8Total, n => "約 " + fmtYen(n))}
        </tbody>
      </table>
    </div>${standardCaveat}
  </section>`;
}

// ─────────────────────────────────────────────────────────────────
// 計算例 enrichment ②: 近隣自治体比較（市固有コンテンツ＝SEO索引対策）
// ─────────────────────────────────────────────────────────────────

// 同一都道府県内で cityCode が近い順に最大5自治体を選ぶ
function pickNeighbors(self, municipalities, count = 5) {
  const selfCode = parseInt(self.cityCode, 10);
  return municipalities
    .filter(m => m.prefecture === self.prefecture && m.citySlug !== self.citySlug && m.cityCode)
    .sort((a, b) => Math.abs(parseInt(a.cityCode, 10) - selfCode) - Math.abs(parseInt(b.cityCode, 10) - selfCode))
    .slice(0, count);
}

function buildNeighborCompareSection(self, data, publishYear, municipalities) {
  if (!data || !self.cityCode) return "";
  const neighbors = pickNeighbors(self, municipalities);
  if (neighbors.length === 0) return "";

  const selfTotal = calcModelTotal(data);
  const rows = [];
  for (const n of neighbors) {
    const ny = n.publishYear?.kokuho ?? 2025;
    const nd = loadCityDataCached(n.citySlug, ny);
    if (!nd) continue;
    rows.push({ name: n.cityName, year: ny, total: calcModelTotal(nd), diff: calcModelTotal(nd) - selfTotal });
  }
  if (rows.length < 2) return "";

  const thStyle = "padding:6px 10px;background:#f3f4f6;font-size:12px;font-weight:600;text-align:left;border:1px solid #e5e7eb;white-space:nowrap;";
  const tdStyle = "padding:6px 10px;font-size:12px;border:1px solid #e5e7eb;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;";
  const tdL     = "padding:6px 10px;font-size:12px;border:1px solid #e5e7eb;";

  const selfRow =
    `<tr style="background:var(--tint);"><td style="${tdL}font-weight:700;">${self.cityName}（このページ）</td>` +
    `<td style="${tdStyle}font-weight:700;">約 ${fmtYen(selfTotal)}</td><td style="${tdStyle}">—</td></tr>`;
  const body = rows.map(r =>
    `<tr><td style="${tdL}">${r.name}</td><td style="${tdStyle}">約 ${fmtYen(r.total)}</td>` +
    `<td style="${tdStyle}">${r.diff === 0 ? "同額" : (r.diff > 0 ? "＋" : "−") + fmtYen(Math.abs(r.diff))}</td></tr>`
  ).join("\n      ");

  const cheaper = rows.filter(r => r.diff > 0).length;
  const position =
    cheaper === rows.length ? `近隣${rows.length}自治体のいずれと比べても低い水準です` :
    cheaper === 0           ? `近隣${rows.length}自治体と比べると高めの水準です` :
                              `近隣${rows.length}自治体のうち${cheaper}自治体より低い水準です`;
  const prose = `${COMPARE_MODEL.label}のモデル世帯で比較すると、${self.cityName}の年間保険料の目安は約${fmtYen(selfTotal)}で、${position}。国民健康保険料は自治体ごとに料率が異なるため、同じ収入・世帯構成でも金額に差が出ます。`;

  return `
  <section style="margin-top:36px;padding:16px;background:#f9fafb;border-radius:10px;border:1px solid #e5e7eb;">
    <h2>${self.cityName}と近隣自治体の国保料比較</h2>
    <p style="font-size:12px;color:#4b5563;line-height:1.8;margin:0 0 12px;">${prose}</p>
    <div style="overflow-x:auto;">
      <table style="width:100%;border-collapse:collapse;font-size:12px;">
        <thead><tr><th style="${thStyle}">自治体</th><th style="${thStyle}">年間保険料（概算）</th><th style="${thStyle}">${self.cityName}との差</th></tr></thead>
        <tbody>
      ${selfRow}
      ${body}
        </tbody>
      </table>
    </div>
    <p style="font-size:11px;color:#6b7280;margin:8px 0 0;">※各自治体の公開年度の料率（令和7年度または令和8年度）に基づく概算です。減免・軽減の適用条件は自治体により異なります。</p>
  </section>`;
}

// ─────────────────────────────────────────────────────────────────
// 計算例 enrichment ③: 個別Q&A（市固有の数字入り＋FAQPage構造化データ）
// ─────────────────────────────────────────────────────────────────

function buildFaq(cityName, citySlug, data, publishYear, regEntry, municipalities) {
  if (!data) return { html: "", entity: null };
  const fy = buildFiscalYearLabel(publishYear);
  const qa = [];

  // Q1: いくら？（計算例の数字を引用）
  const exSingle = calcModelTotal(data, MODEL_SINGLE);
  const exFamily = calcModelTotal(data, MODEL_FAMILY);
  qa.push({
    q: `${cityName}の国民健康保険料はいくらですか？`,
    a: `${cityName}の${fy}の国民健康保険料は前年の所得と世帯人数で決まります。目安として、40代の単身・年収300万円なら年間約${fmtYen(exSingle)}（月約${fmtYen(Math.round(exSingle / 12))}）、40代の夫婦＋小中学生の子ども2人・年収600万円なら年間約${fmtYen(exFamily)}です（介護分を含む）。このページの計算機で、ご自身の所得・世帯人数に応じた金額を無料で試算できます。`,
  });

  // Q2: 前年から上がった？（publishYear=2026 かつ verified の R7データがある場合のみ）
  if (publishYear === 2026) {
    const prev = loadVerifiedPrevYear(citySlug);
    if (prev) {
      const r7 = calcModelTotal(prev), r8 = calcModelTotal(data);
      const diff = r8 - r7;
      const trend = diff > 0 ? `上がりました。年間で約${fmtYen(Math.abs(diff))}の増加` : diff < 0 ? `下がりました。年間で約${fmtYen(Math.abs(diff))}の減少` : `ほぼ横ばいです`;
      qa.push({
        q: `${cityName}の国保料は令和8年度に上がりましたか？`,
        a: `${COMPARE_MODEL.label}のモデル世帯で比較すると、令和7年度の約${fmtYen(r7)}から令和8年度は約${fmtYen(r8)}となり、${trend}（概算）です。所得割率の合計は${fmtRate(sumRate(prev))}→${fmtRate(sumRate(data))}です。`,
      });
    }
  }

  // Q3: 近隣と比べて高い？
  if (regEntry && municipalities && regEntry.cityCode) {
    const neighbors = pickNeighbors(regEntry, municipalities, 5);
    const rows = [];
    const selfTotal = calcModelTotal(data);
    for (const n of neighbors) {
      const nd = loadCityDataCached(n.citySlug, n.publishYear?.kokuho ?? 2025);
      if (nd) rows.push({ name: n.cityName, total: calcModelTotal(nd) });
    }
    if (rows.length >= 2) {
      const cheaper = rows.filter(r => r.total > selfTotal).length;
      const pos = cheaper === rows.length ? "低い水準" : cheaper === 0 ? "高めの水準" : "中間的な水準";
      qa.push({
        q: `${cityName}の国保料は近隣の自治体と比べて高いですか？`,
        a: `${COMPARE_MODEL.label}のモデル世帯では${cityName}は年間約${fmtYen(selfTotal)}で、近隣${rows.length}自治体（${rows.map(r => r.name).join("・")}）と比べると${pos}です。国民健康保険は自治体ごとに料率が異なるため、同じ収入でも金額に差が出ます。`,
      });
    }
  }

  // Q4: 賦課限度額
  const caps = data.caps ?? {};
  if (caps.medical) {
    const capTotal = (caps.medical || 0) + (caps.support || 0) + (caps.care || 0) + (caps.childcare || 0);
    qa.push({
      q: `${cityName}の国保料の上限（賦課限度額）はいくらですか？`,
      a: `${fy}の${cityName}の賦課限度額は、医療分${fmtMan(caps.medical)}・後期高齢者支援金分${fmtMan(caps.support || 0)}${caps.care ? `・介護分${fmtMan(caps.care)}` : ""}${caps.childcare ? `・子ども・子育て支援金分${fmtMan(caps.childcare)}` : ""}で、合計${fmtMan(capTotal)}です。どれだけ所得が多くてもこの金額を超えることはありません。`,
    });
  }

  // Q5: 40歳になると上がる？
  if (data.rate?.care || data.perCapita?.care) {
    qa.push({
      q: `40歳になると${cityName}の国保料は上がりますか？`,
      a: `はい。40〜64歳の加入者には介護分（介護納付金分）が加わります。${cityName}の${fy}の介護分は所得割${fmtRate(data.rate?.care || 0)}・均等割${fmtYen(data.perCapita?.care || 0)}${data.household?.care ? `・平等割${fmtYen(data.household.care)}` : ""}です。65歳になると介護分はなくなり、介護保険料として別に納めます。`,
    });
  }

  if (qa.length === 0) return { html: "", entity: null };

  const items = qa.map(x => `
    <details style="border:1px solid #e5e7eb;border-radius:8px;padding:10px 14px;margin-bottom:8px;background:#fff;">
      <summary style="font-size:13px;font-weight:700;color:#374151;cursor:pointer;">${x.q}</summary>
      <p style="font-size:12px;color:#4b5563;line-height:1.8;margin:8px 0 0;">${x.a}</p>
    </details>`).join("");

  const html = `
  <section style="margin-top:36px;padding:16px;background:#f9fafb;border-radius:10px;border:1px solid #e5e7eb;">
    <h2>${cityName}の国民健康保険料 よくある質問</h2>
    ${items}
  </section>`;

  const entity = {
    "@type": "FAQPage",
    "mainEntity": qa.map(x => ({
      "@type": "Question",
      "name": x.q,
      "acceptedAnswer": { "@type": "Answer", "text": x.a },
    })),
  };
  return { html, entity };
}

function fileHash(...filePaths) {
  const h = createHash("sha256");
  for (const p of filePaths) h.update(readFileSync(p));
  return h.digest("hex").slice(0, 8);
}
const CSS_V = fileHash(path.join(ROOT, "css", "common.css"));
const JS_V  = fileHash(
  path.join(ROOT, "js", "core", "shared", "ui-input.js"),
  path.join(ROOT, "js", "core", "kokuho.js"),
  path.join(ROOT, "js", "engine.js")
);

// 都道府県名 → スラグ
const PREF_SLUG = {
  "北海道":   "hokkaido",
  "青森県":   "aomori",
  "岩手県":   "iwate",
  "宮城県":   "miyagi",
  "秋田県":   "akita",
  "山形県":   "yamagata",
  "福島県":   "fukushima",
  "茨城県":   "ibaraki",
  "栃木県":   "tochigi",
  "群馬県":   "gunma",
  "埼玉県":   "saitama",
  "千葉県":   "chiba",
  "東京都":   "tokyo",
  "神奈川県": "kanagawa",
  "新潟県":   "niigata",
  "富山県":   "toyama",
  "石川県":   "ishikawa",
  "福井県":   "fukui",
  "山梨県":   "yamanashi",
  "長野県":   "nagano",
  "岐阜県":   "gifu",
  "静岡県":   "shizuoka",
  "愛知県":   "aichi",
  "三重県":   "mie",
  "滋賀県":   "shiga",
  "京都府":   "kyoto",
  "大阪府":   "osaka",
  "兵庫県":   "hyogo",
  "奈良県":   "nara",
  "和歌山県": "wakayama",
  "鳥取県":   "tottori",
  "島根県":   "shimane",
  "岡山県":   "okayama",
  "広島県":   "hiroshima",
  "山口県":   "yamaguchi",
  "徳島県":   "tokushima",
  "香川県":   "kagawa",
  "愛媛県":   "ehime",
  "高知県":   "kochi",
  "福岡県":   "fukuoka",
  "佐賀県":   "saga",
  "長崎県":   "nagasaki",
  "熊本県":   "kumamoto",
  "大分県":   "oita",
  "宮崎県":   "miyazaki",
  "鹿児島県": "kagoshima",
  "沖縄県":   "okinawa",
};

// ─────────────────────────────────────────────────────────────────
// SEO ヘルパー
// ─────────────────────────────────────────────────────────────────

function buildFiscalYearLabel(publishYear) {
  const reiwa = publishYear - 2018;  // 2025→令和7, 2026→令和8
  return `令和${reiwa}年度`;
}

function fmtRate(r) {
  return (r * 100).toFixed(2).replace(/\.?0+$/, "") + "%";
}

function fmtYen(n) {
  return Number(n).toLocaleString("ja-JP") + "円";
}

function fmtMan(n) {
  return Math.round(n / 10000) + "万円";
}

function loadCityData(citySlug, publishYear = 2025) {
  const p = path.join(ROOT, "data", "municipalities", citySlug, `kokuho-${publishYear}.json`);
  if (existsSync(p)) {
    try { return JSON.parse(readFileSync(p, "utf-8")); } catch (e) { console.warn(`⚠️  JSON parse error: ${p}\n   ${e.message}`); }
  }
  return null;
}

// 現行年度＝registry の publishYear.kokuho の最大値（S1-1 OPS-5・2026-11-09）。
// 旧実装は生成時の日付から会計年度を出していた（getFiscalYear）ため、データが同じでも 4 月 1 日を境に
// 出力（バッジ）が変わり、deploy.sh の「生成後に追跡ファイルの未コミット変更なし」要件と衝突した。
// 生成結果は入力データだけで決まるようにする。年度を進めるときは registry の publishYear を上げる。
const CURRENT_PUBLISH_YEAR = (() => {
  const ys = JSON.parse(readFileSync(REGISTRY, "utf-8")).municipalities
    .map((m) => m.publishYear?.kokuho).filter(Number.isInteger);
  if (ys.length === 0) throw new Error("registry に publishYear.kokuho が 1 件もありません");
  return Math.max(...ys);
})();

// fiscalYear → 表示文字列（例: 2026 → "令和8年度（2026年度）"）
function fmtFY(fy) {
  return `令和${fy - 2018}年度（${fy}年度）`;
}

// 表示できる（＝許可ホストの）出典URLを1本選ぶ。無ければ null。
// buildTrustBadge と buildProvenance が同じ判定を使うために切り出した。
// 分けておかないと「バッジは ✓ なのに根拠節が出ない」ずれが起きる（2026-09-09 実測: 深川市・松野町・津和野町）。
function pickPublicSourceUrl(data) {
  const src = data?.meta?.source ?? {};
  const lc = data?.meta?.lifecycle ?? {};
  const candidates = [src.url, ...(Array.isArray(lc.sourceUrls) ? lc.sourceUrls : [])];
  return candidates.find((u) => isPublicSourceUrl(u)) ?? null;
}

// 結果直下の免責＋確認済みバッジ（コンパクト版）
function buildTrustBadge(data, publishYear) {
  const currentFY = CURRENT_PUBLISH_YEAR;
  const disclaimer = `<span class="result-note__text">実際の保険料は各自治体の窓口でご確認ください。</span>`;

  if (!data) {
    return `
  <p class="result-note">${disclaimer}<span class="result-note__badge result-note__badge--inferred">ⓘ 参考計算（公式データ未収録）</span></p>`;
  }

  // 県標準保険料率（参考値）= standard_r8: バッジは出さない。
  // 同じ内容を結果直下の青枠カード（buildStandardNote / __STANDARD_NOTE__）で丁寧に表示するため、
  // 小バッジ＋免責行は重複になるので省略する。
  if (data.meta?.lifecycle?.r8Stage === "standard_r8" || data.meta?.source?.type === "prefecture_standard") {
    return "";
  }

  // 2026-08-27: status を publishYear より先に見る。
  // これが無いと、standard_r8 でありさえしなければ status=provisional でも
  // 「✓ 公式データ確認済み」が出てしまい、同じページの buildProvenance が書く
  // 「確定料率は Civic Rule Lab が確認作業中です」と正面から矛盾する。
  // 実測(2026-08-27): 山形県の最上地区広域連合4町村(金山/真室川/鮭川/戸沢)は
  // 令和7年度の料率を令和8年度の暫定値として採用している(meta.notes 明記・
  // confidence 0.55・source.title も「令和7年度」)のに ✓ が出ていた。
  // 「参考値」(=県の標準保険料率=理論値)と語を分けるため「暫定値」を使う。
  // 2026-08-30: 条例本文で全項目を照合したが、政令準拠で自治体裁量のない値
  // （軽減判定所得など）だけが例規集に未収録で条文確認できない、という状態が実在する。
  // 実測: 久山町・安芸太田町の条例がいずれも軽減判定 305,000/560,000 のまま
  //       （令和8年度の政令は 310,000/570,000。3月31日付専決処分の反映待ち）。
  // これを「暫定値」と呼ぶのは誤り（値は推定ではなく条例の実額）だが、
  // 「✓ 公式データ確認済み」に含めるのも誤り（全項目を一次資料で照合できていない）。
  // よって status は provisional のまま据え置き、専用の中間バッジを出す。
  // ★このバッジを使ってよいのは次を満たす場合だけ:
  //   (1) 料率・均等割・平等割・限度額・軽減規定の全項目を一次資料で照合済み
  //       （根拠は条例／広報PDF／県の公表資料のいずれでもよい。ただし出典として表示できること）
  //   (2) 未確認箇所が政令準拠で自治体裁量のない値に限られる
  //   (3) 改正の存在自体が別資料（議会会議録等）で裏付けられている
  if (data.meta?.lifecycle?.primarySourceVerified === true && data.meta?.status !== "verified") {
    return `
  <p class="result-note">${disclaimer}<span class="result-note__badge result-note__badge--ordinance">◐ ${fmtFY(publishYear)} 一次資料確認済み / 一部照合中</span></p>`;
  }

  if (data.meta?.status !== "verified") {
    return `
  <p class="result-note">${disclaimer}<span class="result-note__badge result-note__badge--inferred">ⓘ ${fmtFY(publishYear)} 暫定値 / 一次資料と照合中</span></p>`;
  }

  // ◔ 一次資料照合中: 値は一次資料（条例等）で照合済みだが、その一次資料が
  // ベンダー提供の例規集にしか無く、許可ホストでないため出典URLを掲載できない状態。
  // 例規集をベンダーに委託するのは自治体自身の公式な選択であり、小規模自治体ほど
  // 料率ページを持たない。ここを「未昇格」に留めると、その型の自治体が構造的に
  // 取り残される。よって r8Stage=verified_r8 は据え置き、表示だけを実態に合わせる。
  // 判定はデータのフラグでなく「表示できる出典があるか」から導出する。データ側に
  // 別フラグを持たせると、出典URLを差し替えたときに更新漏れでずれるため。
  // （2026-09-09 オーナー判断・対象は深川市・松野町・津和野町の3件）
  if (publishYear >= currentFY && !pickPublicSourceUrl(data)) {
    return `
  <p class="result-note">${disclaimer}<span class="result-note__badge result-note__badge--ordinance"><span style="display:inline-block;transform:scaleX(-1);">◔</span> ${fmtFY(publishYear)} 一次資料照合中</span></p>`;
  }

  if (publishYear >= currentFY) {
    return `
  <p class="result-note">${disclaimer}<span class="result-note__badge result-note__badge--verified">✓ ${fmtFY(publishYear)} 公式データ確認済み</span></p>`;
  }

  return `
  <p class="result-note">${disclaimer}<span class="result-note__badge result-note__badge--old">⚠ ${fmtFY(publishYear)} データ使用中 / 令和8年度は順次更新中</span></p>`;
}

// 県標準保険料率（参考値 = standard_r8）採用ページにのみ表示する青枠の注意書き。
// 計算結果直下（バッジの近く）に置く。verified / R7 ページでは空文字。
function buildStandardNote(data, cityName, prefecture) {
  const isStandard = data?.meta?.lifecycle?.r8Stage === "standard_r8" || data?.meta?.source?.type === "prefecture_standard";
  if (!isStandard) return "";
  return `
  <div class="standard-note" style="margin-top:16px;padding:14px 16px;background:var(--acc-bg);border:1px solid var(--acc-line);border-radius:12px;">
    <p style="margin:0 0 6px;font-size:15px;font-weight:700;color:var(--acc);">【ご注意】令和8年度の料率について</p>
    <p style="margin:0;font-size:13px;line-height:1.8;color:#374151;">このページの令和8年度の保険料率は、${prefecture}が公表した<strong>標準保険料率（参考値）</strong>です。${cityName}が実際に決定・告示する保険料率とは異なる場合があります。標準保険料率は、各市町村の法定外繰入等を行わない前提で県が算定した理論上の値です。確定した料率は${cityName}の公式案内をご確認ください。</p>
  </div>`;
}

// 都道府県の住民税補足（※と同列の小テキスト）
function buildPrefectureDesc(prefSlug, prefName, cityName) {
  const info = PREFECTURE_INFO[prefSlug];
  if (!info) return '';

  const body = `${cityName}は${prefName}の住民税が適用されています。${info.description.full}`;
  const sourceUrl = info.sourceUrl ?? null;
  const linkHtml  = sourceUrl && info.surcharge
    ? ` <a class="note-pref__link" href="${sourceUrl}" target="_blank" rel="noopener">${prefName}の住民税（公式）↗</a>`
    : '';

  return `
  <p class="note-pref"><span class="note-pref__label">${prefName}の住民税：</span><br>${body}${linkHtml}</p>`;
}

function buildMetaDesc(cityName, prefecture, data, isIncome, publishYear) {
  const fy = buildFiscalYearLabel(publishYear);
  if (!data) {
    return isIncome
      ? `${cityName}（${prefecture}）の${fy} 国民健康保険料を詳しく計算。未就学児・介護保険・給与年金も考慮した精密シミュレーション。`
      : `${cityName}（${prefecture}）の${fy} 国民健康保険料を無料で計算。世帯人数と所得を入力するだけで年間保険料の目安がわかります。`;
  }
  const r = data.rate?.medical ?? 0;
  const p = data.perCapita?.medical ?? 0;
  if (isIncome) {
    return `${cityName}（${prefecture}）の${fy} 国保料を詳しく計算。医療分所得割${fmtRate(r)}・均等割${fmtYen(p)}。未就学児・介護保険・給与年金も考慮した精密シミュレーション。`;
  }
  return `${cityName}（${prefecture}）の${fy} 国民健康保険料を無料で計算。医療分所得割${fmtRate(r)}・均等割${fmtYen(p)}。所得と世帯人数を入力するだけで年間保険料の目安がわかります。`;
}

function buildCanonicalUrl(prefSlug, citySlug, isIncome) {
  const base = `${BASE_URL}/${prefSlug}/${citySlug}/`;
  return isIncome ? `${base}income.html` : base;
}

function buildSelfUrl(prefSlug, citySlug, isIncome) {
  const base = `${BASE_URL}/${prefSlug}/${citySlug}/`;
  return isIncome ? `${base}income.html` : base;
}

function buildJsonLd(cityName, prefecture, prefSlug, citySlug, desc, isIncome, publishYear, extraEntities = []) {
  const pageUrl = buildSelfUrl(prefSlug, citySlug, isIncome);
  const fy = buildFiscalYearLabel(publishYear);
  const breadcrumb = {
    "@type": "BreadcrumbList",
    "itemListElement": [
      { "@type": "ListItem", "position": 1, "name": "国保計算ポータル", "item": BASE_URL + "/" },
      { "@type": "ListItem", "position": 2, "name": prefecture, "item": `${BASE_URL}/#${prefSlug}` },
      { "@type": "ListItem", "position": 3, "name": cityName, "item": `${BASE_URL}/${prefSlug}/${citySlug}/` },
    ],
  };
  const app = {
    "@type": "WebApplication",
    "name": `${cityName} 国民健康保険料計算ツール（${fy}）`,
    "description": desc,
    "url": pageUrl,
    "applicationCategory": "FinanceApplication",
    "operatingSystem": "Web",
    "inLanguage": "ja",
    "offers": { "@type": "Offer", "price": "0", "priceCurrency": "JPY" },
    "publisher": organization.ORGANIZATION_REF,
  };
  return JSON.stringify({ "@context": "https://schema.org", "@graph": [breadcrumb, app, ...extraEntities, organization.ORGANIZATION] });
}

function buildIntroText(cityName, prefecture, data, isIncome, publishYear) {
  const fy = buildFiscalYearLabel(publishYear);
  if (isIncome) {
    if (!data) {
      return `${cityName}（${prefecture}）の${fy} 国民健康保険料を詳しく計算できます。未就学児・介護保険対象者・給与年金所得者の人数も入力して、より正確な保険料を試算します。`;
    }
    const r = data.rate?.medical ?? 0;
    const p = data.perCapita?.medical ?? 0;
    return `${cityName}（${prefecture}）の${fy} 国民健康保険料を詳しく計算できます。医療分の所得割率は${fmtRate(r)}、均等割額は${fmtYen(p)}です。未就学児・介護保険対象者・給与年金所得者の人数も入力して、より正確な保険料を試算します。`;
  }
  if (!data) {
    return `${cityName}（${prefecture}）の${fy} 国民健康保険料を無料でシミュレーションできます。前年所得と世帯人数を入力するだけで年間保険料の目安を計算します。`;
  }
  const r = data.rate?.medical ?? 0;
  const p = data.perCapita?.medical ?? 0;
  return `${cityName}（${prefecture}）の${fy} 国民健康保険料を無料でシミュレーションできます。医療分の所得割率は${fmtRate(r)}、均等割額は${fmtYen(p)}です。前年所得と世帯人数を入力するだけで年間保険料の目安を計算します。`;
}

function buildRateTable(cityName, data, publishYear) {
  if (!data) return "";

  const rate = data.rate       ?? {};
  const pc   = data.perCapita  ?? {};
  const hh   = data.household  ?? {};
  const caps = data.caps       ?? {};
  const asset = data.assetLevy ?? null;

  // calc側（js/core/kokuho.js）と同じ優先順位: childcareLevy → 旧フラット childcare。
  // 旧フラットのみの自治体でも料率表に子育て行を表示する（表示と計算の不整合防止）
  const childcare   = data.childcareLevy ?? data.childcare ?? null;
  const hasHousehold = (hh.medical || 0) + (hh.support || 0) + (hh.care || 0) + (childcare?.household || 0) > 0;
  const hasAsset     = asset && ((asset.medical || 0) + (asset.support || 0) + (asset.care || 0) + (asset.childcare || 0)) > 0;

  // 子ども・子育て支援金分の均等割表示（18歳未満と18歳以上で異なる場合）
  const childcarePcLabel = childcare
    ? (childcare.perCapitaAdult !== undefined
        ? (childcare.perCapitaAdultScope === 'adults_only'
            ? `${fmtYen(childcare.perCapita)}（18歳未満・全額減額）/ 18歳以上 ${fmtYen(childcare.perCapitaAdult)}`
            : `${fmtYen(childcare.perCapita)}（18歳以上 +${fmtYen(childcare.perCapitaAdult)}）`)
        : fmtYen(childcare.perCapita))
    : null;

  const rows = [
    { label: "医療分",          r: rate.medical,  p: pc.medical,  h: hh.medical,  c: caps.medical,  a: asset?.medical },
    { label: "後期高齢者支援金分", r: rate.support, p: pc.support,  h: hh.support,  c: caps.support,  a: asset?.support },
    { label: "介護分（40〜64歳）", r: rate.care,   p: pc.care,     h: hh.care,     c: caps.care,     a: asset?.care },
    ...(childcare ? [{ label: "子ども・子育て支援金分", r: childcare.rate, pLabel: childcarePcLabel, h: childcare.household, c: childcare.cap ?? 30000, a: asset?.childcare }] : []),
  ];

  const thStyle = "padding:6px 10px;background:#f3f4f6;font-size:12px;font-weight:600;text-align:center;border:1px solid #e5e7eb;white-space:nowrap;";
  const tdStyle = "padding:6px 10px;font-size:12px;text-align:right;border:1px solid #e5e7eb;";
  const tdLStyle = "padding:6px 10px;font-size:12px;border:1px solid #e5e7eb;font-weight:600;";

  let headerCols = `<th style="${thStyle}">種別</th><th style="${thStyle}">所得割率</th><th style="${thStyle}">均等割額</th>`;
  if (hasHousehold) headerCols += `<th style="${thStyle}">平等割額</th>`;
  if (hasAsset)     headerCols += `<th style="${thStyle}">資産割率</th>`;
  headerCols += `<th style="${thStyle}">賦課限度額</th>`;

  const bodyRows = rows.map(row => {
    let cells = `<td style="${tdLStyle}">${row.label}</td>`;
    cells += `<td style="${tdStyle}">${row.r != null ? fmtRate(row.r) : "—"}</td>`;
    cells += `<td style="${tdStyle}">${row.pLabel ?? (row.p != null ? fmtYen(row.p) : "—")}</td>`;
    if (hasHousehold) cells += `<td style="${tdStyle}">${row.h != null ? fmtYen(row.h) : "—"}</td>`;
    if (hasAsset)     cells += `<td style="${tdStyle}">${row.a != null ? fmtRate(row.a) : "—"}</td>`;
    cells += `<td style="${tdStyle}">${row.c != null ? fmtMan(row.c) : "—"}</td>`;
    return `<tr>${cells}</tr>`;
  }).join("\n      ");

  return `
  <section style="margin-top:36px;padding:16px;background:#f9fafb;border-radius:10px;border:1px solid #e5e7eb;">
    <h2>${buildFiscalYearLabel(publishYear)} ${cityName}の国民健康保険料率</h2>
    <div style="overflow-x:auto;">
      <table style="width:100%;border-collapse:collapse;font-size:12px;">
        <thead><tr>${headerCols}</tr></thead>
        <tbody>
      ${bodyRows}
        </tbody>
      </table>
    </div>
  </section>`;
}

// ─────────────────────────────────────────────────────────────────
// 計算のしかた（S1 3-5・ui-rules §4-3）
// 結果の数字がどう出たかを、その自治体の値を埋め込んで短く示す。
// 値はすべて data（kokuho-{年度}.json）から取る。手書きの数値を置かない。
// 式の形は js/core/kokuho.js の calc と同じ順（所得割＋均等割＋平等割 → 軽減 → 限度額）。
// ─────────────────────────────────────────────────────────────────

// 1万円単位で割り切れる額は「43万円」、そうでなければ「305,000円」と書く（fmtMan の四捨五入で値を変えないため）
function fmtAmount(n) {
  const v = Number(n) || 0;
  return v % 10000 === 0 ? `${v / 10000}万円` : fmtYen(v);
}

function fmtRatioWari(r) {
  const v = Number(r) || 0;
  if (v >= 1) return "全額";
  return `${Math.round(v * 10)}割`;
}

function buildCalcMethod(cityName, data, publishYear) {
  if (!data) return "";

  const rate  = data.rate      ?? {};
  const pc    = data.perCapita ?? {};
  const hh    = data.household ?? {};
  const caps  = data.caps      ?? {};
  const asset = data.assetLevy ?? null;
  // 料率表（buildRateTable）と同じ優先順位・同じ既定値を使い、同じページ内で数字をずらさない
  const childcare = data.childcareLevy ?? data.childcare ?? null;
  const hasChildcare = !!childcare && ((childcare.rate || 0) + (childcare.perCapita || 0) + (childcare.perCapitaAdult || 0) + (childcare.household || 0)) > 0;
  const ded = data.basicDeduction;

  const li = [];

  // ① 所得割
  const incomeRates = [`医療分 ${fmtRate(rate.medical || 0)}`, `後期高齢者支援金分 ${fmtRate(rate.support || 0)}`];
  if (hasChildcare && childcare.rate) incomeRates.push(`子ども・子育て支援金分 ${fmtRate(childcare.rate)}`);
  li.push(
    `<li><b>所得割</b>：（加入者ごとの前年所得 − 基礎控除 ${fmtAmount(ded)}）× 率。率は ${incomeRates.join("・")}` +
    (rate.care ? `、40〜64歳の方は介護分 ${fmtRate(rate.care)} も加わります` : "") + `。</li>`
  );

  // ② 均等割
  const pcParts = [`医療分 ${fmtYen(pc.medical || 0)}`, `後期高齢者支援金分 ${fmtYen(pc.support || 0)}`];
  if (hasChildcare) {
    const adultAmt = childcare.perCapitaAdult !== undefined
      ? (childcare.perCapitaAdultScope === "adults_only" ? (childcare.perCapitaAdult || 0) : (childcare.perCapita || 0) + (childcare.perCapitaAdult || 0))
      : (childcare.perCapita || 0);
    if (adultAmt) pcParts.push(`子ども・子育て支援金分 ${fmtYen(adultAmt)}（18歳以上）`);
  }
  li.push(
    `<li><b>均等割</b>：加入者1人あたり ${pcParts.join("・")} × 人数` +
    (pc.care ? `。40〜64歳の方は1人 ${fmtYen(pc.care)}（介護分）も加わります` : "") + `。</li>`
  );

  // ③ 平等割（1世帯あたり。無い自治体は書かない）
  const hhParts = [];
  if (hh.medical) hhParts.push(`医療分 ${fmtYen(hh.medical)}`);
  if (hh.support) hhParts.push(`後期高齢者支援金分 ${fmtYen(hh.support)}`);
  if (hasChildcare && childcare.household) hhParts.push(`子ども・子育て支援金分 ${fmtYen(childcare.household)}`);
  if (hhParts.length || hh.care) {
    li.push(
      `<li><b>平等割</b>：1世帯あたり ${hhParts.join("・") || "—"}` +
      (hh.care ? `（40〜64歳の方がいる世帯は介護分 ${fmtYen(hh.care)} も）` : "") + `。</li>`
    );
  }

  // ④ 資産割（ある自治体だけ）
  if (asset && ((asset.medical || 0) + (asset.support || 0) + (asset.care || 0) + (asset.childcare || 0)) > 0) {
    const aParts = [];
    if (asset.medical)   aParts.push(`医療分 ${fmtRate(asset.medical)}`);
    if (asset.support)   aParts.push(`後期高齢者支援金分 ${fmtRate(asset.support)}`);
    if (asset.care)      aParts.push(`介護分 ${fmtRate(asset.care)}`);
    if (asset.childcare) aParts.push(`子ども・子育て支援金分 ${fmtRate(asset.childcare)}`);
    li.push(`<li><b>資産割</b>：固定資産税額 × ${aParts.join("・")}。</li>`);
  }

  // ⑤ 法定軽減（7割・5割・2割）
  const red = data.reduction ?? {};
  const st  = red.standards ?? {};
  const ratios = red.ratios ?? {};
  const spa = red.salaryPensionAdd || 0;
  const limitText = (s) => {
    if (!s) return null;
    let t = fmtAmount(s.base || 0);
    if (s.perPersonAdd) t += `＋${fmtAmount(s.perPersonAdd)}×加入者数`;
    if (spa) t += `＋${fmtAmount(spa)}×（給与・年金の所得がある人数−1）`;
    return t;
  };
  const tiers = [
    [st.sevenTenths, ratios.sevenTenths],
    [st.fiveTenths,  ratios.fiveTenths],
    [st.twoTenths,   ratios.twoTenths],
  ].filter(([s, r]) => s && r);
  if (tiers.length) {
    li.push(
      `<li><b>法定軽減</b>：世帯の所得の合計が次の額以下なら、均等割と平等割を減らします。` +
      tiers.map(([s, r]) => `${fmtRatioWari(r)}軽減＝${limitText(s)}`).join("、") + `。</li>`
    );
  }

  // ⑥ 未就学児
  const pre = data.preschoolReduction ?? null;
  if (pre?.enabled && (pre.medicalPerCapitaRate || pre.supportPerCapitaRate)) {
    li.push(
      `<li><b>未就学児</b>：医療分・後期高齢者支援金分の均等割を${fmtRatioWari(pre.medicalPerCapitaRate || pre.supportPerCapitaRate)}軽減します（法定軽減の後の額に対して）。</li>`
    );
  }

  // ⑥' 学齢児（自治体独自の軽減。ある自治体だけ）
  const sch = data.schoolReduction ?? null;
  if (sch?.enabled && (sch.medicalPerCapitaRate || sch.supportPerCapitaRate)) {
    li.push(
      `<li><b>就学児（${escapeHtml(cityName)}独自）</b>：未就学児を除く18歳未満の方の医療分・後期高齢者支援金分の均等割を${fmtRatioWari(sch.medicalPerCapitaRate || sch.supportPerCapitaRate)}軽減します（法定軽減の後の額に対して）。</li>`
    );
  }

  // ⑦ 18歳未満の子ども・子育て支援金分
  if (hasChildcare) {
    li.push(`<li><b>18歳未満</b>：子ども・子育て支援金分の均等割は全額軽減（0円）です。</li>`);
  }

  // ⑧ 賦課限度額
  const capParts = [`医療分 ${fmtMan(caps.medical || 0)}`, `後期高齢者支援金分 ${fmtMan(caps.support || 0)}`, `介護分 ${fmtMan(caps.care || 0)}`];
  if (hasChildcare) capParts.push(`子ども・子育て支援金分 ${fmtMan(childcare.cap ?? 30000)}`);
  li.push(`<li><b>賦課限度額</b>：区分ごとに合計し、${capParts.join("・")}を上限とします。年額の合計が保険料です。</li>`);

  return `
  <section class="calc-method" style="margin-top:36px;padding:16px;background:#f9fafb;border-radius:10px;border:1px solid #e5e7eb;">
    <h2>計算のしかた</h2>
    <ol style="margin:6px 0 0;padding-left:1.4em;font-size:13px;line-height:1.8;color:#374151;">
      ${li.join("\n      ")}
    </ol>
  </section>`;
}

// ─────────────────────────────────────────────────────────────────
// 来歴（L0）— この数値の根拠を静的HTMLで出す
//
// なぜ静的か: AIクローラー・検索クローラーは JS を実行しない。JS で描画した
// 出典は「読まれない出典」であり、来歴を出したことにならない（公開レイヤー設計 §1）。
//
// 出さない条件を明示的に持つ: 空の出典リンク／未検証を確認済みに見せる表記は、
// 出典が無いことより信頼を損なう（規範4のサイト版）。
// ─────────────────────────────────────────────────────────────────

// 出典として外部に見せてよいホスト（自治体・公的機関のみ）。
// ベンダー・民間サービスのURLは出さない（例規集ホスティング www1.g-reiki.net 等）。
const PROVENANCE_HOST_PATTERNS = [
  /\.lg\.jp$/,                                                   // 標準の自治体ドメイン
  /\.go\.jp$/,                                                   // 国
  /(^|\.)pref\.[a-z0-9-]+\.jp$/,                                 // www.pref.aichi.jp 等（旧型）
  /(^|\.)(city|town|vill|village)\.[a-z0-9-]+\.[a-z0-9-]+\.jp$/, // www.city.abiko.chiba.jp 等（旧型）
  /(^|\.)(city|town|vill|village)\.[a-z0-9-]+\.jp$/,             // www.city.nagoya.jp 等（政令市の旧型）
];

// 上のパターンには当たらないが、公的機関であることを個別に確認した独自ドメイン。
// ★追加はオーナー判断で行うこと。民間・ベンダードメインを入れない。
const PROVENANCE_HOST_EXTRA = new Set([
  "www.tokyo23city-kuchokai.jp", // 特別区長会（23区統一保険料率の公表主体）
  "www.nishi.or.jp",             // 西宮市
  "hyugacity.jp",                // 日向市
  "www.hyugacity.jp",            // 日向市（www 付き）。2026-08-25 PR#422 で出典URLを www 付きへ是正した際、
                                 // 許可ホストが旧ホスト名だけだったため出典が弾かれ、来歴節が丸ごと消えた（2026-08-26 実測・回帰）
  "www.city-kirishima.jp",       // 霧島市
  "www.sazacho-nagasaki.jp",     // 佐々町
  "www.shinhidaka-hokkaido.jp",  // 新ひだか町
  "www.joho.tagawa.fukuoka.jp",  // 田川市
  "www.town-kawasaki.com",       // 川崎町（福岡県）— 2026-08-07 オーナーが実画面で公式と確認
  // 2026-08-27 追加: R8昇格147件の出典ホストを許可リストへ機械照合したところ、
  // 下記9ホストが未登録で、昇格すると来歴節が丸ごと消えることが判明した（日向市の回帰と同型）。
  // いずれもトップページを実取得し、著作権表示・所在地から当該団体の公式サイトであることを確認済み。
  "taisetsu-kouiki.jp",          // 大雪地区広域連合（東川町・美瑛町・東神楽町の国保の保険者）
  "www.kesennuma.miyagi.jp",     // 気仙沼市
  "www.kuriharacity.jp",         // 栗原市
  "www.tomiya-city.miyagi.jp",   // 富谷市
  "www.akitakata.jp",            // 安芸高田市
  "www.jinsekigun.jp",           // 神石高原町
  "www.akiota.jp",               // 安芸太田町
  // 2026-09-05 追加: 湯沢市（秋田県）の公式ドメイン。lg.jp でないため PROVENANCE_HOST_PATTERNS に当たらない。
  //   トップページで 法人番号1000020052078・〒012-8501 秋田県湯沢市佐竹町1番1号・copyright Yuzawa City を確認。
  "www.city-yuzawa.jp",          // 湯沢市
  // 2026-09-07 追加: 独自ドメインで公式サイトを運営する4自治体。GOVERNANCE §E-2 の基準で
  //   オーナーが目視確認のうえ許可（法人番号が無い場合も、例規集の自ドメイン掲載・選管告示の収録・
  //   県公式サイトからのリンク等を実測で確認できれば公式出典とみなす）。
  "www.higashikagawa.jp",        // 東かがわ市（香川県）— 法人番号8000020372072・〒769-2792 東かがわ市湊1847番地1・
                                 //   Copyright (c) Higashikagawa City・市例規集/市議会/市長の部屋を自ドメインに掲載
  "www.city-yanai.jp",           // 柳井市（山口県）— 法人番号4000020352128・〒742-8714 柳井市南町一丁目10番2号・
                                 //   Copyright Yanai City・山口県の消防防災リンク集から当ドメインへリンク
  "www.kouratown.jp",            // 甲良町（滋賀県）— 法人番号の掲載は無い。〒522-0244 犬上郡甲良町在士353-1・
                                 //   Copyright Koura Town・例規集を自ドメインで掲載（内容現在 令和8年3月31日）・
                                 //   甲良町選挙管理委員会規程（選管告示第34号）等の選管例規を収録・
                                 //   滋賀県「県内の市町一覧」から当ドメインへリンク
  "www.townkamiita.jp",          // 上板町（徳島県）— 法人番号8000020364053・〒771-1392 板野郡上板町七條字経塚42番地・
                                 //   copyright Kamiita-Town・徳島県「徳島県の市町村一覧」から当ドメインへリンク
  // 2026-09-06 追加: 中津市（大分県）の公式ドメイン。lg.jp でないため PROVENANCE_HOST_PATTERNS に当たらない。
  //   トップページで 法人番号2000020442038・〒871-8501・copyright Nakatsu City を確認。
  "www.city-nakatsu.jp",         // 中津市
  // 2026-09-06 追加: 豊後大野市（大分県）の公式ドメイン。lg.jp でないため PROVENANCE_HOST_PATTERNS に当たらない。
  //   トップページで 法人番号4000020442127・〒879-7198 大分県豊後大野市三重町市場1200番地 を確認。
  "www.bungo-ohno.jp",           // 豊後大野市
  "www.akamura.net",             // 赤村（福岡県）
  "www.fuji-oyama.jp",           // 小山町（静岡県）
  // 2026-10-01 追加（オーナー承認）: 飯南町（島根県）の公式ドメイン。lg.jp でないため PROVENANCE_HOST_PATTERNS に当たらない。
  //   トップページで 法人番号6000020323861（団体コード32386＝registry の cityCode と一致）・〒690-3513 島根県飯石郡飯南町下赤名・
  //   Copyright Iinan town を確認。iinan.jp の NS は島根県（ns1/ns2.pref.shimane.jp）に委任、RILG の同町例規集リンクも同ドメイン。
  //   乗っ取りを示す語句は検出されなかった。
  "www.iinan.jp",                // 飯南町（島根県）
  // 2026-10-02 追加（オーナー承認）: 高千穂町（宮崎県）の公式ドメイン。town-takachiho.jp はハイフン付きで PROVENANCE_HOST_PATTERNS に当たらない。
  //   トップページで 〒882-1192 宮崎県西臼杵郡高千穂町大字三田井13 を確認、whois 登録者 Takachiho Town Office、
  //   NS は miyazakisc.miyazaki.jp（宮崎県の公共ネットワーク系）、RILG の同町例規集リンクも同ドメイン。乗っ取りを示す語句なし。
  "www.town-takachiho.jp",       // 高千穂町（宮崎県）
  // 2026-10-02 追加（オーナー承認）: 大台町（三重県）の公式ドメイン。
  //   トップページで 〒519-2404 三重県多気郡大台町佐原750番地・代表電話・Copyright (c) 2021 Odai Town を確認、
  //   whois 登録者 odai chou office。法人番号の掲載は無い。乗っ取りを示す語句なし。
  "www.odaitown.jp",             // 大台町（三重県）
  // 2026-11-22 追加（オーナー承認）: 北海道町村会 法務支援室の「例規集データベース」。道内の町村の例規集（条例本文）を収録する。
  //   町・村のページに当年度の税率表が無く、条例本文で値を確かめた町村の出典に使う（従来は町・村のページを出典に書いており、
  //   リンク先が公開している値を裏づけていなかった）。gr.jp（任意団体）で PROVENANCE_HOST_PATTERNS に当たらない。
  //   whois の組織名は「北海道町村会」（登録 1999/04/27）。親サイト www.h-chosonkai.gr.jp に 〒060-0004 札幌市中央区北4条西6丁目
  //   北海道自治会館6階・Copyright Hokkaido Association of Towns and Villages、同サイトの法務支援室ページから当データベースへリンク。
  //   泊村の公式サイトのトップも当データベース（choson_no=131）へリンクしている。乗っ取りを示す語句なし。
  //   ホスト直下（/）は 403 のため、定期確認は /~reikidb/ を見る（registry/provenance-host-watch.json の path）。
  "houmu.h-chosonkai.gr.jp",     // 北海道町村会 法務支援室（例規集データベース）
  // 2026-10-02 追加（オーナー承認）: 富岡町（福島県）の公式ドメイン。
  //   トップページで 〒979-1192 福島県双葉郡富岡町大字本岡字王塚622番地の1・© Tomioka Town・法人番号1000020075434
  //   （団体コード 07543＝registry の cityCode と一致）を確認。JPRS の登録者は Information Network Fukushima co.,Ltd.（町ではない）。乗っ取りを示す語句なし。
  "www.tomioka-town.jp",         // 富岡町（福島県）
  // 2026-10-02 追加（オーナー承認）: 葛尾村（福島県）の公式ドメイン。
  //   トップページで 〒979-1602 福島県双葉郡葛尾村大字落合字落合16・© Katsurao village・法人番号8000020075485
  //   （団体コード 07548＝registry の cityCode と一致）を確認。乗っ取りを示す語句なし。
  "www.katsurao.org",            // 葛尾村（福島県）
  // 2026-10-02 追加（オーナー承認）: 新地町（福島県）の公式ドメイン。
  //   トップページで 〒979-2792 福島県相馬郡新地町谷地小屋字樋掛田30・Copyright © 2022 Town Shinchi Fukushima Japan を確認、
  //   JPRS の登録者 Shinchi-Town。法人番号の掲載は無い。乗っ取りを示す語句なし。
  "www.shinchi-town.jp",         // 新地町（福島県）
  // 2026-09-01 追加: 石川県のR8昇格作業で判明。宝達志水町は .lg.jp を持たず
  // （www.town.hodatsushimizu.lg.jp / hodatsushimizu.lg.jp / www.town.hodatsushimizu.ishikawa.jp
  // はいずれも接続不可・実測）、追加しないと同町の来歴節が丸ごと消える（日向市の回帰と同型）。
  // 石川県の施設案内（pref.ishikawa.lg.jp/shisetsu/09/0760.html）が本ドメインを町役場の
  // 公式サイトとして案内しており、サイト側の自己同定と代表電話も一致する。
  "www.hodatsushimizu.jp",       // 宝達志水町（石川県）
  // 2026-09-01 追加（オーナー承認）: 七ヶ浜町（宮城県）は独自ドメインが唯一の公式サイトで、
  // town.shichigahama.miyagi.jp は名前解決せず .lg.jp も存在しない（実測）。追加しないと
  // 同町の来歴節が丸ごと消える（日向市の回帰と同型）。トップページの町役場の所在地・
  // 代表電話・著作権表示を照合して一致を確認し、乗っ取りを示す語句は検出されなかった。
  "www.shichigahama.com",        // 七ヶ浜町（宮城県）
  // 2026-09-01 追加（オーナー承認・基準つき）: 留萌市（北海道）は独自ドメインが唯一の公式サイトで、
  // www.city.rumoi.hokkaido.jp / www.city.rumoi.lg.jp / city.rumoi.hokkaido.jp はいずれも名前解決しない（実測）。
  // トップページの市役所の所在地・法人番号・著作権表示を照合して一致を確認し、
  // 乗っ取りを示す語句は検出されなかった。
  "www.e-rumoi.jp",              // 留萌市（北海道）
  // 2026-09-01 追加（オーナー承認の基準による）: 紋別市（北海道）は独自ドメインが唯一の公式サイトで、
  // www.city.monbetsu.hokkaido.jp / www.city.monbetsu.lg.jp / www.city.mombetsu.lg.jp /
  // city.mombetsu.hokkaido.jp はいずれも名前解決しない（実測）。
  // トップページの市役所の所在地・代表電話・著作権表示を照合して一致を確認し、
  // 乗っ取りを示す語句は検出されなかった。
  "mombetsu.jp",                 // 紋別市（北海道）
  // 2026-09-02 追加（オーナー承認の基準による）: 北海道のR8昇格作業で判明した4町村。
  // いずれも独自ドメインが唯一の公式サイトで、.lg.jp / town|vill.{slug}.hokkaido.jp の各形は
  // 名前解決しない（2026-09-02 実測）。追加しないと該当自治体の来歴節が丸ごと消える
  // （日向市 PR#422 の回帰と同型）。トップページの自己同定はいずれも一致し、
  // 乗っ取りを示す語句は検出されなかった。
  // 中標津町: 所在地・代表電話・著作権表示が一致
  "www.nakashibetsu.jp",         // 中標津町（北海道）
  // 新冠町: 所在地・代表電話・著作権表示が一致
  "www.niikappu.jp",             // 新冠町（北海道）
  // 更別村: 所在地・代表電話・法人番号（cityCode と対応）・著作権表示が一致
  "www.sarabetsu.jp",            // 更別村（北海道）
  // 豊頃町: 所在地・代表電話・法人番号（cityCode と対応）・著作権表示が一致
  "www.toyokoro.jp",             // 豊頃町（北海道）
  // 2026-09-02 追加（オーナー承認の基準による）: 羅臼町（北海道）も独自ドメインが唯一の公式サイトで、
  // www.town.rausu.hokkaido.jp / www.town.rausu.lg.jp / town.rausu.hokkaido.jp / rausu.lg.jp /
  // www.rausu.jp / rausu.jp はいずれも名前解決しない（2026-09-02 実測）。
  // トップページの町役場の所在地・代表電話・著作権表示を照合して一致を確認し、
  // 乗っ取りを示す語句は検出されなかった。
  "www.rausu-town.jp",           // 羅臼町（北海道）
  // 2026-09-02 追加（オーナー承認の基準による）: 枝幸町（北海道）。
  // ★このドメインは江差町ではなく枝幸町のものである。両町とも読みが「えさし」で、
  // slug からホストを推定した探索器が江差町（citySlug: esashi / cityCode 01361）に
  // 誤って割り当てる事故を起こした。本ホストの所有者は枝幸町（esashi-hokkaido / 01514）。
  // トップページの町役場の所在地・代表電話・著作権表示が一致し、
  // 「江差」の語は0件（2026-09-02 実測）。
  // www.town.esashi.hokkaido.jp / www.town.esashi.lg.jp / town.esashi.hokkaido.jp /
  // esashi.lg.jp はいずれも名前解決しない。
  "www.esashi.jp",               // 枝幸町（北海道）※江差町ではない
  // 2026-09-07 追加: 北海道の市町村が使う独自ドメイン16件。
  //   北海道は町村の公式サイトが lg.jp / town.*.hokkaido.jp 型でない例が多く、未登録のままだと
  //   出典が弾かれて来歴節が丸ごと消える（日向市・湯沢市と同型）。オーナーの判断基準に従い、
  //   「法人番号が全国地方公共団体コードと一致する」か「役場の所在地・電話番号が一致する」ことを
  //   実測で確認したものだけを登録した。確認内容は各行の後ろに記す。
  //   法人番号は「検査数字1桁 + 000020 + 全国地方公共団体コード6桁」なので registry の cityCode と機械照合できる。
  //   ★上の枝幸町/江差町と同じ「読みが同じ別自治体」の取り違えを避けるため、住所は必ず郡名まで確認した。
  "www.shibetsutown.jp",         // 標津町（北海道）法人番号9000020016934 → 016934 = cityCode 01693
  "www.akkeshi-town.jp",         // 厚岸町（北海道）法人番号5000020016624 → 016624 = cityCode 01662
  "www.shintoku-town.jp",        // 新得町（北海道）法人番号8000020016357 → 016357 = cityCode 01635
  "www.samani.jp",               // 様似町（北海道）法人番号3000020016080 → 016080 = cityCode 01608
  "www.kamishihoro.jp",          // 上士幌町（北海道）法人番号9000020016331 → 016331 = cityCode 01633
  "www.town-kyogoku.jp",         // 京極町（北海道）法人番号3000020013994 → 013994 = cityCode 01399
  "www.townhamanaka.jp",         // 浜中町（北海道）〒088-1592 厚岸郡浜中町湯沸445番地・0153-62-2111・copyright HAMANAKA Town Office
  "www.hokkaido-esashi.jp",      // 江差町（北海道）〒043-8560 檜山郡江差町字中歌町193-1・0139-52-1020（枝幸町ではない）
  "www.maoi-net.jp",             // 長沼町（北海道）〒069-1392 夕張郡長沼町中央北1丁目1番1号・0123-88-2111・copyright Naganuma Town
  "www.shihoro.jp",              // 士幌町（北海道）〒080-1292 河東郡士幌町字士幌225番地・01564-5-2211
  "www.akaigawa.com",            // 赤井川村（北海道）〒046-0592 余市郡赤井川村字赤井川74番地2・0135-34-6211・copyright Akaigawa Village
  "rishiri-town.jp",             // 利尻町（北海道）〒097-0401 利尻郡利尻町沓形字緑町14番地1・0163-84-2345
  "www.teshiotown.hokkaido.jp",  // 天塩町（北海道）〒098-3398 天塩郡天塩町新栄通8丁目1466-113・01632-2-1001
  "www.memuro.net",              // 芽室町（北海道）〒082-8651・0155-62-2611・copyright memuro hokkaido.Japan
  "www.urahoro.jp",              // 浦幌町（北海道）十勝郡浦幌町字桜町15番地6・015-576-2111
  "engaru.jp",                   // 遠軽町（北海道）紋別郡遠軽町1条通北3丁目1番地1・copyright ENGARU TOWN
  // 2026-09-07 追加（オーナーが4サイトのトップページを目視して承認・GOVERNANCE §E-2）:
  //   長崎県のR8昇格作業で判明した4自治体。いずれも独自ドメインが唯一の公式サイトで、
  //   追加しないと該当自治体の来歴節が丸ごと消える（日向市 PR#422 の回帰と同型）。
  //   4件とも長崎県公式サイトの「県内市町」ページ（www.pref.nagasaki.jp/pages/page-31.html）が
  //   当該ドメインへ直リンクしていることを実測で確認した。
  "www.city-matsuura.jp",        // 松浦市（長崎県）法人番号3000020422088（市政情報ページ）・
                                 //   〒859-4598 松浦市志佐町里免365・0956-72-1111・© Matsuura City・
                                 //   選管/教委/監査/議会/農業委員会の事務局ページを自ドメインに掲載
  "webtown.nagayo.jp",           // 長与町（長崎県）法人番号5000020423076・〒851-2185 西彼杵郡長与町嬉里郷659-1・
                                 //   095-883-1111・Copyright Nagayo town・例規集を自ドメインで掲載
                                 //   （webtown.nagayo.jp/reiki/・内容現在 令和8年5月7日）・
                                 //   長与町選挙管理委員会規程／公職選挙法令執行規程等の選管例規を収録
  "www.kawatana.jp",             // 川棚町（長崎県）法人番号の掲載は無い。〒859-3692 東彼杵郡川棚町中組郷1518-1・
                                 //   0956-82-3131・© 2021 Kawatana Town・議会/監査/農業委員会/情報公開/入札を自ドメインに掲載。
                                 //   ★メールは town.kawatana.lg.jp でwebドメインと異なる（例規集も外部 g-reiki.net）
  // ★新上五島町は .net であり、他の追加ドメイン（すべて .jp）と性質が異なる。
  //   さらに town.shinkamigoto.lg.jp は lg.jp 側に生きた委任（NS k101ml01.town.shinkamigoto.lg.jp /
  //   glue 153.150.2.10）が残ったまま当該NSが応答せず SERVFAIL＝dangling delegation の状態にある
  //   （2026-09-07 実測）。町の実サイトは下記 .net のみ。
  //   ★注意: town.shinkamigoto.lg.jp は EXTRA に入れていないが、PROVENANCE_HOST_PATTERNS の
  //   /^(city|town|vill|village)\.[^.]+\.lg\.jp$/ 系の形に一致するため**自動で許可される**。
  //   許可リストは名前の形しか見ておらず到達性を保証しない。lg.jp 側が第三者に再委任された場合、
  //   出典URLに lg.jp 形を書けば公開ページから第三者コンテンツへリンクすることになる。
  //   防ぎ方はコード側ではなくデータ側＝この町の sourceUrls には .net だけを書くこと。
  "official.shinkamigoto.net",   // 新上五島町（長崎県）〒857-4495・0959-53-1111・© 2026 Shinkamigoto Town・
                                 //   教委/議会/監査/例規/広報/入札/情報公開へのリンクを自ドメインに掲載
  // 2026-09-12 追加: 長野県の4村。いずれも自治体系ドメインが使えず、村自身の広報誌・公文書を
  //   当該ドメインで配信していることを実測で確認した（詳細は registry/provenance-host-watch.json）。
  "www.minamiaiki.jp",           // 南相木村（長野県）〒384-1211・0267-78-2121。村の「国民健康保険税について」PDF を配信。
                                 //   ★vill.minamiaiki.nagano.jp は A を返すが 403 Forbidden で村サイトを配信していない
  "www.nebamura.jp",             // 根羽村（長野県）〒395-0701・0265-49-2111・Copyright (C) NEBA Village。
                                 //   村の広報誌「広報ねば」を配信（誌面の村役場住民課の電話とトップの電話が一致）
  "www.vill-shimojo.jp",         // 下條村（長野県）〒399-2101・0260-27-2311・Copyright c 2017 SHIMOJO VILLAGE。
                                 //   村の広報誌「広報志もじょう」を配信（令和8年度の村国保税率表を掲載）
  "www.vill-tenryu.jp",          // 天龍村（長野県）〒399-1201・0260-32-2001・Copyright (C)2002-2026 Village of Tenryu。
                                 //   村の広報誌「広報天龍」を配信（令和8年度の村国保税率表を掲載）
  "www.ikedamachi.net",          // 池田町（長野県）法人番号 9000020204811 が cityCode 20481 と対応。
                                 //   〒399-8696・町の「国民健康保険税について」に令和8年度の税率表を掲載し、
                                 //   町例規集（d1-law）へのリンクも自ドメインから張っている
  // 2026-09-13 追加: 長野県5市町村の独自ドメイン。#574 で verified_r8 になったが許可ホストに無く、
  //   本番ページが ◔「一次資料照合中」表示のままだった（TASKS X154-5）。5件とも自治体系ドメイン
  //   （city/town/vill.*.nagano.jp・*.lg.jp）が名前解決せず、独自ドメインが唯一の公式サイトである（実測）。
  "www.inacity.jp",              // 伊那市（長野県）法人番号 9000020202096 が cityCode 20209 と対応。
                                 //   〒396-8617 伊那市下新田3050番地・代表電話 0265-78-4111
  "www.minamimakimura.jp",       // 南牧村（長野県南佐久郡）法人番号 3000020203050 が cityCode 20305 と対応。
                                 //   〒384-1302 南佐久郡南牧村大字海ノ口1051番地・0267-96-2211
                                 //   ★群馬県南牧村（なんもくむら・cityCode 10384）と同名。法人番号で別と確認
  "www.town-kiso.com",           // 木曽町（長野県木曽郡）法人番号の掲載は無い。
                                 //   〒397-8588 木曽郡木曽町福島2326番地6・TEL 0264-22-3000・
                                 //   copyright 木曽町 Kiso Town を照合
  "www.koumi-town.jp",           // 小海町（長野県南佐久郡）法人番号の掲載は無い。
                                 //   〒384-1192 南佐久郡小海町大字豊里57番地1・0267-92-2525 を照合。
                                 //   町の広報誌「広報こうみ」を本ホストで配信（令和8年度の町国保税率表を掲載）
  "www.hirayamura.jp",           // 平谷村（長野県下伊那郡）法人番号の掲載は無い。
                                 //   〒395-0601 下伊那郡平谷村354番地・TEL 0265-48-2211・
                                 //   copyright 平谷村役場 を照合  // 2026-09-15 追加: 沖縄（PR #578）・岐阜（#580）・熊本（#581）の R8 昇格で判明した独自ドメイン9件。
  //   いずれも道県公式の市町村リンク集から当該ホストへリンクされていることを実取得で確認し、
  //   トップページの所在地・copyright を照合した（球磨村は法人番号でも照合）。旧型ドメインはすべて名前解決しない。
  //   根拠の全文は registry/provenance-host-watch.json の basis。追加はオーナー判断（TASKS X157-3 / X159-3 / X160-3）。
  "www.ubuyama-v.jp",            // 産山村（熊本県阿蘇郡） — 熊本県「リンク集（省庁、市町村）」（pref.kumamoto.jp/soshiki/1/51179.html）から本ホストへリンク
  "www.kumamura.com",            // 球磨村（熊本県球磨郡） — 法人番号 4000020435139 が cityCode 43513 と対応（広報記事ページのフッター）
  "reihoku-kumamoto.jp",         // 苓北町（熊本県天草郡） — 熊本県「リンク集（省庁、市町村）」から本ホストへリンク
  "www.town-ono.jp",             // 大野町（岐阜県揖斐郡） — 岐阜県「岐阜県の市町村一覧」（pref.gifu.lg.jp/page/6058.html）から本ホストへリンク
  "www.kawabe-gifu.jp",          // 川辺町（岐阜県加茂郡） — 岐阜県「岐阜県の市町村一覧」から本ホストへリンク
  "www.hichiso.jp",              // 七宗町（岐阜県加茂郡） — 岐阜県「岐阜県の市町村一覧」から本ホストへリンク
  "www.chatan.jp",               // 北谷町（沖縄県中頭郡） — 沖縄県「リンク集」（pref.okinawa.jp/about/1018107.html）から本ホストへリンク
  "www.iejima.org",              // 伊江村（沖縄県国頭郡） — 沖縄県「リンク集」から本ホスト（/ieson/）へリンク
  "www.nakijin.jp",              // 今帰仁村（沖縄県国頭郡） — 沖縄県「リンク集」から本ホストへリンク
  // 2026-10-19 追加（オーナー承認）: 中島村（福島県）の公式ドメイン。lg.jp でないため PROVENANCE_HOST_PATTERNS に当たらない。
  //   トップページ（title「中島村公式ホームページ」）で 〒961-0192 福島県西白河郡中島村大字滑津字中島西11番地の1（税務課ページの所在地と一致）を確認。
  //   whois 登録者名「中島村」（Nakajima Village）、NS は gmoregistry.net、www は stech-gisc.jp（CMS ベンダー）への CNAME。乗っ取りを示す語句なし。
  "www.vill-nakajima.jp",        // 中島村（福島県）
  // 2026-11-09 追加（オーナー承認「足してから PR」）: 後期高齢者医療・介護保険の広域連合と広域市町村圏組合（地方自治法上の特別地方公共団体）の公式ドメイン。
  //   S1 第2期で後期・介護ページに出典節を描くようにしたところ、下記が許可リスト外で「出典ページ未確認」表示になった。
  //   各トップページを 2026-11-09 に実取得し、題名・団体名・所在地（〒）・著作権表示・法人番号（掲載があるもの）を確認。
  "www.koukikourei-nagano.jp",   // 長野県後期高齢者医療広域連合 — 〒380-0935
  "www.tokyo-ikiiki.net",        // 東京都後期高齢者医療広域連合 — 〒102-0072・法人番号 4000020138584
  "www.saitama-koukikourei.org", // 埼玉県後期高齢者医療広域連合 — © 埼玉県後期高齢者医療広域連合
  "www.kouiki-chiba.jp",         // 千葉県後期高齢者医療広域連合 — 〒263-0016・Copyright 千葉県後期高齢者医療広域連合
  "www.kouikirengo-osaka.jp",    // 大阪府後期高齢者医療広域連合 — 〒540-0028・Copyright 大阪府後期高齢者医療広域連合
  "www.fukuoka-kouki.jp",        // 福岡県後期高齢者医療広域連合 — 〒812-0044・電話 092-651-3111
  "kouiki-kyoto.jp",             // 京都府後期高齢者医療広域連合 — 〒600-8411
  "www.aichi-kouiki.jp",         // 愛知県後期高齢者医療広域連合 — 〒461-0001・電話 0570-011-558
  "iryokouiki-hokkaido.jp",      // 北海道後期高齢者医療広域連合 — 〒060-0062
  "www.kouiki-okinawa.com",      // 沖縄県後期高齢者医療広域連合 — 〒904-1192・© 沖縄県後期高齢者医療広域連合
  "www.niigata-kouiki.jp",       // 新潟県後期高齢者医療広域連合 — 〒950-0965・電話 025-285-3221
  "www.miyazaki-kourei-kouiki.jp", // 宮崎県後期高齢者医療広域連合 — 〒880-0805
  "www.fukuoka-kaigo.jp",        // 福岡県介護保険広域連合 — 〒812-0044
  "www.okinawa-kouiki.jp",       // 沖縄県介護保険広域連合 — 〒904-0398・電話 098-911-7530
  "www.east-mikawa.jp",          // 東三河広域連合（介護保険者） — 〒440-0806・法人番号 7000020239330・電話 0532-35-6000
  "www.chitahokubu.or.jp",       // 知多北部広域連合（介護保険者） — 〒476-0003
  "www.shiribeshi-kouiki.jp",    // 後志広域連合（介護保険者） — 〒044-8588・法人番号 8000020018155
  "www.kisoji.com",              // 木曽広域連合（介護保険者） — 〒399-6101
  "www.kita-alps.omachi.nagano.jp", // 北アルプス広域連合（介護保険者） — 大町市ドメイン配下・団体名を確認
  "www.osato-k.jp",              // 大里広域市町村圏組合（介護保険者） — 〒360-0033・電話 048-501-1333
  // 2026-11-09 追加（同上・第 2 群）: 都道府県の後期高齢者医療広域連合と介護の広域連合。各トップページを実取得し題名・団体名・所在地を確認。
  "www.fukushima-kouiki.jp",     // 福島県後期高齢者医療広域連合 — 〒960-8043
  "www.kumamoto-kouikirengo.jp", // 熊本県後期高齢者医療広域連合 — 〒862-0911
  "www.kouiki-ibaraki.jp",       // 茨城県後期高齢者医療広域連合 — 題名で確認（所在地の自動抽出は不可）
  "www.kagoshima-kouiki.jp",     // 鹿児島県後期高齢者医療広域連合 — 〒890-0064
  "www.kouiki-hyogo.jp",         // 兵庫県後期高齢者医療広域連合 — 〒650-0021
  "www.aomori-kouikirengou.jp",  // 青森県後期高齢者医療広域連合 — 〒030-0801・法人番号 5000020028801
  "www.nara-kouiki.jp",          // 奈良県後期高齢者医療広域連合 — 〒634-0061。2026-12-07 ssl. から www. へ置換（オーナー判断）: ssl. の https が自己署名証明書を返し、http は nara-kouiki.jp へ 301 するため。whois 登録者＝同広域連合・奈良市公式（city.nara.lg.jp/soshiki/38/204494.html）からリンクあり
  "www.yamagata-kouiki.jp",      // 山形県後期高齢者医療広域連合 — 〒991-0041
  "www.shizuoka-ki.jp",          // 静岡県後期高齢者医療広域連合 — 〒420-0851
  "www.gunma-kouiki.jp",         // 群馬県後期高齢者医療広域連合 — 〒371-0854
  "www.kochi-kouiki.or.jp",      // 高知県後期高齢者医療広域連合 — 〒780-0850
  "iwate-kouiki.jp",             // 岩手県後期高齢者医療広域連合 — 題名で確認
  "kouiki-wakayama.jp",          // 和歌山県後期高齢者医療広域連合 — 〒640-8137
  "mie-kouiki.jp",               // 三重県後期高齢者医療広域連合 — 〒514-0003
  "www.yamanashi-iryoukouiki.jp", // 山梨県後期高齢者医療広域連合 — 〒400-8587
  "www.kouikirengo-tochigi.jp",  // 栃木県後期高齢者医療広域連合 — 題名で確認
  "akita-kouiki.jp",             // 秋田県後期高齢者医療広域連合 — 〒010-0951
  "www.koukikourei-tokushima.jp", // 徳島県後期高齢者医療広域連合 — 〒771-0135
  "www.kouiki-hiroshima.jp",     // 広島県後期高齢者医療広域連合 — 〒730-8626
  "www.nagasaki-kouiki.net",     // 長崎県後期高齢者医療広域連合 — 〒850-0875
  "www.ehime-kouiki.jp",         // 愛媛県後期高齢者医療広域連合 — 〒799-2430
  "yamaguchi-kouiki.jp",         // 山口県後期高齢者医療広域連合 — 〒753-0072・法人番号 4000020358703
  "www.shimane-kouiki.jp",       // 島根県後期高齢者医療広域連合 — 〒690-0887
  "www.shigakouiki.jp",          // 滋賀県後期高齢者医療広域連合 — 題名で確認
  "www.ishikawa-kouiki.jp",      // 石川県後期高齢者医療広域連合 — 〒920-0968
  "koureikouiki-tottori.jp",     // 鳥取県後期高齢者医療広域連合 — 題名で確認
  "oita-kouiki.jp",              // 大分県後期高齢者医療広域連合 — 〒870-0037・本文の「広域連合」表記で確認（題名は取得できず）
  "www.fukui-kouiki.or.jp",      // 福井県後期高齢者医療広域連合 — 〒910-0843
  "kagawa-kouiki.jp",            // 香川県後期高齢者医療広域連合 — 〒760-0066
  "www.toyama-iryou.jp",         // 富山県後期高齢者医療広域連合 — 〒939-2798
  "www.chugei-kouiki.jp",        // 中芸広域連合（介護保険者） — 〒781-6425
  "www.kuji-kouiki.jp",          // 久慈広域連合（介護保険者） — 〒028-0056
  "www.chubu.saga.saga.jp",      // 佐賀中部広域連合（介護保険者） — 題名で確認（メンテナンス中の表示）
  // 2026-11-25 追加（オーナー承認・TASKS X260）: 肝付町（鹿児島県）の公式ドメイン。§E-2 第2項の「自治体の独自ドメイン」、判断は第3項。
  //   トップページで 法人番号6000020464929（団体コード46492＝registry の cityCode と一致）・〒893-1207 鹿児島県肝属郡肝付町新富98・
  //   電話 0994-65-2511・Copyright © 2011 Kimotsuki Town を確認。whois 登録者 肝付町（Kimotsuki cho）。
  //   鹿児島県「県内市町村」リンク集（pref.kagoshima.jp/aa02/link/shichoson.html）から当ドメインへリンク。
  //   町議会・広報きもつき・電子入札のページを掲載。例規集は民間ホスト（d1-law）のため根拠に数えない。乗っ取りを示す語句なし。
  "kimotsuki-town.jp",           // 肝付町（鹿児島県）
  // 2026-12-11 追加（オーナー承認・目視済み）: 西目屋村（青森県）と上勝町（徳島県）の公式ドメイン。
  //   §E-2 第2項の「自治体の独自ドメイン」、判断は第3項（法人番号の掲載はどちらも無い）。確認日 2026-12-11。
  //   西目屋村（団体コード02343）: 〒036-1492 中津軽郡西目屋村大字田代字神田57番地・代表 0172-85-2111
  //     （青森県「青森県内の市町村選挙管理委員会の連絡先一覧」の郵便番号・所在地・電話と一致）。
  //     「個人情報・免責事項について」に「著作権は西目屋村にあります」。
  //     例規集を自ドメインで掲載（内容現在 令和8年9月18日）・西目屋村選挙管理委員会規程を収録。
  //     村議会・教育委員会・広報にしめや・情報公開のページを掲載。
  //     青森県「市町村ホームページ」（pref.aomori.lg.jp/soshiki/zaimu/shichoson/shichoson.html）と
  //     県選管の連絡先一覧（pref.aomori.lg.jp/soshiki/senkan/aomori-address.html）から当ドメインへリンク。
  //   上勝町（団体コード36302）: 〒771-4501 勝浦郡上勝町大字福原字下横峯3-1・(0885)46-0111・
  //     Copyright©2011 Kamikatsu Town・whois 登録者 上勝町（Kamikatsu Town Office）。
  //     例規集を自ドメインで掲載（内容現在 令和8年6月30日）・上勝町選挙管理委員会規程を収録。
  //     教育委員会のお知らせ・広報かみかつを掲載。
  //     徳島県「徳島県の市町村一覧」（pref.tokushima.lg.jp/kenseijoho/kanrennochiiki/shichouson/）から当ドメインへリンク。
  "www.nishimeya.jp",            // 西目屋村（青森県中津軽郡）
  "www.kamikatsu.jp",            // 上勝町（徳島県勝浦郡）
  // 保留（今回は追加しない）: www.saga-kouiki.jp（取得時「メンテナンス中」で団体名を確認できず。佐賀県後期高齢者医療広域連合と推定・60 ページ）
  // 保留（今回は追加しない）: www.urugi.jp（売木村の独自ドメイン。自治体ドメインは §E-2 のオーナー目視が要る）、
  //   shinagawa.kaigoweb.jp（品川区の介護情報サイト。運営主体がベンダーか区か未確認）
]);

// 判定できなかったホストは黙って捨てず、生成ログに出して棚卸し対象にする。
const provenanceRejectedHosts = new Map();

function isPublicSourceUrl(u) {
  if (!u || typeof u !== "string") return false;
  let host;
  try {
    const parsed = new URL(u);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    host = parsed.hostname.toLowerCase();
  } catch { return false; }
  if (PROVENANCE_HOST_EXTRA.has(host)) return true;
  // 罠18(2026-08-26 日向市): 出典URLが www 有/無で変わると EXTRA の登録形と食い違い、
  // 許可されるべきホストが弾かれて来歴節が丸ごと消える。どちらの形で登録されていても通す。
  if (host.startsWith("www.") && PROVENANCE_HOST_EXTRA.has(host.slice(4))) return true;
  if (!host.startsWith("www.") && PROVENANCE_HOST_EXTRA.has("www." + host)) return true;
  if (PROVENANCE_HOST_PATTERNS.some((re) => re.test(host))) return true;
  provenanceRejectedHosts.set(host, (provenanceRejectedHosts.get(host) ?? 0) + 1);
  return false;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// publishedAt / verifiedAt は "2026-04-01" / "2026-03" / "2026" が実在する。
// 想定外の形式は日付として描画しない（勝手に補完しない）。
function fmtSourceDate(s) {
  if (!s || typeof s !== "string") return null;
  let m;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) return `${m[1]}年${Number(m[2])}月${Number(m[3])}日`;
  if ((m = /^(\d{4})-(\d{2})$/.exec(s)))          return `${m[1]}年${Number(m[2])}月`;
  if ((m = /^(\d{4})$/.exec(s)))                  return `${m[1]}年`;
  return null;
}

// pos: "after_table"（既定・料率表の後）| "below_result"（計算結果の直下）。M6 の A/B で切り替える。
// 節には data-prov-pos / data-prov-state を付け、ページ内の計測スクリプトがそのまま送る（値は送らない）。
function buildProvenance(data, cityName, prefecture, publishYear, pos = "after_table") {
  if (!data) return "";

  const src = data.meta?.source ?? {};
  const lc  = data.meta?.lifecycle ?? {};
  const isStandard = lc.r8Stage === "standard_r8" || src.type === "prefecture_standard";

  // source.url を主、無ければ lifecycle.sourceUrls の先頭の「公的な」URL を補助に使う。
  // （秦野市のように status=verified でも source.url が空のデータが実在する）
  const url = pickPublicSourceUrl(data);
  const title = typeof src.title === "string" ? src.title.trim() : "";

  // 2026-11-09（S1 3-4・FG-03/ID-08）: 許可ホストの出典URLが無くても節は落とさない。
  // 旧実装はここで return "" しており、例規集ベンダー等のホストを出典にする 14 自治体で
  // 「最終確認日・確認状態」まで丸ごと消えていた（読者は確かめる手段も、確認状態も得られない）。
  // 空リンクを出さない原則は保つ: リンクは描かず、出典名と「直接リンクは省略」を文字で書く。
  // 許可リストにホストを足すかどうかはオーナー判断（ここでは判断しない）。
  const rawCandidates = [src.url, ...(Array.isArray(lc.sourceUrls) ? lc.sourceUrls : [])]
    .filter((u) => typeof u === "string" && u.trim());
  if (!url && !title && rawCandidates.length === 0) return "";

  const publishedAt = fmtSourceDate(src.publishedAt);
  const linkText = escapeHtml(title || "公式ページ");
  const pStyle = "margin:0 0 4px;font-size:12px;line-height:1.9;color:#4b5563;";
  const lines = [];

  // 計測用の状態ラベル（下の書き分けと同じ条件。文言を変えてもここは変えない）
  const provState = isStandard ? "standard"
    : (data.meta?.status === "verified" && fmtSourceDate(lc.verifiedAt)) ? "verified"
    : lc.primarySourceVerified === true ? "primary"
    : "pending";

  if (url) {
    lines.push(
      `<p style="${pStyle}">出典: <a href="${escapeHtml(url)}" target="_blank" rel="noopener">${linkText} ↗</a>` +
      (publishedAt ? `（公表: ${publishedAt}）` : "") + `</p>`
    );
  } else {
    // URL はあるが許可ホスト外 → 「未確認ホスト」。URL 自体がデータに無い → 「出典URL未登録」。
    const why = rawCandidates.length > 0
      ? "出典ページ（未確認ホストのため直接リンクは省略）"
      : "出典ページ（URL未登録）";
    lines.push(
      `<p style="${pStyle}">出典: ${title ? escapeHtml(title) + " — " : ""}${why}` +
      (publishedAt ? `（公表: ${publishedAt}）` : "") + `</p>`
    );
  }

  // 確認状態は data の実態どおりに書き分ける。verified でないものを確認済みに見せない。
  const verifiedAt = fmtSourceDate(lc.verifiedAt);
  if (isStandard) {
    lines.push(
      `<p style="margin:0;font-size:12px;line-height:1.9;color:#4b5563;">` +
      `この料率は${escapeHtml(prefecture)}が公表した標準保険料率（参考値）です。` +
      `${escapeHtml(cityName)}が告示する確定料率は Civic Rule Lab が確認作業中です。</p>`
    );
  } else if (data.meta?.status === "verified" && verifiedAt) {
    lines.push(
      `<p style="margin:0;font-size:12px;line-height:1.9;color:#4b5563;">` +
      `最終確認: ${verifiedAt} — Civic Rule Lab が上記の一次資料と照合しました。` +
      // 2026-11-15（オーナー決定・TASKS X255-2）: 出典リンクを載せられないページはバッジが「◔ 一次資料照合中」になる
      //   （buildTrustBadge。2026-09-09 の定義）。同じページの「照合しました」と食い違って見えるので、理由を書く。
      (!url && publishYear >= CURRENT_PUBLISH_YEAR
        ? (rawCandidates.length > 0
            ? "出典ページの掲載元を確認中のため、表示は「一次資料照合中」としています。"
            : "出典ページの URL を確認中のため、表示は「一次資料照合中」としています。")
        : "") +
      `</p>`
    );
  } else if (lc.primarySourceVerified === true) {
    // ◐ バッジと対になる説明。バッジは短く誤読されないことを優先し、
    // 「何を何で確認し、何が残っているか」はこちらに書く（主語を補える文脈があるため）。
    // 根拠の種類（条例／広報PDF／県の公表資料）は自治体ごとに異なるので、
    // 生成側は種類を書かず、具体は reflectionPendingNote に持たせる。
    const psAt = fmtSourceDate(lc.primarySourceVerifiedAt);
    lines.push(
      `<p style="margin:0;font-size:12px;line-height:1.9;color:#4b5563;">` +
      (psAt ? `最終確認: ${psAt} — ` : "") +
      `Civic Rule Lab が上記の一次資料と照合しました。` +
      (typeof lc.reflectionPendingNote === "string" && lc.reflectionPendingNote.trim()
        ? escapeHtml(lc.reflectionPendingNote.trim())
        : "") +
      `</p>`
    );
  } else {
    lines.push(
      `<p style="margin:0;font-size:12px;line-height:1.9;color:#4b5563;">` +
      `${escapeHtml(buildFiscalYearLabel(publishYear))}の確定料率は Civic Rule Lab が確認作業中です。` +
      `上記の出典で最新の内容をご確認ください。</p>`
    );
  }

  return `
  <section class="provenance" data-prov-pos="${pos}" data-prov-state="${provState}"${url ? "" : ' data-prov-link="omitted"'} style="margin-top:${pos === "below_result" ? 16 : 36}px;padding:14px 16px;background:#f9fafb;border-radius:10px;border:1px solid #e5e7eb;">
    <h2>この数値の根拠</h2>
    ${lines.join("\n    ")}
  </section>`;
}

// ─────────────────────────────────────────────────────────────────
// M6: 根拠節の配置（A/B）
//   PROVENANCE_AB 未設定 → 全件 "after_table"（現状）
//   PROVENANCE_AB=even   → cityCode 末尾が偶数の自治体を "below_result"
//   PROVENANCE_AB=odd    → 末尾が奇数の自治体を "below_result"
//   割り当ては決定論的（再生成で同じ結果）。cityCode が無ければ after_table。
//   A/B の期間・割り当ては運用側で決める（本リポには書かない）。
// ─────────────────────────────────────────────────────────────────

const PROVENANCE_AB = (process.env.PROVENANCE_AB || "").trim();
if (PROVENANCE_AB && PROVENANCE_AB !== "even" && PROVENANCE_AB !== "odd") {
  console.error(`✖ PROVENANCE_AB は even / odd / 未設定のいずれか（今: ${PROVENANCE_AB}）`);
  process.exit(1);
}
const provPosCount = { after_table: 0, below_result: 0 };

function provenancePosition(regEntry) {
  let pos = "after_table";
  if (PROVENANCE_AB) {
    const code = String(regEntry?.cityCode ?? "");
    if (/^\d{5}$/.test(code)) {
      const even = Number(code[4]) % 2 === 0;
      if ((PROVENANCE_AB === "even") === even) pos = "below_result";
    }
  }
  provPosCount[pos] += 1;
  return pos;
}

// ─────────────────────────────────────────────────────────────────
// この自治体の他の制度（S1-1 FG-01）
// 国保ページから同じ自治体の住民税・介護・後期・保育料・家計簿（seido-keisan.jp）へ渡る節。
// 公開済みの制度だけ出す。判定は各生成器と同じ定義（registry の systems か publishYear）:
//   jumin/kaigo = generate-jumin-pages.js の isJuminPublished / isKaigoPublished、
//   hoiku = generate-hoiku-pages.js、kouki = generate-system-pages.js、家計簿 = jumin || kaigo。
// 別サイトへの導線なのでボタン＋「↗」（civic-site-common-rules）。スタイルは他節に依存しないよう inline。
const isSysPublished = (m, sys) => !!((m?.systems && m.systems.includes(sys)) || (m?.publishYear && m.publishYear[sys]));
const OTHER_SYSTEMS = [
  { key: "kakeibo", label: "まとめて試算（家計簿）", desc: "住民税・保険料・手取りをまとめて" },
  { key: "jumin",   label: "住民税",                 desc: "所得割・均等割の計算" },
  { key: "kaigo",   label: "介護保険（第1号）",      desc: "65歳以上の介護保険料" },
  { key: "kouki",   label: "後期高齢者医療",         desc: "75歳以上の保険料" },
  { key: "hoiku",   label: "保育料",                 desc: "保育所等の保育料" },
];
function buildOtherSystems(regEntry, prefSlug, cityName) {
  // 2026-11-15（オーナー決定・TASKS X255-3）: テンプレートにあった「あわせて使う」節（ふるさと納税 1 件）を
  //   この節にまとめた。ふるさと納税は全国共通ページなので、公開済みの制度が 0 件でも節は出す。
  //   ボタンはテンプレートの .cta-list / .cta-item（ui-rules §4-5）に揃える。長い自治体名で 360px を
  //   はみ出さないよう、この節のボタンだけ折り返しを許す。
  const pub = (key) => key === "kakeibo"
    ? (isSysPublished(regEntry, "jumin") || isSysPublished(regEntry, "kaigo"))
    : isSysPublished(regEntry, key);
  const items = (regEntry && prefSlug) ? OTHER_SYSTEMS.filter((s) => pub(s.key)) : [];
  const rows = items.map((s) =>
    `      <div class="cta-item"><span class="cta-desc">${s.desc}</span><a href="https://seido-keisan.jp/${prefSlug}/${regEntry.citySlug}/${s.key}/" target="_blank" rel="noopener" style="white-space:normal;">${cityName}の${s.label} <span class="cta-ext">↗</span></a></div>`
  );
  rows.push(
    `      <div class="cta-item"><span class="cta-desc">国保加入者のふるさと納税 上限額（国保料を自動計算・全国共通）</span><a href="https://seido-keisan.jp/furusato/jieigyo/" target="_blank" rel="noopener">上限額の計算 <span class="cta-ext">↗</span></a></div>`
  );
  const heading = items.length > 0 ? `${cityName}の他の制度` : "関連する計算";
  return `
  <section class="other-systems related-links" style="margin-top:28px;">
    <h2>${heading}</h2>
    <p style="font-size:13px;color:#4b5563;margin:0 0 10px;">制度計算（seido-keisan.jp）のページへ移動します。</p>
    <div class="cta-list">
${rows.join("\n")}
    </div>
  </section>`;
}

// render
// ─────────────────────────────────────────────────────────────────

function render(template, { citySlug, cityName, prefecture, prefSlug, data, isIncome, publishYear, regEntry, municipalities }) {
  const metaDesc       = buildMetaDesc(cityName, prefecture, data, isIncome, publishYear);
  const canonical      = buildCanonicalUrl(prefSlug, citySlug, isIncome);
  const faq            = isIncome ? { html: "", entity: null } : buildFaq(cityName, citySlug, data, publishYear, regEntry, municipalities);
  const jsonLd         = buildJsonLd(cityName, prefecture, prefSlug, citySlug, metaDesc, isIncome, publishYear, faq.entity ? [faq.entity] : []);
  // M6: 根拠節の配置。PROVENANCE_AB が未設定なら全件 after_table（現状どおり）。
  const provPos        = provenancePosition(regEntry);
  const provenance     = buildProvenance(data, cityName, prefecture, publishYear, provPos);
  const rateTable      = buildRateTable(cityName, data, publishYear)
                       + (provPos === "after_table" ? provenance : "");
  const provenanceTop  = provPos === "below_result" ? provenance : "";
  const calcExamples   = isIncome ? "" : (
    buildCalcExamples(cityName, data, publishYear) +
    buildRateChangeSection(cityName, citySlug, data, publishYear) +
    (regEntry && municipalities ? buildNeighborCompareSection(regEntry, data, publishYear, municipalities) : "") +
    faq.html
  );
  const calcMethod     = buildCalcMethod(cityName, data, publishYear);
  const introText      = buildIntroText(cityName, prefecture, data, isIncome, publishYear);
  const trustBadge     = buildTrustBadge(data, publishYear);
  const standardNote   = buildStandardNote(data, cityName, prefecture);
  const prefDesc       = buildPrefectureDesc(prefSlug, prefecture, cityName);
  const fiscalYearLabel = buildFiscalYearLabel(publishYear);

  return template
    .replaceAll("__CITY_SLUG__",          citySlug)
    .replaceAll("__CITY_NAME__",          cityName)
    .replaceAll("__META_DESC__",          metaDesc)
    .replaceAll("__CANONICAL_URL__",      canonical)
    .replaceAll("__JSON_LD__",            jsonLd)
    .replaceAll("__RATE_TABLE__",         rateTable)
    .replaceAll("__PROVENANCE_TOP__",     provenanceTop)
    .replaceAll("__CALC_METHOD__",        calcMethod)
    .replaceAll("__CALC_EXAMPLES__",      calcExamples)
    .replaceAll("__INTRO_TEXT__",         introText)
    .replaceAll("__TRUST_BADGE__",        trustBadge)
    .replaceAll("__STANDARD_NOTE__",      standardNote)
    .replaceAll("__PREFECTURE_DESC__",    prefDesc)
    .replaceAll("__OTHER_SYSTEMS__",      () => buildOtherSystems(regEntry, prefSlug, cityName))
    .replaceAll("__FISCAL_YEAR_LABEL__",  fiscalYearLabel)
    .replaceAll("__PUBLISH_YEAR__",       String(publishYear))
    .replaceAll("__CSS_V__",              CSS_V)
    .replaceAll("__JS_V__",              JS_V);
}

// ─────────────────────────────────────────────────────────────────
// メイン
// ─────────────────────────────────────────────────────────────────

const tmplSimple = readFileSync(path.join(TMPL_DIR, "kokuho-simple.html"), "utf-8").replaceAll("__OPERATOR_FOOTER__", () => organization.operatorFooterHtml("kokuho-keisan.jp"));
const tmplIncome = readFileSync(path.join(TMPL_DIR, "kokuho-income.html"), "utf-8").replaceAll("__OPERATOR_FOOTER__", () => organization.operatorFooterHtml("kokuho-keisan.jp"));

const registry   = JSON.parse(readFileSync(REGISTRY, "utf-8"));
const targetSlug = process.argv[2] || null;

const targets = targetSlug
  ? registry.municipalities.filter(m => m.citySlug === targetSlug)
  : registry.municipalities;

if (targets.length === 0) {
  console.error(`❌ スラグが見つかりません: ${targetSlug}`);
  process.exit(1);
}

// 実行時間に制約がある環境向けの分割実行（例: GEN_SLICE=0:400 → 先頭400件のみ）
let runTargets = targets;
if (process.env.GEN_SLICE) {
  const [s, c] = process.env.GEN_SLICE.split(":").map(Number);
  runTargets = targets.slice(s, s + c);
  console.log(`▶ GEN_SLICE=${process.env.GEN_SLICE}: ${runTargets.length}件を処理`);
}

let generated = 0;
const skipped = [];

for (const m of runTargets) {
  const prefSlug = m.prefectureSlug ?? PREF_SLUG[m.prefecture];
  if (!prefSlug) {
    skipped.push(`${m.cityName}: 都道府県スラグ未定義 (${m.prefecture})`);
    continue;
  }

  if (!(m.systems || []).includes("kokuho")) {
    skipped.push(`${m.cityName} (${m.citySlug}): 国保対象外のためスキップ`);
    continue;
  }

  const publishYear = m.publishYear?.kokuho ?? 2025;
  const data = loadCityDataCached(m.citySlug, publishYear);
  const ctx  = { citySlug: m.citySlug, cityName: m.cityName, prefecture: m.prefecture, prefSlug, data, publishYear, regEntry: m, municipalities: registry.municipalities };

  const dir = path.join(OUT_ROOT, prefSlug, m.citySlug);
  mkdirSync(dir, { recursive: true });

  writeFileSync(path.join(dir, "index.html"),  render(tmplSimple, { ...ctx, isIncome: false }), "utf-8");
  writeFileSync(path.join(dir, "income.html"), render(tmplIncome, { ...ctx, isIncome: true  }), "utf-8");

  generated++;
}

// テンプレートハッシュをスタンプファイルに書き出す（deploy.sh の変更検知に使用）
const tmplHash = fileHash(
  path.join(TMPL_DIR, "kokuho-simple.html"),
  path.join(TMPL_DIR, "kokuho-income.html"),
  path.join(TMPL_DIR, "prefecture-page.html")
);
writeFileSync(path.join(OUT_ROOT, ".build-stamp"), tmplHash, "utf-8");

console.log(`\n✅ ${generated}自治体の正式版ページを生成しました`);
console.log(`   出力先: ${OUT_ROOT}/{都道府県スラグ}/{自治体スラグ}/index.html & income.html`);

// 出典として描画しなかったホスト（自治体・公的機関と判定できなかったもの）を明示する。
// 黙って落とすと「出典が無い自治体」と「出典を弾いた自治体」が区別できなくなる。
if (PROVENANCE_AB) {
  console.log(`▶ PROVENANCE_AB=${PROVENANCE_AB}: below_result ${provPosCount.below_result} / after_table ${provPosCount.after_table}`);
}
if (provenanceRejectedHosts.size > 0) {
  console.warn(`\n⚠️  出典リンクを描画しなかったホスト（要判断: 公的なら PROVENANCE_HOST_EXTRA に追加）:`);
  for (const [h, n] of [...provenanceRejectedHosts.entries()].sort((a, b) => b[1] - a[1])) {
    console.warn(`   ${h} (${n}件)`);
  }
}

if (skipped.length > 0) {
  console.warn(`\n⚠️  スキップ:`);
  skipped.forEach(s => console.warn("  ", s));
}

console.log();
