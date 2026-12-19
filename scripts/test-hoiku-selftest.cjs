#!/usr/bin/env node
// hoiku エンジンの自己テスト。
// 元は js/core/hoiku.js の末尾に同梱していたが、配信JS（seido-keisan.jp の /js/core/hoiku.js）に
// ブラウザで実行されない死にコードを載せないため 2026-07-26 に分離した。
// アサーション本体は分離前と同一（hoiku.js 338-423行をそのまま移設）。
// 実行: node scripts/test-hoiku-selftest.cjs
'use strict';
const { calcHoiku, resolveIndex, validateBrackets, pickFiscalYear, hoikuAgeOptions } = require('../js/core/hoiku.js');

function runSelfTest() {
  let pass = 0, fail = 0;
  const eq = (label, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    console.log(`${ok ? '  ✓' : '✗ FAIL'} ${label}  got=${JSON.stringify(got)}${ok ? '' : ` want=${JSON.stringify(want)}`}`);
    ok ? pass++ : fail++;
  };

  // フィクスチャ: 一般市(非政令市・0歳別額・ひとり親軽減あり)
  const cityA = {
    slug: 'test-city-a', system: 'hoiku', year: 2026, status: 'verified',
    fiscalSwitch: 9,
    brackets: [
      { level: 1, criteria: 'seikatsuhogo', standard: 0, short: 0 },
      { level: 2, criteria: 'hikazei', standard: 0, short: 0 },
      { level: 3, maxShotokuwari: 48600, standard: 19500, short: 19100, reduced: { hitorioya: 9000 } },
      { level: 4, maxShotokuwari: 97000, standard: 30000, short: 29600, byAge: { age0: 31000 } },
      { level: 5, maxShotokuwari: 169000, standard: 44500, short: 43900 },
      { level: 6, standard: 61000, short: 60100 },
    ],
    multiChild: { second: 0.5, third: 0, countScope: 'preschool' },
  };

  // フィクスチャ: 政令市(6/8補正)
  const seirei = {
    slug: 'test-seirei', system: 'hoiku', year: 2026, status: 'verified',
    seireiConversion: true, fiscalSwitch: 9,
    brackets: [
      { level: 2, criteria: 'hikazei', standard: 0, short: 0 },
      { level: 3, maxShotokuwari: 48600, standard: 20000, short: 19600 },
      { level: 4, maxShotokuwari: 97000, standard: 33000, short: 32500 },
    ],
    multiChild: { second: 0.5, third: 0 },
  };

  // フィクスチャ: 東京free(第1子無償)
  const tokyo = { slug: 'test-free', system: 'hoiku', year: 2026, status: 'free',
    freePolicy: { firstChild: true, since: '2025-09' } };

  console.log('— 非課税/生活保護 —');
  eq('生活保護→0', calcHoiku({ seikatsuhogo: true }, cityA).monthly, 0);
  eq('非課税→0', calcHoiku({ hikazei: true }, cityA).monthly, 0);

  console.log('— 通常階層(標準/短時間) —');
  // 父40000+母30000=70000 → level4(≤97000) 標準30000
  eq('level4標準', calcHoiku({ father: { shotokuwari: 40000 }, mother: { shotokuwari: 30000 } }, cityA).monthly, 30000);
  eq('level4短時間', calcHoiku({ father: { shotokuwari: 40000 }, mother: { shotokuwari: 30000 }, timeType: 'short' }, cityA).monthly, 29600);

  console.log('— 0歳別額 —');
  eq('level4・0歳', calcHoiku({ father: { shotokuwari: 40000 }, mother: { shotokuwari: 30000 }, age: 'age0' }, cityA).monthly, 31000);

  console.log('— ひとり親軽減 —');
  // 母のみ所得割20000 → level3(≤48600)、ひとり親でreduced 9000
  eq('level3ひとり親', calcHoiku({ mother: { shotokuwari: 20000 }, hitorioya: true }, cityA).monthly, 9000);

  console.log('— 多子軽減 —');
  eq('第2子半額', calcHoiku({ father: { shotokuwari: 40000 }, mother: { shotokuwari: 30000 }, childOrder: 2 }, cityA).monthly, 15000);
  eq('第3子無償', calcHoiku({ father: { shotokuwari: 40000 }, mother: { shotokuwari: 30000 }, childOrder: 3 }, cityA).monthly, 0);

  console.log('— 政令市6/8補正 —');
  // 通知書8%基準 父80000+母40000=120000 → ×6/8=90000 → level4(≤97000) 33000
  eq('政令市補正後level4', calcHoiku({ father: { shotokuwari: 80000 }, mother: { shotokuwari: 40000 }, isSeireiNotice: true }, seirei).monthly, 33000);
  // 補正なし入力(年収連動想定)なら 120000 → 上限段が97000までなので該当なし→例外を確認
  eq('政令市: 6/8前の指数', resolveIndex({ father: { shotokuwari: 80000 }, mother: { shotokuwari: 40000 }, isSeireiNotice: true }, seirei).index, 90000);

  console.log('— 無償化(東京free) —');
  eq('free→0', calcHoiku({ father: { shotokuwari: 999999 } }, tokyo).monthly, 0);
  eq('free→freeフラグ', calcHoiku({ father: { shotokuwari: 999999 } }, tokyo).free, true);

  console.log('— brackets不変条件検証 —');
  eq('cityA検証エラー0', validateBrackets(cityA).length, 0);
  eq('seirei検証エラー0', validateBrackets(seirei).length, 0);
  // わざと壊したデータ: standard<short & 上限超 & 非昇順
  const broken = { slug: 'broken', brackets: [
    { level: 3, maxShotokuwari: 97000, standard: 100, short: 200 },       // standard<short
    { level: 3, maxShotokuwari: 48600, standard: 200000, short: 100 },    // level非昇順 & maxShotokuwari非昇順 & 上限超
  ] };
  eq('broken検証エラー検出', validateBrackets(broken).length >= 3, true);

  console.log('— pickFiscalYear —');
  eq('4月=前年度', pickFiscalYear(4, 9), 'prev');
  eq('9月=当年度', pickFiscalYear(9, 9), 'current');
  // 2026-10-31 全方向試算 C088: 1〜3月は4月に始まった年度に属する＝当年度（子ども・子育て支援法施行令 第4条）
  eq('1月=当年度', pickFiscalYear(1, 9), 'current');
  eq('3月=当年度', pickFiscalYear(3, 9), 'current');
  eq('8月=前年度', pickFiscalYear(8, 9), 'prev');

  // 2026-11-03 全方向試算 段7（C089〜C092）: 数でない所得割・Infinity・子の順位・年齢区分は例外
  console.log('— 入力の検査 —');
  const errOf = (input) => { try { calcHoiku(input, cityA); return 'no error'; } catch (e) { return e.name; } };
  const P = (fs) => ({ father: { shotokuwari: fs }, mother: { shotokuwari: 0 } });
  eq('[C089] 所得割 "abc" は TypeError', errOf(P('abc')), 'TypeError');
  eq('[C089] 所得割 "48,600" は TypeError', errOf(P('48,600')), 'TypeError');
  eq('[C089] 所得割 {} は TypeError', errOf(P({})), 'TypeError');
  eq('[C089] 所得割 NaN は RangeError', errOf(P(NaN)), 'RangeError');
  eq('[C090] 所得割 Infinity は RangeError', errOf(P(Infinity)), 'RangeError');
  eq('[C089] 所得割 null は 0（片親）として計算', calcHoiku(P(null), cityA).level, 3);
  eq('[C091] childOrder "2" は TypeError', errOf(Object.assign(P(60000), { childOrder: '2' })), 'TypeError');
  eq('[C091] childOrder 1.5 は RangeError', errOf(Object.assign(P(60000), { childOrder: 1.5 })), 'RangeError');
  eq('[C091] childOrder 0 は RangeError', errOf(Object.assign(P(60000), { childOrder: 0 })), 'RangeError');
  eq('[C091] childOrder 2 は第2子（係数0.5）', calcHoiku(Object.assign(P(60000), { childOrder: 2 }), cityA).monthly, 15000);
  eq('[C092] age "age3" は RangeError', errOf(Object.assign(P(60000), { age: 'age3' })), 'RangeError');
  eq('[C092] age "age0" は0歳別額', calcHoiku(Object.assign(P(60000), { age: 'age0' }), cityA).monthly, 31000);

  // HOIKU-02（2026-11-09 S1-2）: 非課税・生活保護の早期 return も通常経路と同じ breakdown の形（額は 0）
  eq('[HOIKU-02] 非課税の breakdown', calcHoiku({ hikazei: true, father: { shotokuwari: 0 }, childOrder: 2 }, cityA).breakdown, { index: 0, base: 0, firstFinal: 0, childOrder: 2, monthly: 0 });
  eq('[HOIKU-02] 生活保護の breakdown', calcHoiku({ seikatsuhogo: true, father: { shotokuwari: 0 } }, cityA).breakdown, { index: 0, base: 0, firstFinal: 0, childOrder: 1, monthly: 0 });


  // X252（2026-11-10）: 在園していない年上のきょうだいの数え方。
  //   市の基準（multiChild.countScope='household-all'/'allChildren'）か、施行令14条の低所得
  //   （所得割合算額 57,700円未満・ひとり親等 77,101円未満）のときだけ順位に足す。selector を持つ市（新潟型）は足さない。
  //   ひとり親等で 77,101円未満の第2子は 0 円が上限（14条1号かっこ書き）。
  {
    const Q = (s, extra) => Object.assign({ father: { shotokuwari: s }, mother: { shotokuwari: 0 }, childOrder: 1 }, extra || {});
    const cityAll = Object.assign({}, cityA, { multiChild: { second: 0, third: 0, countScope: 'household-all' } });
    const cityAllChildren = Object.assign({}, cityA, { multiChild: { second: 0, third: 0, countScope: 'allChildren' } });
    const cityStd = Object.assign({}, cityA, { multiChild: { second: 0.5, third: 0 } });
    const citySel = Object.assign({}, cityStd, { selector: { olderSiblingNotEnrolled: { appliesTo: 'child2alt' } } });
    eq('[X252] 市が全員数える: 在園外1人 → 第2子(0円)', calcHoiku(Q(100000, { olderNotEnrolled: 1 }), cityAll).monthly, 0);
    eq('[X252] 市が全員数える: 在園外0人 → 第1子', calcHoiku(Q(100000, { olderNotEnrolled: 0 }), cityAll).monthly, 44500);
    eq('[X252] allChildren も同じ扱い', calcHoiku(Q(100000, { olderNotEnrolled: 1 }), cityAllChildren).monthly, 0);
    eq('[X252] 国の基準・所得割合算額 100,000（≥57,700）: 在園外は数えない', calcHoiku(Q(100000, { olderNotEnrolled: 1 }), cityStd).monthly, 44500);
    eq('[X252] 国の基準・30,000（<57,700）: 14条で数えて第2子 ×0.5', calcHoiku(Q(30000, { olderNotEnrolled: 1 }), cityStd).monthly, 9750);
    eq('[X252] 境界 57,700 ちょうどは数えない', calcHoiku(Q(57700, { olderNotEnrolled: 1 }), cityStd).monthly, 30000);
    eq('[X252] 境界 57,699 は数える', calcHoiku(Q(57699, { olderNotEnrolled: 1 }), cityStd).monthly, 15000);
    eq('[X252] ひとり親等・70,000（<77,101）: 在園の兄姉で第2子 → 0円が上限', calcHoiku(Q(70000, { childOrder: 2, hitorioya: true }), cityStd).monthly, 0);
    eq('[X252] ひとり親等・77,101 は上限にかからない（第2子 ×0.5）', calcHoiku(Q(77101, { childOrder: 2, hitorioya: true }), cityStd).monthly, 15000);
    eq('[X252] ひとり親等・70,000・在園外2人 → 第3子 0円', calcHoiku(Q(70000, { olderNotEnrolled: 2, hitorioya: true }), cityStd).monthly, 0);
    eq('[X252] selector を持つ市（新潟型）は一般規則で足さない', calcHoiku(Q(30000, { olderNotEnrolled: 1 }), citySel).monthly, 19500);
    const r = calcHoiku(Q(30000, { olderNotEnrolled: 1 }), cityStd);
    eq('[X252] breakdown の順位は加算後・加算数を記録', [r.breakdown.childOrder, r.breakdown.olderNotEnrolledCounted], [2, 1]);
    const err = (x) => { try { calcHoiku(x, cityStd); return 'no-error'; } catch (e) { return e.constructor.name; } };
    eq('[X252] olderNotEnrolled が負は RangeError', err(Q(30000, { olderNotEnrolled: -1 })), 'RangeError');
    eq('[X252] olderNotEnrolled が文字列は TypeError', err(Q(30000, { olderNotEnrolled: '1' })), 'TypeError');
    eq('[X252] validateBrackets は不明な countScope を拒む', validateBrackets(Object.assign({}, cityA, { multiChild: { countScope: 'everyone' } })).some((m) => /countScope/.test(m)), true);
  }

  // 年齢区分 age2（2歳児クラス）と年齢区分の無償化（freePolicy.ages）。2026-12-10 追加（東大阪型: 2歳児クラスは無料）
  {
    console.log('\n--- 年齢区分 age2・年齢区分の無償化 ---');
    const base = {
      citySlug: 'test-age2', system: 'hoiku', year: 2026, status: 'verified', multiChild: { second: 0.5 },
      brackets: [
        { level: 1, criteria: 'seikatsuhogo', standard: 0, short: 0 },
        { level: 2, criteria: 'hikazei', standard: 0, short: 0 },
        { level: 3, maxShotokuwari: 96999, standard: 21750, short: 21460, child2: { standard: 10870, short: 10730 } },
        { level: 4, standard: 75400, short: 74240, child2: { standard: 37700, short: 37120 } },
      ],
    };
    const free2 = Object.assign({}, base, { freePolicy: { ages: ['age2'] } });
    const byAge2 = Object.assign({}, base, { brackets: base.brackets.map((b) => (b.level === 3 ? Object.assign({}, b, { byAge: { age2: { standard: 18000, short: 17700 } } }) : b)) });
    const Q = (idx, extra) => Object.assign({ father: { shotokuwari: idx } }, extra || {});
    // 2歳を分けない市: age2 は age1_2 と同じ額（既存の市の結果は変わらない）
    eq('[age2] 分けない市: age2 = age1_2（第1子）', calcHoiku(Q(50000, { age: 'age2' }), base).monthly, calcHoiku(Q(50000, { age: 'age1_2' }), base).monthly);
    eq('[age2] 分けない市: age2 の額', calcHoiku(Q(50000, { age: 'age2' }), base).monthly, 21750);
    eq('[age2] 分けない市: age2 = age1_2（第2子・短時間）', calcHoiku(Q(50000, { age: 'age2', childOrder: 2, timeType: 'short' }), base).monthly, 10730);
    eq('[age2] 分けない市: 年齢の選択欄は出さない', hoikuAgeOptions(base), null);
    // 2歳児クラス無料の市
    const f = calcHoiku(Q(500000, { age: 'age2' }), free2);
    eq('[age2] 無料の市: 2歳は最上段の所得でも 0円', [f.monthly, f.level, f.free, f.freeByAge], [0, null, true, true]);
    eq('[age2] 無料の市: 理由', f.reason, '無償化: 2歳児クラスは無料');
    eq('[age2] 無料の市: breakdown は通常経路と同じ形', f.breakdown, { index: 0, base: 0, firstFinal: 0, childOrder: 1, monthly: 0 });
    eq('[age2] 無料の市: 0・1歳は表の額', calcHoiku(Q(500000, { age: 'age1_2' }), free2).monthly, 75400);
    eq('[age2] 無料の市: 年齢を渡さなければ 0・1歳の額（既定 age1_2）', calcHoiku(Q(500000), free2).monthly, 75400);
    eq('[age2] 無料の市: 0・1歳の第2子は実額', calcHoiku(Q(500000, { childOrder: 2 }), free2).monthly, 37700);
    eq('[age2] 無料の市: 生活保護は従来どおり level 1', calcHoiku({ seikatsuhogo: true, age: 'age2' }, free2).level, 1);
    eq('[age2] 無料の市: 選択肢は 0・1歳／2歳', hoikuAgeOptions(free2), [{ key: 'age1_2', label: '0・1歳' }, { key: 'age2', label: '2歳' }]);
    const errF = (x) => { try { calcHoiku(x, free2); return 'no-error'; } catch (e) { return e.constructor.name; } };
    eq('[age2] 無料の年齢でも所得割が文字列なら TypeError', errF({ age: 'age2', father: { shotokuwari: '100' } }), 'TypeError');
    eq('[age2] 無料の年齢でも childOrder 0 は RangeError', errF({ age: 'age2', childOrder: 0, father: { shotokuwari: 100 } }), 'RangeError');
    eq('[age2] 未知の年齢 age3 は RangeError', errF({ age: 'age3', father: { shotokuwari: 100 } }), 'RangeError');
    // 2歳だけ別額の市（byAge.age2）
    const b2 = calcHoiku(Q(50000, { age: 'age2' }), byAge2);
    eq('[age2] 別額の市: 2歳は byAge の額・理由は 2歳別額', [b2.monthly, b2.reason], [18000, '2歳別額']);
    eq('[age2] 別額の市: 1歳は基本額', calcHoiku(Q(50000, { age: 'age1_2' }), byAge2).monthly, 21750);
    eq('[age2] 別額の市: 選択肢は 0・1歳／2歳', hoikuAgeOptions(byAge2).map((o) => o.key + ':' + o.label), ['age1_2:0・1歳', 'age2:2歳']);
    // 0歳だけ別額（大田型・従来の表示）と、0歳も2歳も別
    eq('[age2] 0歳別額だけの市: 選択肢は従来どおり 0歳／1・2歳', hoikuAgeOptions(cityA).map((o) => o.key + ':' + o.label), ['age0:0歳', 'age1_2:1・2歳']);
    eq('[age2] 0歳別額＋2歳無料: 選択肢は 0歳／1歳／2歳', hoikuAgeOptions(Object.assign({}, cityA, { freePolicy: { ages: ['age2'] } })).map((o) => o.key + ':' + o.label), ['age0:0歳', 'age1_2:1歳', 'age2:2歳']);
    // 検証
    eq('[age2] validateBrackets: 正しい freePolicy.ages は通る', validateBrackets(free2), []);
    eq('[age2] validateBrackets: 不明な年齢キーを拒む', validateBrackets(Object.assign({}, base, { freePolicy: { ages: ['age3'] } })).some((m) => /freePolicy\.ages/.test(m)), true);
    eq('[age2] validateBrackets: 空の ages を拒む', validateBrackets(Object.assign({}, base, { freePolicy: { ages: [] } })).some((m) => /freePolicy\.ages/.test(m)), true);
    eq('[age2] validateBrackets: byAge の綴り違いを拒む', validateBrackets(Object.assign({}, base, { brackets: base.brackets.map((b) => (b.level === 3 ? Object.assign({}, b, { byAge: { age_2: 0 } }) : b)) })).some((m) => /byAge のキー/.test(m)), true);
  }

  console.log(`\n結果: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exitCode = 1;
}

runSelfTest();
