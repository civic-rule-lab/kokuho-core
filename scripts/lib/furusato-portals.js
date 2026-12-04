/**
 * furusato-portals.js — ふるさと納税ページ共通の「寄附の申込み先（ポータルサイト）」枠を組み立てる
 *
 * 入力: data/national/furusato-portals-2026.json
 * 使い方: generate-seido-*.js から renderPortalBox('furusato-simple') を呼び、テンプレートの __PORTALS__ に差し込む。
 *
 * 固定ルール（収益化設計 §3。テスト scripts/test-furusato-portals.cjs が生成物で検査する）
 *   - 並びは kana の五十音順。JSON の並び順や報酬額で並べない
 *   - program が none 以外（成果報酬リンク）が 1 件でもあれば、見出しに「（広告）」を同じ文字サイズで付ける
 *   - 成果報酬リンクは rel="sponsored noopener"、それ以外は rel="noopener"。どちらも新しいタブ
 *   - URL に計算結果（金額・自治体）を載せない。クリック計測（GA4 portal_click）もポータル名と calc_type だけを送る
 *   - 返礼品・還元率・比較の語を書かない（meta.forbiddenWords）。このサイトが書かないと決めている語（EXTRA_FORBIDDEN_WORDS）も書かない
 *
 * 成果報酬リンクに切り替えるとき（JSON だけを変える。コードは変えない）
 *   - 該当ポータルの program を none 以外にし、url を広告主・ASP が発行したリンクに差し替える（クエリ付きでよい）
 *   - meta.sponsoredSince に掲載開始日（YYYY-MM-DD）を書く。無いと生成が止まる（/about/ の改定欄に日付を出すため）
 *   - すると 6 ページの見出しが「寄附の申込み先（広告）」になり、該当リンクに rel="sponsored"、/about/ が「アフィリエイト広告を利用しています」に切り替わる
 */
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..');
const DATA = path.join(ROOT, 'data', 'national', 'furusato-portals-2026.json');

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// このサイトが書かないと決めている語（成果報酬リンクの有無にかかわらず、枠と /about/ の広告の節に書かない）。
// 「お得」は返礼品だけでなく、ふるさと納税という制度についての表現としても使わない。
export const EXTRA_FORBIDDEN_WORDS = ['お得', 'おトク', '得する', '還元', 'コスパ', 'セール', 'おまけ', '買う', '購入', '値下げ', '増量', 'ボリューム', '商品券', '節税', '実質'];

const OFFICIAL_TOP = /^https:\/\/[^\s?#]+\/?$/;          // 報酬なし: https の公式トップのみ（クエリ・フラグメント不可）
const SPONSORED_URL = /^https:\/\/[^\s"'<>#]+$/;          // 成果報酬: 広告主・ASP が発行した固定の URL（クエリ可・フラグメント不可）

/**
 * @param {object} [dbOverride]  テスト用。省略時は data/national/furusato-portals-2026.json を読む
 */
export function loadPortals(dbOverride) {
  const db = dbOverride || JSON.parse(readFileSync(DATA, 'utf-8'));
  const portals = (db.portals || []).filter((p) => p.enabled !== false).map((p) => ({ ...p }));
  for (const p of portals) {
    if (!p.id || !p.name || !p.kana || !p.url || !p.program) throw new Error(`furusato-portals-2026.json: 項目が足りない（${JSON.stringify(p)}）`);
    if (!['none', 'rakuten', 'a8', 'vc', 'at'].includes(p.program)) throw new Error(`furusato-portals-2026.json: program が不明: ${p.program}`);
    if (p.program === 'none') {
      if (!OFFICIAL_TOP.test(p.url)) throw new Error(`furusato-portals-2026.json: URL は https の公式トップのみ（クエリ・フラグメント不可）: ${p.url}`);
    } else if (!SPONSORED_URL.test(p.url)) {
      throw new Error(`furusato-portals-2026.json: 成果報酬リンクの URL は https で、空白・引用符・フラグメントを含まないこと: ${p.url}`);
    }
  }
  portals.sort((a, b) => a.kana.localeCompare(b.kana, 'ja'));
  const words = db.meta && db.meta.forbiddenWords ? db.meta.forbiddenWords : [];
  const sponsoredPortals = portals.filter((p) => p.program !== 'none');
  const sponsoredSince = db.meta && db.meta.sponsoredSince ? String(db.meta.sponsoredSince) : '';
  if (sponsoredPortals.length && !/^\d{4}-\d{2}-\d{2}$/.test(sponsoredSince)) {
    throw new Error('furusato-portals-2026.json: 成果報酬リンクを置くときは meta.sponsoredSince（YYYY-MM-DD）が要る');
  }
  return { portals, forbiddenWords: words, sponsoredPortals, sponsoredSince };
}

function assertNoForbidden(html, forbiddenWords, where) {
  const text = html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<script>[\s\S]*?<\/script>/, '').replace(/<[^>]+>/g, '');
  for (const wd of [...forbiddenWords, ...EXTRA_FORBIDDEN_WORDS]) if (text.includes(wd)) throw new Error(`${where}に禁止語「${wd}」が含まれている`);
}

/**
 * @param {string} calcType  GA4 の calc_type（既存の calculate イベントと同じ値。例 'furusato-simple'）
 * @param {object} [dbOverride]  テスト用。省略時は JSON を読む
 * @returns {string} HTML（自己完結の style と、クリック計測の小さな script を含む）
 */
export function renderPortalBox(calcType, dbOverride) {
  if (!/^[a-z0-9-]+$/.test(calcType)) throw new Error('calcType は英小文字・数字・ハイフンのみ: ' + calcType);
  const { portals, forbiddenWords, sponsoredPortals } = loadPortals(dbOverride);
  const sponsored = sponsoredPortals.length > 0;
  // 広告の説明文。全部が成果報酬リンクのときと、報酬なしのリンクが混じるときで言い分ける（事実と違う表示にしない）
  const adNote = sponsoredPortals.length === portals.length
    ? '上のリンクはアフィリエイト広告（成果報酬型）で、リンク先での寄附の申込みによって当サイトに報酬が入ることがあります。'
    : `上のリンクのうち ${sponsoredPortals.map((p) => esc(p.name)).join('・')} はアフィリエイト広告（成果報酬型）で、リンク先での寄附の申込みによって当サイトに報酬が入ることがあります。ほかは各社の公式ページで、報酬は入りません。`;
  const heading = sponsored ? '寄附の申込み先（広告）' : '寄附の申込み先（例）';

  const items = portals.map((p) => {
    const rel = p.program === 'none' ? 'noopener' : 'sponsored noopener';
    return `      <li><a href="${esc(p.url)}" target="_blank" rel="${rel}" data-portal="${esc(p.id)}">${esc(p.name)}<span class="pb-ext" aria-hidden="true">↗</span></a></li>`;
  }).join('\n');

  const html = `  <!-- 寄附の申込み先（ポータルサイト）: data/national/furusato-portals-2026.json から生成。五十音順。 -->
  <section class="portal-box" data-calc-type="${esc(calcType)}" aria-labelledby="portalBoxTitle">
    <style>
      .portal-box{margin-top:22px;padding:14px 16px 12px;border:1px solid #e5e7eb;border-radius:12px;background:#ffffff;}
      .portal-box .pb-title{font-size:14px;font-weight:700;color:#111827;margin:0 0 6px;}
      .portal-box .pb-lead{font-size:13px;line-height:1.8;color:#374151;margin:0 0 8px;}
      .portal-box ul{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:8px;}
      .portal-box li a{display:block;text-align:center;padding:10px 8px;border:1px solid #cbd5e1;border-radius:10px;background:#f8fafc;color:var(--acc);font-size:14px;font-weight:600;text-decoration:none;}
      .portal-box li a:hover{background:var(--acc-bg);border-color:var(--acc-line-strong);}
      .portal-box .pb-ext{font-size:11px;margin-left:3px;color:#64748b;}
      .portal-box .pb-note{font-size:12px;line-height:1.8;color:#6b7280;margin:8px 0 0;}
      @media (max-width:420px){.portal-box ul{grid-template-columns:1fr;}}
    </style>
    <p class="pb-title" id="portalBoxTitle">${heading}</p>
    <p class="pb-lead">寄附は、各ポータルサイトや自治体の窓口から申し込めます。五十音順。</p>
    <ul>
${items}
    </ul>
    <p class="pb-note">この計算は寄附先（自治体）を勧めるものではありません。${sponsored ? adNote + '並びは報酬の有無や額によらず五十音順です。入力した金額や計算結果はリンク先に送られません。' : '上のリンクは各社の公式ページで、当サイトに報酬は入りません。入力した金額や計算結果はリンク先に送られません。'}<a href="/about/">運営者情報・広告の方針</a></p>
    <script>
    (function(){
      var box=document.currentScript&&document.currentScript.parentNode; if(!box) return;
      var ct=box.getAttribute("data-calc-type")||"unknown";
      box.addEventListener("click",function(e){
        var a=e.target&&e.target.closest?e.target.closest("a[data-portal]"):null; if(!a) return;
        if(typeof gtag==="function"){ gtag("event","portal_click",{portal:a.getAttribute("data-portal"),calc_type:ct}); }
      });
    })();
    </script>
  </section>
`;
  assertNoForbidden(html, forbiddenWords, 'ポータル枠');
  return html;
}

/**
 * /about/ の「外部リンクと広告の方針」のうち、ふるさと納税ポータルのリンクについての項目（<li> 2 つ）。
 * 成果報酬リンクの有無をデータから決めるので、JSON を変えれば 6 ページの枠と同時に切り替わる。
 * @param {object} [dbOverride]  テスト用
 */
export function renderAdPolicyItems(dbOverride) {
  const { portals, forbiddenWords, sponsoredPortals } = loadPortals(dbOverride);
  let html;
  if (!sponsoredPortals.length) {
    html = `    <li>ふるさと納税のページには、寄附の申込み先の例として、ふるさと納税ポータルサイトの公式ページへのリンクを置いています。<b>現在、このサイトには成果報酬型（アフィリエイト）のリンクや広告枠はありません。</b>ポータルサイトの並びは五十音順で、特定の寄附先やポータルを勧めるものではありません。</li>
    <li>今後、成果報酬型のリンクを置く場合は、そのリンクの見出しに「広告」と明記します。その場合も、入力した金額や計算結果をリンク先に送ることはありません。</li>`;
  } else {
    const names = sponsoredPortals.map((p) => esc(p.name)).join('・');
    const which = sponsoredPortals.length === portals.length ? 'リンクはいずれも広告で' : `このうち ${names} へのリンクが広告で`;
    html = `    <li><b>このサイトはアフィリエイト広告（成果報酬型）を利用しています。</b>ふるさと納税のページには、寄附の申込み先として、ふるさと納税ポータルサイトへのリンクを置いています。${which}、リンク先での寄附の申込みによって運営者に報酬が入ることがあります。広告を含む枠の見出しには「広告」と明記しています。</li>
    <li>ポータルサイトの並びは、報酬の有無や額によらず五十音順です。特定の寄附先やポータルを勧めるものではありません。入力した金額や計算結果をリンク先に送ることはありません。</li>`;
  }
  assertNoForbidden(html, forbiddenWords, '/about/ の広告の方針');
  return html;
}

/**
 * /about/ の「改定」欄に足す行。成果報酬リンクを置いていないときは空文字。
 * @param {object} [dbOverride]  テスト用
 */
export function renderAdRevisionItem(dbOverride) {
  const { sponsoredPortals, sponsoredSince } = loadPortals(dbOverride);
  if (!sponsoredPortals.length) return '';
  const [y, m, d] = sponsoredSince.split('-').map(Number);
  return `\n    <li>${y}年${m}月${d}日 ふるさと納税のページの寄附の申込み先に、アフィリエイト広告（成果報酬型）のリンクを置いた。枠の見出しに「広告」と明記。</li>`;
}
