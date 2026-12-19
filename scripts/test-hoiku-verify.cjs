// 検証ゲート②: 公式表×サンプル指数の照合（test-hoiku-verify）
// calcHoiku が「指数→月額」を公式どおり返すかをケース照合。
// 実行: node tests/test-hoiku-verify.js
//
// ⚠️ 現状の CASES はフィクスチャ由来の代表ケース（政令市6/8・0歳別額・ひとり親・第2子無償を優先）。
//    実自治体データを収集したら、公式表から読んだ (指数, 時間区分, 年齢, 多子, 月額) を CASES に転記して増やす。
//    転記の際は「指数=市民税所得割の合算」「政令市は通知書8%なら isSeireiNotice:true」に注意。
'use strict';

const fs = require('fs');
const path = require('path');
const { calcHoiku, validateBrackets } = require('../js/core/hoiku.js');
const { generalCity, seireiCity, tokyoFree, secondFree } = require('./fixtures.cjs');

// --- 実自治体: 大田区(13111) 公式利用者負担額基準額表 ---
// ライブは status:"free"(東京都無償化・第1子から0円)。ここでは無償化の下地=区の基準額表(baseTable)を
// エンジンで検証する。free フラグを外して brackets を実走査させた muni を構築。
// 出典: https://www.city.ota.tokyo.jp/seikatsu/kodomo/hoiku/hoikuryo/ketteihouhou.html
const _otaFile = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/ota/hoiku-2026.json'), 'utf8'));
const otaBase = {
  cityCode: _otaFile.cityCode, citySlug: _otaFile.citySlug, cityName: _otaFile.cityName,
  prefSlug: _otaFile.prefSlug, fiscalYear: _otaFile.fiscalYear, system: 'hoiku', schemaVersion: '1.0',
  status: 'verified', fiscalSwitch: _otaFile.baseTable.fiscalSwitch, seireiConversion: false,
  brackets: _otaFile.baseTable.brackets, multiChild: _otaFile.baseTable.multiChild,
  hitorioya: _otaFile.baseTable.hitorioya,
};

// --- 実自治体: 大阪市(27100) 令和8年度 大阪市保育料金額表(0〜2歳児クラス・R8.4〜8月分) ---
// ライブは status:"free"(R8.9〜 0〜2歳児クラス全員無償・市独自)。下地=市の金額表(baseTable)をエンジンで検証。
// 政令市(6/8補正)。第2子以降=全世帯0(R6.9〜)。ひとり親世帯等=第3〜第9階層(<77,101)に代替実額・第2子0。第8を57,700で8A/8B分割(同額)。
// 出典: https://www.city.osaka.lg.jp/kodomo/page/0000501253.html (2026-10-22 取得)
const _osakaFile = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/osaka/hoiku-2026.json'), 'utf8'));
const osakaBase = {
  cityCode: _osakaFile.cityCode, citySlug: _osakaFile.citySlug, cityName: _osakaFile.cityName,
  prefSlug: _osakaFile.prefSlug, fiscalYear: _osakaFile.fiscalYear, system: 'hoiku', schemaVersion: '1.0',
  status: 'verified', fiscalSwitch: _osakaFile.baseTable.fiscalSwitch, seireiConversion: _osakaFile.baseTable.seireiConversion,
  brackets: _osakaFile.baseTable.brackets, multiChild: _osakaFile.baseTable.multiChild,
};

// --- 実自治体: 横浜市(14100) 令和8年度 利用料金表(3号認定・認可保育所) ---
// 政令市。保育料は税源移譲前6%相当で判定(公式)。第2子=明示実額(child2)、ひとり親=E階層 実額付け替え。
// これは status:"verified" のライブ課金自治体(神奈川・都無償化の対象外)。data ファイルをそのまま使う。
// 出典: https://www.city.yokohama.lg.jp/.../0070_20260123.pdf
const yokohama = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/yokohama/hoiku-2026.json'), 'utf8'));

// --- 実自治体: 京都市(26100) 令和8年度 表A/B/C(0-2歳・3号) ---
// 政令市。timeBand 7区分(短時間+標準6段) × facility A/B/C。第2子以降=全階層無償・ひとり親(≤第9階層)=はぐくみ応援額。
// 出典: 表A/B/C https://www.city.kyoto.lg.jp/hagukumi/page/0000178518.html (hyoua/b/c.pdf・2026-07-06取得)
const kyoto = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/kyoto/hoiku-2026.json'), 'utf8'));

// --- 実自治体: 名古屋市(23100) 2・3号認定 3歳未満児 ---
// 政令市。施設区分なし単一表・素の階層照合(seireiConversion:false=6/8補正なし。入力の所得割が税源移譲前基準)。
// C1均等割=有料5,700(maxShotokuwari:0)。ひとり親=C1-C3半額/C4-C7a(77,101未満)3,800円・2人目0。多子=2人目1/2・3人目0。
// 出典: 名古屋市 基準月額表(r7mimannjihoikuryou.pdf)+公式シミュレータ。独立3ソースで全セル突合済(2026-07-06)。
const nagoya = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/nagoya/hoiku-2026.json'), 'utf8'));

// --- 実自治体: 神戸市(28100) 施行細則別表 3歳未満児 ---
// 政令市(6/8補正)。第2子=明示実額(child2)・第3子0。ひとり親(要保護者等)=C:6,100/D1-D2a:9,000・第2子0/D2b:第1子は基準額・第2子0。D2を77,100分割。
const kobe = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/kobe/hoiku-2026.json'), 'utf8'));

// --- 実自治体: 茅ヶ崎市(14207) 保育料（利用者負担額）基準額表（令和元年10月1日〜）0〜2歳児クラス ---
// 一般市（6/8補正なし）。C=均等割のみ課税 6,700（maxShotokuwari:0）。第2子=表の金額の半額・第3子以降 0。
// ひとり親世帯等=C〜D5(77,101未満)に枠内の額・第2子以降 0。77,101以上は通常の額。
// 期待値は市の PDF の表から直接読んだ額（データファイルからは写していない）。
// 出典: https://www.city.chigasaki.kanagawa.jp/_res/projects/default_project/_page_/001/004/734/201910hoikuryo.pdf (2026-11-27 取得)
//       「保育所等のしおり」令和7年9月11日発行・令和8年9月11日発行の基準額表と同額
const chigasaki = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/chigasaki/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, 階層 level, 標準時間, 短時間, ひとり親 標準, ひとり親 短時間]（表の各行の範囲内の 1 点）
const CHIGASAKI_TABLE = [
  [0, 3, 6700, 6700, 3350, 3350],
  [30000, 4, 7800, 7600, 3900, 3800],
  [50000, 5, 12000, 11700, 6000, 5850],
  [55000, 6, 15200, 14900, 7600, 7450],
  [60000, 7, 17700, 17300, 8850, 8650],
  [70000, 8, 19800, 19400, 9000, 9000],
  [78000, 9, 19800, 19400, null, null],
  [90000, 10, 24800, 24300, null, null],
  [100000, 11, 31800, 31200, null, null],
  [150000, 12, 39300, 38600, null, null],
  [170000, 13, 41900, 41100, null, null],
  [200000, 14, 46900, 46100, null, null],
  [230000, 15, 49200, 48300, null, null],
  [280000, 16, 54300, 53300, null, null],
  [330000, 17, 56300, 55300, null, null],
  [380000, 18, 58300, 57300, null, null],
  [500000, 19, 72800, 71500, null, null],
];
const chigasakiCases = [];
for (const [idx, level, std, sh, hStd, hSh] of CHIGASAKI_TABLE) {
  const f = { father: { shotokuwari: idx } };
  chigasakiCases.push({ name: `茅ヶ崎:所得割${idx} 第1子 標準=${std}`, muni: chigasaki, input: { ...f }, expected: { monthly: std, level } });
  chigasakiCases.push({ name: `茅ヶ崎:所得割${idx} 第1子 短時間=${sh}`, muni: chigasaki, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  chigasakiCases.push({ name: `茅ヶ崎:所得割${idx} 第2子 標準=半額${std / 2}`, muni: chigasaki, input: { ...f, childOrder: 2 }, expected: { monthly: std / 2 } });
  chigasakiCases.push({ name: `茅ヶ崎:所得割${idx} 第2子 短時間=半額${sh / 2}`, muni: chigasaki, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: sh / 2 } });
  chigasakiCases.push({ name: `茅ヶ崎:所得割${idx} 第3子=0`, muni: chigasaki, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  if (hStd != null) {
    chigasakiCases.push({ name: `茅ヶ崎:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: chigasaki, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    chigasakiCases.push({ name: `茅ヶ崎:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: chigasaki, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    chigasakiCases.push({ name: `茅ヶ崎:ひとり親等 所得割${idx} 第2子=0`, muni: chigasaki, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    chigasakiCases.push({ name: `茅ヶ崎:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: chigasaki, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    chigasakiCases.push({ name: `茅ヶ崎:ひとり親等 所得割${idx}(77,101以上) 第2子=半額${std / 2}`, muni: chigasaki, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: std / 2 } });
  }
}
chigasakiCases.push(
  { name: '茅ヶ崎:生活保護世帯等=0', muni: chigasaki, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '茅ヶ崎:非課税=0', muni: chigasaki, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '茅ヶ崎:境界 所得割1→D1=7800', muni: chigasaki, input: { father: { shotokuwari: 1 } }, expected: { monthly: 7800, level: 4 } },
  { name: '茅ヶ崎:境界 48,599→D1=7800', muni: chigasaki, input: { father: { shotokuwari: 48599 } }, expected: { monthly: 7800, level: 4 } },
  { name: '茅ヶ崎:境界 48,600→D2=12000', muni: chigasaki, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 12000, level: 5 } },
  { name: '茅ヶ崎:境界 51,999→D2=12000', muni: chigasaki, input: { father: { shotokuwari: 51999 } }, expected: { monthly: 12000, level: 5 } },
  { name: '茅ヶ崎:境界 52,000→D3=15200', muni: chigasaki, input: { father: { shotokuwari: 52000 } }, expected: { monthly: 15200, level: 6 } },
  { name: '茅ヶ崎:境界 57,000→D4=17700', muni: chigasaki, input: { father: { shotokuwari: 57000 } }, expected: { monthly: 17700, level: 7 } },
  { name: '茅ヶ崎:境界 65,000→D5=19800', muni: chigasaki, input: { father: { shotokuwari: 65000 } }, expected: { monthly: 19800, level: 8 } },
  { name: '茅ヶ崎:ひとり親等 境界 77,100→枠内 9000', muni: chigasaki, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 9000, level: 8 } },
  { name: '茅ヶ崎:ひとり親等 境界 77,101→通常 19800', muni: chigasaki, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 19800, level: 9 } },
  { name: '茅ヶ崎:境界 78,999→D5=19800', muni: chigasaki, input: { father: { shotokuwari: 78999 } }, expected: { monthly: 19800, level: 9 } },
  { name: '茅ヶ崎:境界 79,000→D6=24800', muni: chigasaki, input: { father: { shotokuwari: 79000 } }, expected: { monthly: 24800, level: 10 } },
  { name: '茅ヶ崎:境界 97,000→D7=31800', muni: chigasaki, input: { father: { shotokuwari: 97000 } }, expected: { monthly: 31800, level: 11 } },
  { name: '茅ヶ崎:境界 132,000→D8=39300', muni: chigasaki, input: { father: { shotokuwari: 132000 } }, expected: { monthly: 39300, level: 12 } },
  { name: '茅ヶ崎:境界 169,000→D9=41900', muni: chigasaki, input: { father: { shotokuwari: 169000 } }, expected: { monthly: 41900, level: 13 } },
  { name: '茅ヶ崎:境界 183,000→D10=46900', muni: chigasaki, input: { father: { shotokuwari: 183000 } }, expected: { monthly: 46900, level: 14 } },
  { name: '茅ヶ崎:境界 214,000→D11=49200', muni: chigasaki, input: { father: { shotokuwari: 214000 } }, expected: { monthly: 49200, level: 15 } },
  { name: '茅ヶ崎:境界 253,000→D12=54300', muni: chigasaki, input: { father: { shotokuwari: 253000 } }, expected: { monthly: 54300, level: 16 } },
  { name: '茅ヶ崎:境界 301,000→D13=56300', muni: chigasaki, input: { father: { shotokuwari: 301000 } }, expected: { monthly: 56300, level: 17 } },
  { name: '茅ヶ崎:境界 358,000→D14=58300', muni: chigasaki, input: { father: { shotokuwari: 358000 } }, expected: { monthly: 58300, level: 18 } },
  { name: '茅ヶ崎:境界 396,999→D14=58300', muni: chigasaki, input: { father: { shotokuwari: 396999 } }, expected: { monthly: 58300, level: 18 } },
  { name: '茅ヶ崎:境界 397,000→D15=72800', muni: chigasaki, input: { father: { shotokuwari: 397000 } }, expected: { monthly: 72800, level: 19 } },
  { name: '茅ヶ崎:父母の合算 40,000+40,000=80,000→D6=24800', muni: chigasaki, input: { father: { shotokuwari: 40000 }, mother: { shotokuwari: 40000 } }, expected: { monthly: 24800, level: 10 } },
  { name: '茅ヶ崎:57,700未満は在園していない年上の子も数える（55,000・1人）→第2子 7600', muni: chigasaki, input: { father: { shotokuwari: 55000 }, olderNotEnrolled: 1 }, expected: { monthly: 7600 } },
  { name: '茅ヶ崎:57,700以上は在園していない年上の子を数えない（60,000・1人）→第1子 17700', muni: chigasaki, input: { father: { shotokuwari: 60000 }, olderNotEnrolled: 1 }, expected: { monthly: 17700 } },
  { name: '茅ヶ崎:ひとり親等 77,101未満は在園していない年上の子も数える（70,000・1人）→第2子 0', muni: chigasaki, input: { father: { shotokuwari: 70000 }, hitorioya: true, olderNotEnrolled: 1 }, expected: { monthly: 0 } },
  { name: '茅ヶ崎:6/8補正なし（一般市）48,600→D2=12000', muni: chigasaki, input: { father: { shotokuwari: 48600 }, isSeireiNotice: true }, expected: { monthly: 12000, level: 5 } },
);

// --- 実自治体: 川口市(11203) 川口市利用者負担（保育料）徴収基準表 0〜2歳児クラス ---
// 中核市（6/8補正なし）。第3階層=均等割のみ課税 6,000（maxShotokuwari:0）。上から2番目=半額・上から3番目以降 0。
// 母子（父子）世帯等=第3〜第6階層(77,101未満)は 2,000 / 1,900・上から2番目以降 0。77,101以上は通常の額。
// 第6階層(58,700以上97,000未満)は 77,101 で 2 段に分けてある（level 6・7。金額は同じ）。
// 期待値は市の PDF の表から直接読んだ額（データファイルからは写していない）。
// 出典: https://www.city.kawaguchi.lg.jp/material/files/group/79/tyousyuukijunnhyou_R4.pdf (2026-12-09 取得)
//       「保育施設利用のご案内」(R8hoikushisetsuriyounogoannnai.pdf) 38ページの保育料徴収基準表と同額
const kawaguchi = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/kawaguchi/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, 階層 level, 標準時間, 短時間, 母子（父子）世帯等の枠内か]（表の各行の範囲内の 1 点）
const KAWAGUCHI_TABLE = [
  [0, 3, 6000, 5800, true],
  [30000, 4, 9000, 8800, true],
  [50000, 5, 12500, 12200, true],
  [70000, 6, 19500, 19100, true],
  [90000, 7, 19500, 19100, false],
  [100000, 8, 33000, 32400, false],
  [150000, 9, 44000, 43200, false],
  [200000, 10, 54000, 53000, false],
  [230000, 11, 57000, 56000, false],
  [280000, 12, 60000, 58900, false],
  [330000, 13, 63000, 61900, false],
  [380000, 14, 66000, 64800, false],
  [500000, 15, 69000, 67800, false],
];
const kawaguchiCases = [];
for (const [idx, level, std, sh, boshi] of KAWAGUCHI_TABLE) {
  const f = { father: { shotokuwari: idx } };
  kawaguchiCases.push({ name: `川口:所得割${idx} 第1子 標準=${std}`, muni: kawaguchi, input: { ...f }, expected: { monthly: std, level } });
  kawaguchiCases.push({ name: `川口:所得割${idx} 第1子 短時間=${sh}`, muni: kawaguchi, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  kawaguchiCases.push({ name: `川口:所得割${idx} 第2子 標準=半額${std / 2}`, muni: kawaguchi, input: { ...f, childOrder: 2 }, expected: { monthly: std / 2 } });
  kawaguchiCases.push({ name: `川口:所得割${idx} 第2子 短時間=半額${sh / 2}`, muni: kawaguchi, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: sh / 2 } });
  kawaguchiCases.push({ name: `川口:所得割${idx} 第3子=0`, muni: kawaguchi, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  if (boshi) {
    kawaguchiCases.push({ name: `川口:母子世帯等 所得割${idx} 第1子 標準=2000`, muni: kawaguchi, input: { ...f, hitorioya: true }, expected: { monthly: 2000, level } });
    kawaguchiCases.push({ name: `川口:母子世帯等 所得割${idx} 第1子 短時間=1900`, muni: kawaguchi, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: 1900, level } });
    kawaguchiCases.push({ name: `川口:母子世帯等 所得割${idx} 第2子=0`, muni: kawaguchi, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    kawaguchiCases.push({ name: `川口:母子世帯等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: kawaguchi, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    kawaguchiCases.push({ name: `川口:母子世帯等 所得割${idx}(77,101以上) 第2子=半額${std / 2}`, muni: kawaguchi, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: std / 2 } });
  }
}
kawaguchiCases.push(
  { name: '川口:生活保護受給世帯=0', muni: kawaguchi, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '川口:非課税世帯=0', muni: kawaguchi, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '川口:境界 所得割1→第4階層=9000', muni: kawaguchi, input: { father: { shotokuwari: 1 } }, expected: { monthly: 9000, level: 4 } },
  { name: '川口:境界 48,599→第4階層=9000', muni: kawaguchi, input: { father: { shotokuwari: 48599 } }, expected: { monthly: 9000, level: 4 } },
  { name: '川口:境界 48,600→第5階層=12500', muni: kawaguchi, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 12500, level: 5 } },
  { name: '川口:境界 58,699→第5階層=12500', muni: kawaguchi, input: { father: { shotokuwari: 58699 } }, expected: { monthly: 12500, level: 5 } },
  { name: '川口:境界 58,700→第6階層=19500', muni: kawaguchi, input: { father: { shotokuwari: 58700 } }, expected: { monthly: 19500, level: 6 } },
  { name: '川口:母子世帯等 境界 77,100→枠内 2000', muni: kawaguchi, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 2000, level: 6 } },
  { name: '川口:母子世帯等 境界 77,101→通常 19500', muni: kawaguchi, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 19500, level: 7 } },
  { name: '川口:境界 96,999→第6階層=19500', muni: kawaguchi, input: { father: { shotokuwari: 96999 } }, expected: { monthly: 19500, level: 7 } },
  { name: '川口:境界 97,000→第7階層=33000', muni: kawaguchi, input: { father: { shotokuwari: 97000 } }, expected: { monthly: 33000, level: 8 } },
  { name: '川口:境界 131,299→第7階層=33000', muni: kawaguchi, input: { father: { shotokuwari: 131299 } }, expected: { monthly: 33000, level: 8 } },
  { name: '川口:境界 131,300→第8階層=44000', muni: kawaguchi, input: { father: { shotokuwari: 131300 } }, expected: { monthly: 44000, level: 9 } },
  { name: '川口:境界 169,000→第9階層=54000', muni: kawaguchi, input: { father: { shotokuwari: 169000 } }, expected: { monthly: 54000, level: 10 } },
  { name: '川口:境界 213,000→第10階層=57000', muni: kawaguchi, input: { father: { shotokuwari: 213000 } }, expected: { monthly: 57000, level: 11 } },
  { name: '川口:境界 257,000→第11階層=60000', muni: kawaguchi, input: { father: { shotokuwari: 257000 } }, expected: { monthly: 60000, level: 12 } },
  { name: '川口:境界 301,000→第12階層=63000', muni: kawaguchi, input: { father: { shotokuwari: 301000 } }, expected: { monthly: 63000, level: 13 } },
  { name: '川口:境界 349,000→第13階層=66000', muni: kawaguchi, input: { father: { shotokuwari: 349000 } }, expected: { monthly: 66000, level: 14 } },
  { name: '川口:境界 396,999→第13階層=66000', muni: kawaguchi, input: { father: { shotokuwari: 396999 } }, expected: { monthly: 66000, level: 14 } },
  { name: '川口:境界 397,000→第14階層=69000', muni: kawaguchi, input: { father: { shotokuwari: 397000 } }, expected: { monthly: 69000, level: 15 } },
  { name: '川口:父母の合算 50,000+50,000=100,000→第7階層=33000', muni: kawaguchi, input: { father: { shotokuwari: 50000 }, mother: { shotokuwari: 50000 } }, expected: { monthly: 33000, level: 8 } },
  { name: '川口:57,700未満は在園していない年上の子も数える（50,000・1人）→上から2番目 6250', muni: kawaguchi, input: { father: { shotokuwari: 50000 }, olderNotEnrolled: 1 }, expected: { monthly: 6250 } },
  { name: '川口:57,700以上は在園していない年上の子を数えない（58,000・1人）→一番上 12500', muni: kawaguchi, input: { father: { shotokuwari: 58000 }, olderNotEnrolled: 1 }, expected: { monthly: 12500 } },
  { name: '川口:母子世帯等 77,101未満は在園していない年上の子も数える（70,000・1人）→上から2番目 0', muni: kawaguchi, input: { father: { shotokuwari: 70000 }, hitorioya: true, olderNotEnrolled: 1 }, expected: { monthly: 0 } },
  { name: '川口:6/8補正なし（中核市）48,600→第5階層=12500', muni: kawaguchi, input: { father: { shotokuwari: 48600 }, isSeireiNotice: true }, expected: { monthly: 12500, level: 5 } },
);

// --- 実自治体: 船橋市(12204) 船橋市保育料表（保育所等） 3歳未満児 ---
// 中核市（6/8補正なし）。C1=均等割のみ課税 7,800（maxShotokuwari:0）。第2子=表の「第2子（半額保育料）」の実額・第3子以降 0。
// 生計を一にしている子を年長の順に数える（在籍・年齢・所得を問わない＝household-all）。
// ひとり親世帯等=C1〜D2-1(77,101未満)は枠内の額・第2子以降 0。77,101以上は通常の額。
// 「第2子（半額保育料の特例）」（世帯の月額 70,000円まで）はデータに入れていない。
// 期待値は市の PDF の表から直接読んだ額（データファイルからは写していない）。
// 出典: https://www.city.funabashi.lg.jp/kodomo/hoiku/002/hoikuryouhyou_d/fil/hyoujunhoikuryou.pdf (2026-12-10 取得)
const funabashi = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/funabashi/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]
const FUNABASHI_TABLE = [
  [0, 3, 7800, 7660, 3900, 3830, 3770, 3770],
  [20000, 4, 8950, 8790, 4470, 4390, 4320, 4320],
  [40000, 5, 10100, 9920, 5050, 4960, 4480, 4480],
  [50000, 6, 15000, 14740, 7500, 7370, 4480, 4480],
  [60000, 7, 15000, 14740, 7500, 7370, 4480, 4480],
  [75000, 8, 20100, 19750, 10050, 9870, 6000, 6000],
  [80000, 9, 20100, 19750, 10050, 9870, null, null],
  [100000, 10, 25000, 24570, 12500, 12280, null, null],
  [120000, 11, 29000, 28500, 14500, 14250, null, null],
  [140000, 12, 33000, 32430, 16500, 16210, null, null],
  [160000, 13, 37000, 36370, 18500, 18180, null, null],
  [180000, 14, 42700, 41970, 21350, 20980, null, null],
  [220000, 15, 46700, 45900, 23350, 22950, null, null],
  [250000, 16, 50800, 49930, 25400, 24960, null, null],
  [280000, 17, 54900, 53960, 27450, 26980, null, null],
  [320000, 18, 57500, 56520, 28750, 28260, null, null],
  [400000, 19, 60000, 58980, 30000, 29490, null, null],
];
const funabashiCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of FUNABASHI_TABLE) {
  const f = { father: { shotokuwari: idx } };
  funabashiCases.push({ name: `船橋:所得割${idx} 第1子 標準=${std}`, muni: funabashi, input: { ...f }, expected: { monthly: std, level } });
  funabashiCases.push({ name: `船橋:所得割${idx} 第1子 短時間=${sh}`, muni: funabashi, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  funabashiCases.push({ name: `船橋:所得割${idx} 第2子 標準=${c2std}`, muni: funabashi, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  funabashiCases.push({ name: `船橋:所得割${idx} 第2子 短時間=${c2sh}`, muni: funabashi, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  funabashiCases.push({ name: `船橋:所得割${idx} 第3子=0`, muni: funabashi, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  funabashiCases.push({ name: `船橋:所得割${idx} 在園していない年上の子1人→第2子 標準=${c2std}`, muni: funabashi, input: { ...f, olderNotEnrolled: 1 }, expected: { monthly: c2std } });
  funabashiCases.push({ name: `船橋:所得割${idx} 在園していない年上の子2人→第3子=0`, muni: funabashi, input: { ...f, olderNotEnrolled: 2 }, expected: { monthly: 0 } });
  if (hStd != null) {
    funabashiCases.push({ name: `船橋:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: funabashi, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    funabashiCases.push({ name: `船橋:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: funabashi, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    funabashiCases.push({ name: `船橋:ひとり親等 所得割${idx} 第2子=0`, muni: funabashi, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    funabashiCases.push({ name: `船橋:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: funabashi, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    funabashiCases.push({ name: `船橋:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: funabashi, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
funabashiCases.push(
  { name: '船橋:生活保護世帯等=0', muni: funabashi, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '船橋:非課税世帯=0', muni: funabashi, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '船橋:境界 所得割1→C2=8950', muni: funabashi, input: { father: { shotokuwari: 1 } }, expected: { monthly: 8950, level: 4 } },
  { name: '船橋:境界 24,299→C2=8950', muni: funabashi, input: { father: { shotokuwari: 24299 } }, expected: { monthly: 8950, level: 4 } },
  { name: '船橋:境界 24,300→C3=10100', muni: funabashi, input: { father: { shotokuwari: 24300 } }, expected: { monthly: 10100, level: 5 } },
  { name: '船橋:境界 48,600→D1-1=15000', muni: funabashi, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 15000, level: 6 } },
  { name: '船橋:境界 57,700→D1-2=15000', muni: funabashi, input: { father: { shotokuwari: 57700 } }, expected: { monthly: 15000, level: 7 } },
  { name: '船橋:境界 72,799→D1-2=15000', muni: funabashi, input: { father: { shotokuwari: 72799 } }, expected: { monthly: 15000, level: 7 } },
  { name: '船橋:境界 72,800→D2-1=20100', muni: funabashi, input: { father: { shotokuwari: 72800 } }, expected: { monthly: 20100, level: 8 } },
  { name: '船橋:ひとり親等 境界 77,100→枠内 6000', muni: funabashi, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 6000, level: 8 } },
  { name: '船橋:ひとり親等 境界 77,101→通常 20100', muni: funabashi, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 20100, level: 9 } },
  { name: '船橋:境界 96,999→D2-2=20100', muni: funabashi, input: { father: { shotokuwari: 96999 } }, expected: { monthly: 20100, level: 9 } },
  { name: '船橋:境界 97,000→D3=25000', muni: funabashi, input: { father: { shotokuwari: 97000 } }, expected: { monthly: 25000, level: 10 } },
  { name: '船橋:境界 115,000→D4=29000', muni: funabashi, input: { father: { shotokuwari: 115000 } }, expected: { monthly: 29000, level: 11 } },
  { name: '船橋:境界 133,000→D5=33000', muni: funabashi, input: { father: { shotokuwari: 133000 } }, expected: { monthly: 33000, level: 12 } },
  { name: '船橋:境界 151,000→D6=37000', muni: funabashi, input: { father: { shotokuwari: 151000 } }, expected: { monthly: 37000, level: 13 } },
  { name: '船橋:境界 169,000→D7=42700', muni: funabashi, input: { father: { shotokuwari: 169000 } }, expected: { monthly: 42700, level: 14 } },
  { name: '船橋:境界 202,000→D8=46700', muni: funabashi, input: { father: { shotokuwari: 202000 } }, expected: { monthly: 46700, level: 15 } },
  { name: '船橋:境界 235,000→D9=50800', muni: funabashi, input: { father: { shotokuwari: 235000 } }, expected: { monthly: 50800, level: 16 } },
  { name: '船橋:境界 268,000→D10=54900', muni: funabashi, input: { father: { shotokuwari: 268000 } }, expected: { monthly: 54900, level: 17 } },
  { name: '船橋:境界 301,000→D11=57500', muni: funabashi, input: { father: { shotokuwari: 301000 } }, expected: { monthly: 57500, level: 18 } },
  { name: '船橋:境界 348,999→D11=57500', muni: funabashi, input: { father: { shotokuwari: 348999 } }, expected: { monthly: 57500, level: 18 } },
  { name: '船橋:境界 349,000→D12=60000', muni: funabashi, input: { father: { shotokuwari: 349000 } }, expected: { monthly: 60000, level: 19 } },
  { name: '船橋:父母の合算 90,000+90,000=180,000→D7=42700', muni: funabashi, input: { father: { shotokuwari: 90000 }, mother: { shotokuwari: 90000 } }, expected: { monthly: 42700, level: 14 } },
  { name: '船橋:ひとり親等 77,101未満・在園していない年上の子1人→第2子 0', muni: funabashi, input: { father: { shotokuwari: 70000 }, hitorioya: true, olderNotEnrolled: 1 }, expected: { monthly: 0 } },
  { name: '船橋:6/8補正なし（中核市）48,600→D1-1=15000', muni: funabashi, input: { father: { shotokuwari: 48600 }, isSeireiNotice: true }, expected: { monthly: 15000, level: 6 } },
);

// --- 実自治体: 姫路市(28201) 2号・3号認定利用者負担額（保育料） 利用者負担額一覧表 ---
// 中核市（6/8補正なし）。均等割のみ課税の段は無く、所得割課税額 48,600円未満の段（13,500）に入る。第2子=〈〉内の額（半額）・3人目以降 0。
// ひとり親世帯又は在宅障害者のいる世帯=所得割課税額 77,100円以下は第1子 9,000（48,600円未満は〈〉内の額）・2人目以降 0。
// 79,000円未満の段は 77,101 で 2 段に分けてある（level 5・6。金額は同じ）。
// 期待値は市のページの表から直接読んだ額（データファイルからは写していない）。
// 出典: https://www.city.himeji.lg.jp/waku2child/0000031626.html (2026-12-10 取得)
const himeji = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/himeji/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]（表の各行の範囲内の 1 点）
const HIMEJI_TABLE = [
  [0, 3, 13500, 13300, 6750, 6650, 6750, 6650],
  [30000, 3, 13500, 13300, 6750, 6650, 6750, 6650],
  [50000, 4, 19600, 19300, 9800, 9650, 9000, 9000],
  [70000, 5, 24000, 23600, 12000, 11800, 9000, 9000],
  [78000, 6, 24000, 23600, 12000, 11800, null, null],
  [90000, 7, 28000, 27500, 14000, 13750, null, null],
  [100000, 8, 33000, 32400, 16500, 16200, null, null],
  [130000, 9, 39500, 38800, 19750, 19400, null, null],
  [150000, 10, 43500, 42800, 21750, 21400, null, null],
  [200000, 11, 48000, 47200, 24000, 23600, null, null],
  [250000, 12, 53000, 52100, 26500, 26050, null, null],
  [350000, 13, 56500, 55500, 28250, 27750, null, null],
  [500000, 14, 61000, 60000, 30500, 30000, null, null],
];
const himejiCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of HIMEJI_TABLE) {
  const f = { father: { shotokuwari: idx } };
  himejiCases.push({ name: `姫路:所得割${idx} 第1子 標準=${std}`, muni: himeji, input: { ...f }, expected: { monthly: std, level } });
  himejiCases.push({ name: `姫路:所得割${idx} 第1子 短時間=${sh}`, muni: himeji, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  himejiCases.push({ name: `姫路:所得割${idx} 第2子 標準=${c2std}`, muni: himeji, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  himejiCases.push({ name: `姫路:所得割${idx} 第2子 短時間=${c2sh}`, muni: himeji, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  himejiCases.push({ name: `姫路:所得割${idx} 第3子=0`, muni: himeji, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  if (hStd != null) {
    himejiCases.push({ name: `姫路:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: himeji, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    himejiCases.push({ name: `姫路:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: himeji, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    himejiCases.push({ name: `姫路:ひとり親等 所得割${idx} 第2子=0`, muni: himeji, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    himejiCases.push({ name: `姫路:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: himeji, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    himejiCases.push({ name: `姫路:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: himeji, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
himejiCases.push(
  { name: '姫路:生活保護世帯=0', muni: himeji, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '姫路:非課税世帯=0', muni: himeji, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '姫路:境界 48,599→13500', muni: himeji, input: { father: { shotokuwari: 48599 } }, expected: { monthly: 13500, level: 3 } },
  { name: '姫路:境界 48,600→19600', muni: himeji, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 19600, level: 4 } },
  { name: '姫路:境界 58,999→19600', muni: himeji, input: { father: { shotokuwari: 58999 } }, expected: { monthly: 19600, level: 4 } },
  { name: '姫路:境界 59,000→24000', muni: himeji, input: { father: { shotokuwari: 59000 } }, expected: { monthly: 24000, level: 5 } },
  { name: '姫路:ひとり親等 境界 48,599→〈〉内 6750', muni: himeji, input: { father: { shotokuwari: 48599 }, hitorioya: true }, expected: { monthly: 6750, level: 3 } },
  { name: '姫路:ひとり親等 境界 48,600→9000', muni: himeji, input: { father: { shotokuwari: 48600 }, hitorioya: true }, expected: { monthly: 9000, level: 4 } },
  { name: '姫路:ひとり親等 境界 77,100→9000', muni: himeji, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 9000, level: 5 } },
  { name: '姫路:ひとり親等 境界 77,101→通常 24000', muni: himeji, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 24000, level: 6 } },
  { name: '姫路:境界 78,999→24000', muni: himeji, input: { father: { shotokuwari: 78999 } }, expected: { monthly: 24000, level: 6 } },
  { name: '姫路:境界 79,000→28000', muni: himeji, input: { father: { shotokuwari: 79000 } }, expected: { monthly: 28000, level: 7 } },
  { name: '姫路:境界 97,000→33000', muni: himeji, input: { father: { shotokuwari: 97000 } }, expected: { monthly: 33000, level: 8 } },
  { name: '姫路:境界 121,000→39500', muni: himeji, input: { father: { shotokuwari: 121000 } }, expected: { monthly: 39500, level: 9 } },
  { name: '姫路:境界 145,000→43500', muni: himeji, input: { father: { shotokuwari: 145000 } }, expected: { monthly: 43500, level: 10 } },
  { name: '姫路:境界 169,000→48000', muni: himeji, input: { father: { shotokuwari: 169000 } }, expected: { monthly: 48000, level: 11 } },
  { name: '姫路:境界 230,000→53000', muni: himeji, input: { father: { shotokuwari: 230000 } }, expected: { monthly: 53000, level: 12 } },
  { name: '姫路:境界 301,000→56500', muni: himeji, input: { father: { shotokuwari: 301000 } }, expected: { monthly: 56500, level: 13 } },
  { name: '姫路:境界 396,999→56500', muni: himeji, input: { father: { shotokuwari: 396999 } }, expected: { monthly: 56500, level: 13 } },
  { name: '姫路:境界 397,000→61000', muni: himeji, input: { father: { shotokuwari: 397000 } }, expected: { monthly: 61000, level: 14 } },
  { name: '姫路:父母の合算 60,000+60,000=120,000→33000', muni: himeji, input: { father: { shotokuwari: 60000 }, mother: { shotokuwari: 60000 } }, expected: { monthly: 33000, level: 8 } },
  { name: '姫路:57,700未満は在園していない年上の子も数える（50,000・1人）→第2子 9800', muni: himeji, input: { father: { shotokuwari: 50000 }, olderNotEnrolled: 1 }, expected: { monthly: 9800 } },
  { name: '姫路:57,700以上は在園していない年上の子を数えない（58,000・1人）→第1子 19600', muni: himeji, input: { father: { shotokuwari: 58000 }, olderNotEnrolled: 1 }, expected: { monthly: 19600 } },
  { name: '姫路:ひとり親等 77,100以下は在園していない年上の子も数える（70,000・1人）→第2子 0', muni: himeji, input: { father: { shotokuwari: 70000 }, hitorioya: true, olderNotEnrolled: 1 }, expected: { monthly: 0 } },
  { name: '姫路:6/8補正なし（中核市）48,600→19600', muni: himeji, input: { father: { shotokuwari: 48600 }, isSeireiNotice: true }, expected: { monthly: 19600, level: 4 } },
);

// --- 実自治体: 岐阜市(21201) 保育料金表（0〜2歳児クラス） ---
// 中核市（6/8補正なし）。均等割のみ課税の段は無く、所得割額 48,600円未満の第3階層（14,900）に入る。2番目=半額・3番目以降 0。
// ひとり親世帯等の認定世帯=第3階層と第4階層(77,100円以下)は 5,000・2番目以降 0。
// 第4階層(48,600以上97,000未満)は 77,101 で 2 段に分けてある（level 4・5。金額は同じ）。
// 期待値は市の保育料金表 PDF から直接読んだ額（データファイルは条例の別表から作っており、写していない）。
// 出典: https://www.city.gifu.lg.jp/_res/projects/default_project/_page_/001/003/706/hoikuryoukinnhyou.pdf (2026-12-10 取得)
const gifu = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/gifu/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]（表の各行の範囲内の 1 点）
const GIFU_TABLE = [
  [0, 3, 14900, 14700, 7450, 7350, 5000, 5000],
  [30000, 3, 14900, 14700, 7450, 7350, 5000, 5000],
  [60000, 4, 23000, 22700, 11500, 11350, 5000, 5000],
  [90000, 5, 23000, 22700, 11500, 11350, null, null],
  [120000, 6, 32000, 31600, 16000, 15800, null, null],
  [200000, 7, 48000, 47300, 24000, 23650, null, null],
  [350000, 8, 53300, 52500, 26650, 26250, null, null],
  [500000, 9, 62000, 61000, 31000, 30500, null, null],
];
const gifuCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of GIFU_TABLE) {
  const f = { father: { shotokuwari: idx } };
  gifuCases.push({ name: `岐阜:所得割${idx} 第1子 標準=${std}`, muni: gifu, input: { ...f }, expected: { monthly: std, level } });
  gifuCases.push({ name: `岐阜:所得割${idx} 第1子 短時間=${sh}`, muni: gifu, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  gifuCases.push({ name: `岐阜:所得割${idx} 第2子 標準=${c2std}`, muni: gifu, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  gifuCases.push({ name: `岐阜:所得割${idx} 第2子 短時間=${c2sh}`, muni: gifu, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  gifuCases.push({ name: `岐阜:所得割${idx} 第3子=0`, muni: gifu, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  if (hStd != null) {
    gifuCases.push({ name: `岐阜:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: gifu, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    gifuCases.push({ name: `岐阜:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: gifu, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    gifuCases.push({ name: `岐阜:ひとり親等 所得割${idx} 第2子=0`, muni: gifu, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    gifuCases.push({ name: `岐阜:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: gifu, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    gifuCases.push({ name: `岐阜:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: gifu, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
gifuCases.push(
  { name: '岐阜:生活保護世帯等=0', muni: gifu, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '岐阜:非課税世帯=0', muni: gifu, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '岐阜:境界 48,599→第3階層=14900', muni: gifu, input: { father: { shotokuwari: 48599 } }, expected: { monthly: 14900, level: 3 } },
  { name: '岐阜:境界 48,600→第4階層=23000', muni: gifu, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 23000, level: 4 } },
  { name: '岐阜:ひとり親等 境界 77,100→5000', muni: gifu, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 5000, level: 4 } },
  { name: '岐阜:ひとり親等 境界 77,101→通常 23000', muni: gifu, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 23000, level: 5 } },
  { name: '岐阜:境界 96,999→第4階層=23000', muni: gifu, input: { father: { shotokuwari: 96999 } }, expected: { monthly: 23000, level: 5 } },
  { name: '岐阜:境界 97,000→第5階層=32000', muni: gifu, input: { father: { shotokuwari: 97000 } }, expected: { monthly: 32000, level: 6 } },
  { name: '岐阜:境界 168,999→第5階層=32000', muni: gifu, input: { father: { shotokuwari: 168999 } }, expected: { monthly: 32000, level: 6 } },
  { name: '岐阜:境界 169,000→第6階層=48000', muni: gifu, input: { father: { shotokuwari: 169000 } }, expected: { monthly: 48000, level: 7 } },
  { name: '岐阜:境界 301,000→第7階層=53300', muni: gifu, input: { father: { shotokuwari: 301000 } }, expected: { monthly: 53300, level: 8 } },
  { name: '岐阜:境界 396,999→第7階層=53300', muni: gifu, input: { father: { shotokuwari: 396999 } }, expected: { monthly: 53300, level: 8 } },
  { name: '岐阜:境界 397,000→第8階層=62000', muni: gifu, input: { father: { shotokuwari: 397000 } }, expected: { monthly: 62000, level: 9 } },
  { name: '岐阜:父母の合算 170,000+50,000=220,000→第6階層=48000（市の試算例）', muni: gifu, input: { father: { shotokuwari: 170000 }, mother: { shotokuwari: 50000 } }, expected: { monthly: 48000, level: 7 } },
  { name: '岐阜:57,700未満は在園していない年上の子も数える（50,000・1人）→2番目 11500', muni: gifu, input: { father: { shotokuwari: 50000 }, olderNotEnrolled: 1 }, expected: { monthly: 11500 } },
  { name: '岐阜:57,700以上は在園していない年上の子を数えない（58,000・1人）→1番目 23000', muni: gifu, input: { father: { shotokuwari: 58000 }, olderNotEnrolled: 1 }, expected: { monthly: 23000 } },
  { name: '岐阜:ひとり親等 77,101未満は在園していない年上の子も数える（70,000・1人）→2番目 0', muni: gifu, input: { father: { shotokuwari: 70000 }, hitorioya: true, olderNotEnrolled: 1 }, expected: { monthly: 0 } },
  { name: '岐阜:6/8補正なし（中核市）48,600→第4階層=23000', muni: gifu, input: { father: { shotokuwari: 48600 }, isSeireiNotice: true }, expected: { monthly: 23000, level: 4 } },
);

// --- 実自治体: 松山市(38201) 3号認定子どもの利用者負担額（保育料） ---
// 中核市（6/8補正なし）。C1=市民税均等割世帯 15,000（maxShotokuwari:0）。第2子=半額・第3子以降 0。
// ひとり親世帯・在宅障がい児（者）のいる世帯等=C1〜C4 と C5 の 77,101円未満は第1子 5,500・第2子以降 0。
// C5(74,000以上111,000未満)は 77,101 で 2 段に分けてある（level 7・8。金額は同じ）。
// 期待値は市のページに掲載の PDF（20261026.pdf）から直接読んだ額（データファイルは「入園のてびき」から作っており、写していない）。
// 出典: https://www.city.matsuyama.ehime.jp/kurashi/kosodate/boshi/hoikuichiran/sonota/hoikuryou.files/20261026.pdf (2026-12-10 取得)
const matsuyama = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/matsuyama/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]（表の各行の範囲内の 1 点）
const MATSUYAMA_TABLE = [
  [0, 3, 15000, 14700, 7500, 7350, 5500, 5500],
  [30000, 4, 17500, 17200, 8750, 8600, 5500, 5500],
  [60000, 5, 21000, 20600, 10500, 10300, 5500, 5500],
  [70000, 6, 25000, 24600, 12500, 12300, 5500, 5500],
  [76000, 7, 29000, 28500, 14500, 14250, 5500, 5500],
  [100000, 8, 29000, 28500, 14500, 14250, null, null],
  [115000, 9, 34000, 33400, 17000, 16700, null, null],
  [150000, 10, 38500, 37800, 19250, 18900, null, null],
  [180000, 11, 44000, 43300, 22000, 21650, null, null],
  [205000, 12, 52000, 51100, 26000, 25550, null, null],
  [300000, 13, 54000, 53100, 27000, 26550, null, null],
  [400000, 14, 57000, 56000, 28500, 28000, null, null],
];
const matsuyamaCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of MATSUYAMA_TABLE) {
  const f = { father: { shotokuwari: idx } };
  matsuyamaCases.push({ name: `松山:所得割${idx} 第1子 標準=${std}`, muni: matsuyama, input: { ...f }, expected: { monthly: std, level } });
  matsuyamaCases.push({ name: `松山:所得割${idx} 第1子 短時間=${sh}`, muni: matsuyama, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  matsuyamaCases.push({ name: `松山:所得割${idx} 第2子 標準=${c2std}`, muni: matsuyama, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  matsuyamaCases.push({ name: `松山:所得割${idx} 第2子 短時間=${c2sh}`, muni: matsuyama, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  matsuyamaCases.push({ name: `松山:所得割${idx} 第3子=0`, muni: matsuyama, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  if (hStd != null) {
    matsuyamaCases.push({ name: `松山:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: matsuyama, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    matsuyamaCases.push({ name: `松山:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: matsuyama, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    matsuyamaCases.push({ name: `松山:ひとり親等 所得割${idx} 第2子=0`, muni: matsuyama, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    matsuyamaCases.push({ name: `松山:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: matsuyama, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    matsuyamaCases.push({ name: `松山:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: matsuyama, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
matsuyamaCases.push(
  { name: '松山:生活保護世帯=0', muni: matsuyama, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '松山:非課税世帯=0', muni: matsuyama, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '松山:境界 所得割1→C2=17500', muni: matsuyama, input: { father: { shotokuwari: 1 } }, expected: { monthly: 17500, level: 4 } },
  { name: '松山:境界 55,999→C2=17500', muni: matsuyama, input: { father: { shotokuwari: 55999 } }, expected: { monthly: 17500, level: 4 } },
  { name: '松山:境界 56,000→C3=21000', muni: matsuyama, input: { father: { shotokuwari: 56000 } }, expected: { monthly: 21000, level: 5 } },
  { name: '松山:境界 63,000→C4=25000', muni: matsuyama, input: { father: { shotokuwari: 63000 } }, expected: { monthly: 25000, level: 6 } },
  { name: '松山:境界 74,000→C5=29000', muni: matsuyama, input: { father: { shotokuwari: 74000 } }, expected: { monthly: 29000, level: 7 } },
  { name: '松山:ひとり親等 境界 77,100→5500', muni: matsuyama, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 5500, level: 7 } },
  { name: '松山:ひとり親等 境界 77,101→通常 29000', muni: matsuyama, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 29000, level: 8 } },
  { name: '松山:境界 110,999→C5=29000', muni: matsuyama, input: { father: { shotokuwari: 110999 } }, expected: { monthly: 29000, level: 8 } },
  { name: '松山:境界 111,000→C6=34000', muni: matsuyama, input: { father: { shotokuwari: 111000 } }, expected: { monthly: 34000, level: 9 } },
  { name: '松山:境界 119,000→C7=38500', muni: matsuyama, input: { father: { shotokuwari: 119000 } }, expected: { monthly: 38500, level: 10 } },
  { name: '松山:境界 164,000→C8=44000', muni: matsuyama, input: { father: { shotokuwari: 164000 } }, expected: { monthly: 44000, level: 11 } },
  { name: '松山:境界 201,000→C9=52000', muni: matsuyama, input: { father: { shotokuwari: 201000 } }, expected: { monthly: 52000, level: 12 } },
  { name: '松山:境界 210,000→C10=54000', muni: matsuyama, input: { father: { shotokuwari: 210000 } }, expected: { monthly: 54000, level: 13 } },
  { name: '松山:境界 341,999→C10=54000', muni: matsuyama, input: { father: { shotokuwari: 341999 } }, expected: { monthly: 54000, level: 13 } },
  { name: '松山:境界 342,000→C11=57000', muni: matsuyama, input: { father: { shotokuwari: 342000 } }, expected: { monthly: 57000, level: 14 } },
  { name: '松山:父母の合算 60,000+60,000=120,000→C7=38500', muni: matsuyama, input: { father: { shotokuwari: 60000 }, mother: { shotokuwari: 60000 } }, expected: { monthly: 38500, level: 10 } },
  { name: '松山:57,700未満は在園していない年上の子も数える（57,000・1人）→第2子 10500', muni: matsuyama, input: { father: { shotokuwari: 57000 }, olderNotEnrolled: 1 }, expected: { monthly: 10500 } },
  { name: '松山:57,700以上は在園していない年上の子を数えない（58,000・1人）→第1子 21000', muni: matsuyama, input: { father: { shotokuwari: 58000 }, olderNotEnrolled: 1 }, expected: { monthly: 21000 } },
  { name: '松山:ひとり親等 77,101未満は在園していない年上の子も数える（70,000・1人）→第2子 0', muni: matsuyama, input: { father: { shotokuwari: 70000 }, hitorioya: true, olderNotEnrolled: 1 }, expected: { monthly: 0 } },
  { name: '松山:6/8補正なし（中核市）56,000→C3=21000', muni: matsuyama, input: { father: { shotokuwari: 56000 }, isSeireiNotice: true }, expected: { monthly: 21000, level: 5 } },
);

// --- 実自治体: 鹿児島市(46201) 令和8年度 保育所等保育料表（0〜2歳児クラス） ---
// 中核市（6/8補正なし）。C1=均等割のみ課税世帯 11,300（maxShotokuwari:0）。第2子=表の「第2子」の実額・第3子以降 0。
// ひとり親世帯及び障害者を有する世帯=CB1〜DB2(77,101未満)は表の額・第2子 0。77,101以上は D2 以上の通常の額。
// D2(67,000以上103,000未満)は 77,101 で 2 段に分けてある（level 6・7。金額は同じ）。
// 期待値は利用申込案内の表から直接読んだ額（データファイルからは写していない）。
// 出典: https://www.city.kagoshima.lg.jp/kosodate/hoiku/kosodate/kosodate/hoikusho/hoikusho/h30hoiku/documents/riyoumousikomiannai2.pdf (2026-12-10 取得)
const kagoshima = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/kagoshima/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]（表の各行の範囲内の 1 点）
const KAGOSHIMA_TABLE = [
  [0, 3, 11300, 11100, 5600, 5500, 5100, 5000],
  [30000, 4, 14500, 14200, 7200, 7100, 6700, 6600],
  [50000, 5, 19200, 18800, 9600, 9400, 9000, 9000],
  [70000, 6, 27100, 26600, 13500, 13300, 9000, 9000],
  [90000, 7, 27100, 26600, 13500, 13300, null, null],
  [120000, 8, 35500, 34800, 17700, 17400, null, null],
  [150000, 9, 40800, 40100, 20400, 20000, null, null],
  [200000, 10, 46500, 45700, 23200, 22800, null, null],
  [300000, 11, 51000, 50100, 25500, 25000, null, null],
  [500000, 12, 66300, 65100, 33100, 32500, null, null],
];
const kagoshimaCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of KAGOSHIMA_TABLE) {
  const f = { father: { shotokuwari: idx } };
  kagoshimaCases.push({ name: `鹿児島:所得割${idx} 第1子 標準=${std}`, muni: kagoshima, input: { ...f }, expected: { monthly: std, level } });
  kagoshimaCases.push({ name: `鹿児島:所得割${idx} 第1子 短時間=${sh}`, muni: kagoshima, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  kagoshimaCases.push({ name: `鹿児島:所得割${idx} 第2子 標準=${c2std}`, muni: kagoshima, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  kagoshimaCases.push({ name: `鹿児島:所得割${idx} 第2子 短時間=${c2sh}`, muni: kagoshima, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  kagoshimaCases.push({ name: `鹿児島:所得割${idx} 第3子=0`, muni: kagoshima, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  if (hStd != null) {
    kagoshimaCases.push({ name: `鹿児島:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: kagoshima, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    kagoshimaCases.push({ name: `鹿児島:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: kagoshima, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    kagoshimaCases.push({ name: `鹿児島:ひとり親等 所得割${idx} 第2子=0`, muni: kagoshima, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    kagoshimaCases.push({ name: `鹿児島:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: kagoshima, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    kagoshimaCases.push({ name: `鹿児島:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: kagoshima, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
kagoshimaCases.push(
  { name: '鹿児島:生活保護世帯=0', muni: kagoshima, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '鹿児島:非課税世帯=0', muni: kagoshima, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '鹿児島:境界 所得割1→C2=14500', muni: kagoshima, input: { father: { shotokuwari: 1 } }, expected: { monthly: 14500, level: 4 } },
  { name: '鹿児島:境界 48,599→C2=14500', muni: kagoshima, input: { father: { shotokuwari: 48599 } }, expected: { monthly: 14500, level: 4 } },
  { name: '鹿児島:境界 48,600→D1=19200', muni: kagoshima, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 19200, level: 5 } },
  { name: '鹿児島:境界 67,000→D2=27100', muni: kagoshima, input: { father: { shotokuwari: 67000 } }, expected: { monthly: 27100, level: 6 } },
  { name: '鹿児島:ひとり親等 境界 66,999→DB1=9000', muni: kagoshima, input: { father: { shotokuwari: 66999 }, hitorioya: true }, expected: { monthly: 9000, level: 5 } },
  { name: '鹿児島:ひとり親等 境界 77,100→DB2=9000', muni: kagoshima, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 9000, level: 6 } },
  { name: '鹿児島:ひとり親等 境界 77,101→通常 27100', muni: kagoshima, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 27100, level: 7 } },
  { name: '鹿児島:境界 102,999→D2=27100', muni: kagoshima, input: { father: { shotokuwari: 102999 } }, expected: { monthly: 27100, level: 7 } },
  { name: '鹿児島:境界 103,000→D3=35500', muni: kagoshima, input: { father: { shotokuwari: 103000 } }, expected: { monthly: 35500, level: 8 } },
  { name: '鹿児島:境界 140,000→D4=40800', muni: kagoshima, input: { father: { shotokuwari: 140000 } }, expected: { monthly: 40800, level: 9 } },
  { name: '鹿児島:境界 176,000→D5=46500', muni: kagoshima, input: { father: { shotokuwari: 176000 } }, expected: { monthly: 46500, level: 10 } },
  { name: '鹿児島:境界 279,000→D6=51000', muni: kagoshima, input: { father: { shotokuwari: 279000 } }, expected: { monthly: 51000, level: 11 } },
  { name: '鹿児島:境界 396,999→D6=51000', muni: kagoshima, input: { father: { shotokuwari: 396999 } }, expected: { monthly: 51000, level: 11 } },
  { name: '鹿児島:境界 397,000→D7=66300', muni: kagoshima, input: { father: { shotokuwari: 397000 } }, expected: { monthly: 66300, level: 12 } },
  { name: '鹿児島:父母の合算 80,000+70,000=150,000→D4=40800', muni: kagoshima, input: { father: { shotokuwari: 80000 }, mother: { shotokuwari: 70000 } }, expected: { monthly: 40800, level: 9 } },
  { name: '鹿児島:57,700未満は在園していない年上の子も数える（50,000・1人）→第2子 9600', muni: kagoshima, input: { father: { shotokuwari: 50000 }, olderNotEnrolled: 1 }, expected: { monthly: 9600 } },
  { name: '鹿児島:57,700未満・在園していない年上の子2人（50,000）→第3子 0', muni: kagoshima, input: { father: { shotokuwari: 50000 }, olderNotEnrolled: 2 }, expected: { monthly: 0 } },
  { name: '鹿児島:57,700以上は在園していない年上の子を数えない（58,000・1人）→第1子 19200', muni: kagoshima, input: { father: { shotokuwari: 58000 }, olderNotEnrolled: 1 }, expected: { monthly: 19200 } },
  { name: '鹿児島:ひとり親等 77,101未満は在園していない年上の子も数える（70,000・1人）→第2子 0', muni: kagoshima, input: { father: { shotokuwari: 70000 }, hitorioya: true, olderNotEnrolled: 1 }, expected: { monthly: 0 } },
  { name: '鹿児島:6/8補正なし（中核市）48,600→D1=19200', muni: kagoshima, input: { father: { shotokuwari: 48600 }, isSeireiNotice: true }, expected: { monthly: 19200, level: 5 } },
);

// --- 実自治体: 豊岡市(28209) 2026年度 保育所・認定こども園【2・3号認定】保育料額表 ---
// 一般市（6/8補正なし）。均等割のみの段は無く C1=48,600円未満 9,000。第2子=半額(10円未満切捨て)・第3子以降 0。
// ひとり親・障害児(者)のいる世帯等（別表1）= C1 と C2 の 77,100以下は 4,500(4,400)・第2子 0、
// C2 の 77,101〜87,000 は 7,000(6,850)・第2子 3,500(3,420)、87,001〜97,000未満は一般と同じ。
// C2(48,600以上97,000未満)は 77,101 と 87,001 で 3 段に分けてある（level 4・5・6。一般の金額は同じ）。
// 期待値は市の額表 PDF から直接読んだ額（データファイルは施行規則 別表と備考の率から作っており、写していない）。
// 出典: https://www.city.toyooka.lg.jp/_res/projects/default_project/_page_/001/037/605/gakuhyouu.pdf (2026-12-10 取得)
const toyookashi = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/toyookashi/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]（表の各行の範囲内の 1 点）
const TOYOOKASHI_TABLE = [
  [0, 3, 9000, 8800, 4500, 4400, 4500, 4400],
  [30000, 3, 9000, 8800, 4500, 4400, 4500, 4400],
  [60000, 4, 14000, 13700, 7000, 6850, 4500, 4400],
  [80000, 5, 14000, 13700, 7000, 6850, 7000, 6850],
  [90000, 6, 14000, 13700, 7000, 6850, null, null],
  [120000, 7, 20000, 19600, 10000, 9800, null, null],
  [200000, 8, 26000, 25500, 13000, 12750, null, null],
  [350000, 9, 36000, 35200, 18000, 17600, null, null],
  [400000, 10, 47000, 45800, 23500, 22900, null, null],
];
const toyookashiCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of TOYOOKASHI_TABLE) {
  const f = { father: { shotokuwari: idx } };
  toyookashiCases.push({ name: `豊岡:所得割${idx} 第1子 標準=${std}`, muni: toyookashi, input: { ...f }, expected: { monthly: std, level } });
  toyookashiCases.push({ name: `豊岡:所得割${idx} 第1子 短時間=${sh}`, muni: toyookashi, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  toyookashiCases.push({ name: `豊岡:所得割${idx} 第2子 標準=${c2std}`, muni: toyookashi, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  toyookashiCases.push({ name: `豊岡:所得割${idx} 第2子 短時間=${c2sh}`, muni: toyookashi, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  toyookashiCases.push({ name: `豊岡:所得割${idx} 第3子=0`, muni: toyookashi, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  if (hStd != null) {
    toyookashiCases.push({ name: `豊岡:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: toyookashi, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    toyookashiCases.push({ name: `豊岡:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: toyookashi, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    if (idx < 77101) toyookashiCases.push({ name: `豊岡:ひとり親等 所得割${idx} 第2子=0`, muni: toyookashi, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    toyookashiCases.push({ name: `豊岡:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: toyookashi, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    toyookashiCases.push({ name: `豊岡:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: toyookashi, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
toyookashiCases.push(
  { name: '豊岡:生活保護世帯=0', muni: toyookashi, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '豊岡:非課税世帯=0', muni: toyookashi, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '豊岡:境界 48,599→C1=9000', muni: toyookashi, input: { father: { shotokuwari: 48599 } }, expected: { monthly: 9000, level: 3 } },
  { name: '豊岡:境界 48,600→C2=14000', muni: toyookashi, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 14000, level: 4 } },
  { name: '豊岡:境界 96,999→C2=14000', muni: toyookashi, input: { father: { shotokuwari: 96999 } }, expected: { monthly: 14000, level: 6 } },
  { name: '豊岡:境界 97,000→C3=20000', muni: toyookashi, input: { father: { shotokuwari: 97000 } }, expected: { monthly: 20000, level: 7 } },
  { name: '豊岡:境界 169,000→C4=26000', muni: toyookashi, input: { father: { shotokuwari: 169000 } }, expected: { monthly: 26000, level: 8 } },
  { name: '豊岡:境界 301,000→C5=36000', muni: toyookashi, input: { father: { shotokuwari: 301000 } }, expected: { monthly: 36000, level: 9 } },
  { name: '豊岡:境界 396,999→C5=36000', muni: toyookashi, input: { father: { shotokuwari: 396999 } }, expected: { monthly: 36000, level: 9 } },
  { name: '豊岡:境界 397,000→C6=47000', muni: toyookashi, input: { father: { shotokuwari: 397000 } }, expected: { monthly: 47000, level: 10 } },
  { name: '豊岡:ひとり親等 境界 77,100→4500', muni: toyookashi, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 4500, level: 4 } },
  { name: '豊岡:ひとり親等 境界 77,101→7000', muni: toyookashi, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 7000, level: 5 } },
  { name: '豊岡:ひとり親等 境界 87,000→7000', muni: toyookashi, input: { father: { shotokuwari: 87000 }, hitorioya: true }, expected: { monthly: 7000, level: 5 } },
  { name: '豊岡:ひとり親等 境界 87,001→一般と同じ 14000', muni: toyookashi, input: { father: { shotokuwari: 87001 }, hitorioya: true }, expected: { monthly: 14000, level: 6 } },
  { name: '豊岡:ひとり親等 80,000 第2子 標準=3500', muni: toyookashi, input: { father: { shotokuwari: 80000 }, hitorioya: true, childOrder: 2 }, expected: { monthly: 3500 } },
  { name: '豊岡:ひとり親等 80,000 第2子 短時間=3420', muni: toyookashi, input: { father: { shotokuwari: 80000 }, hitorioya: true, childOrder: 2, timeType: 'short' }, expected: { monthly: 3420 } },
  { name: '豊岡:ひとり親等 90,000 第2子 短時間=6850', muni: toyookashi, input: { father: { shotokuwari: 90000 }, hitorioya: true, childOrder: 2, timeType: 'short' }, expected: { monthly: 6850 } },
  { name: '豊岡:ひとり親等 60,000 第2子=0', muni: toyookashi, input: { father: { shotokuwari: 60000 }, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } },
  { name: '豊岡:父母の合算 100,000+100,000=200,000→C4=26000', muni: toyookashi, input: { father: { shotokuwari: 100000 }, mother: { shotokuwari: 100000 } }, expected: { monthly: 26000, level: 8 } },
  { name: '豊岡:57,700未満は在園していない年上の子も数える（57,000・1人）→第2子 7000', muni: toyookashi, input: { father: { shotokuwari: 57000 }, olderNotEnrolled: 1 }, expected: { monthly: 7000 } },
  { name: '豊岡:57,700以上は在園していない年上の子を数えない（58,000・1人）→第1子 14000', muni: toyookashi, input: { father: { shotokuwari: 58000 }, olderNotEnrolled: 1 }, expected: { monthly: 14000 } },
  { name: '豊岡:6/8補正なし 48,600→C2=14000', muni: toyookashi, input: { father: { shotokuwari: 48600 }, isSeireiNotice: true }, expected: { monthly: 14000, level: 4 } },
);

// --- 実自治体: 金沢市(17201) 令和8年度の保育料（月額）保育認定の子ども（3歳未満児） ---
// 中核市（6/8補正なし）。C=均等割額のみ課税世帯 9,500（maxShotokuwari:0）。第2子以降は所得・同時利用を問わず 0。
// 母子及び父子世帯・在宅障害児（者）のいる世帯等= C〜所得割 77,101円未満は第1子が 2分の1（上限 9,000）。
// D4(59,200以上79,500未満)は 77,101 で 2 段に分けてある（level 7・8。金額は同じ）。
// 期待値は市の保育料表（PDF・画像）から直接読んだ額と、そこに書かれた 2分の1・上限 9,000 を手で計算した額
// （データファイルは施行細則 別表から作っており、写していない）。
// 出典: https://www.kanazawa-kosodate.net/ho/2026fee.pdf (2026-12-10 取得)
const kanazawa = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/kanazawa/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]（表の各行の範囲内の 1 点）
const KANAZAWA_TABLE = [
  [0, 3, 9500, 9400, 0, 0, 4750, 4700],
  [30000, 4, 12400, 12200, 0, 0, 6200, 6100],
  [50000, 5, 16200, 16000, 0, 0, 8100, 8000],
  [57000, 6, 19100, 18800, 0, 0, 9000, 9000],
  [70000, 7, 23600, 23200, 0, 0, 9000, 9000],
  [78000, 8, 23600, 23200, 0, 0, null, null],
  [90000, 9, 29500, 29000, 0, 0, null, null],
  [100000, 10, 35100, 34600, 0, 0, null, null],
  [120000, 11, 39500, 38900, 0, 0, null, null],
  [150000, 12, 42700, 42000, 0, 0, null, null],
  [200000, 13, 45400, 44700, 0, 0, null, null],
  [400000, 14, 46300, 45600, 0, 0, null, null],
];
const kanazawaCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of KANAZAWA_TABLE) {
  const f = { father: { shotokuwari: idx } };
  kanazawaCases.push({ name: `金沢:所得割${idx} 第1子 標準=${std}`, muni: kanazawa, input: { ...f }, expected: { monthly: std, level } });
  kanazawaCases.push({ name: `金沢:所得割${idx} 第1子 短時間=${sh}`, muni: kanazawa, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  kanazawaCases.push({ name: `金沢:所得割${idx} 第2子 標準=${c2std}`, muni: kanazawa, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  kanazawaCases.push({ name: `金沢:所得割${idx} 第2子 短時間=${c2sh}`, muni: kanazawa, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  kanazawaCases.push({ name: `金沢:所得割${idx} 第3子=0`, muni: kanazawa, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  kanazawaCases.push({ name: `金沢:所得割${idx} 在園していない年上の子1人→第2子 標準=${c2std}`, muni: kanazawa, input: { ...f, olderNotEnrolled: 1 }, expected: { monthly: c2std } });
  kanazawaCases.push({ name: `金沢:所得割${idx} 在園していない年上の子2人→第3子=0`, muni: kanazawa, input: { ...f, olderNotEnrolled: 2 }, expected: { monthly: 0 } });
  if (hStd != null) {
    kanazawaCases.push({ name: `金沢:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: kanazawa, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    kanazawaCases.push({ name: `金沢:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: kanazawa, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    kanazawaCases.push({ name: `金沢:ひとり親等 所得割${idx} 第2子=0`, muni: kanazawa, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    kanazawaCases.push({ name: `金沢:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: kanazawa, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    kanazawaCases.push({ name: `金沢:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: kanazawa, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
kanazawaCases.push(
  { name: '金沢:生活保護世帯等=0', muni: kanazawa, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '金沢:非課税世帯=0', muni: kanazawa, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '金沢:境界 所得割1→D1=12400', muni: kanazawa, input: { father: { shotokuwari: 1 } }, expected: { monthly: 12400, level: 4 } },
  { name: '金沢:境界 48,599→D1=12400', muni: kanazawa, input: { father: { shotokuwari: 48599 } }, expected: { monthly: 12400, level: 4 } },
  { name: '金沢:境界 48,600→D2=16200', muni: kanazawa, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 16200, level: 5 } },
  { name: '金沢:境界 55,700→D3=19100', muni: kanazawa, input: { father: { shotokuwari: 55700 } }, expected: { monthly: 19100, level: 6 } },
  { name: '金沢:境界 59,200→D4=23600', muni: kanazawa, input: { father: { shotokuwari: 59200 } }, expected: { monthly: 23600, level: 7 } },
  { name: '金沢:境界 79,499→D4=23600', muni: kanazawa, input: { father: { shotokuwari: 79499 } }, expected: { monthly: 23600, level: 8 } },
  { name: '金沢:境界 79,500→D5=29500', muni: kanazawa, input: { father: { shotokuwari: 79500 } }, expected: { monthly: 29500, level: 9 } },
  { name: '金沢:境界 97,000→D6=35100', muni: kanazawa, input: { father: { shotokuwari: 97000 } }, expected: { monthly: 35100, level: 10 } },
  { name: '金沢:境界 106,800→D7=39500', muni: kanazawa, input: { father: { shotokuwari: 106800 } }, expected: { monthly: 39500, level: 11 } },
  { name: '金沢:境界 133,600→D8=42700', muni: kanazawa, input: { father: { shotokuwari: 133600 } }, expected: { monthly: 42700, level: 12 } },
  { name: '金沢:境界 169,000→D9=45400', muni: kanazawa, input: { father: { shotokuwari: 169000 } }, expected: { monthly: 45400, level: 13 } },
  { name: '金沢:境界 300,999→D9=45400', muni: kanazawa, input: { father: { shotokuwari: 300999 } }, expected: { monthly: 45400, level: 13 } },
  { name: '金沢:境界 301,000→D10=46300', muni: kanazawa, input: { father: { shotokuwari: 301000 } }, expected: { monthly: 46300, level: 14 } },
  { name: '金沢:ひとり親等 境界 77,100→9000', muni: kanazawa, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 9000, level: 7 } },
  { name: '金沢:ひとり親等 境界 77,101→通常 23600', muni: kanazawa, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 23600, level: 8 } },
  { name: '金沢:父母の合算 60,000+60,000=120,000→D7=39500', muni: kanazawa, input: { father: { shotokuwari: 60000 }, mother: { shotokuwari: 60000 } }, expected: { monthly: 39500, level: 11 } },
  { name: '金沢:高所得でも在園していない年上の子を数える（400,000・1人）→第2子 0', muni: kanazawa, input: { father: { shotokuwari: 400000 }, olderNotEnrolled: 1 }, expected: { monthly: 0 } },
  { name: '金沢:6/8補正なし（中核市）48,600→D2=16200', muni: kanazawa, input: { father: { shotokuwari: 48600 }, isSeireiNotice: true }, expected: { monthly: 16200, level: 5 } },
);

// --- 実自治体: 相模原市(14150) 令和8年度 利用者負担額（0〜2歳児）基準額表（令和8年9月1日から適用） ---
// 政令市（指定都市の税額通知は 6/8 補正）。C1=均等割のみ課税 6,300（maxShotokuwari:0）。第2子=表の「2人目」の実額・第3子以降 0。
// ひとり親世帯等= C1〜D5(77,101未満)は別表の額（2,900〜5,400）・2人目 0。
// 期待値は市のページ掲載の基準額表 PDF（r08_2futan0.pdf）から直接読んだ額（データファイルは利用申込みのご案内から作っており、写していない）。
// 出典: https://www.city.sagamihara.kanagawa.jp/_res/projects/default_project/_page_/001/006/707/r08_2futan0.pdf (2026-12-10 取得)
const sagamihara = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/sagamihara/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]（表の各行の範囲内の 1 点）
const SAGAMIHARA_TABLE = [
  [0, 3, 6300, 6200, 3150, 3100, 2900, 2900],
  [10000, 4, 7600, 7500, 3800, 3750, 3500, 3500],
  [30000, 5, 9200, 9100, 4600, 4550, 4200, 4200],
  [50000, 6, 13400, 13200, 6700, 6600, 4500, 4500],
  [53000, 7, 14700, 14500, 7350, 7250, 4500, 4500],
  [56000, 8, 16300, 16100, 8150, 8050, 4900, 4900],
  [60000, 9, 16300, 16100, 8150, 8050, 4900, 4900],
  [70000, 10, 18000, 17700, 9000, 8850, 5400, 5400],
  [78000, 11, 18000, 17700, 9000, 8850, null, null],
  [80000, 12, 21300, 21000, 10650, 10500, null, null],
  [90000, 13, 23600, 23200, 11800, 11600, null, null],
  [100000, 14, 26500, 26100, 13250, 13050, null, null],
  [110000, 15, 29100, 28700, 14550, 14350, null, null],
  [130000, 16, 32000, 31500, 16000, 15750, null, null],
  [140000, 17, 34900, 34400, 17450, 17200, null, null],
  [160000, 18, 38000, 37400, 19000, 18700, null, null],
  [170000, 19, 40100, 39500, 20050, 19750, null, null],
  [200000, 20, 43600, 42900, 21800, 21450, null, null],
  [240000, 21, 46200, 45500, 23100, 22750, null, null],
  [270000, 22, 48800, 48000, 24400, 24000, null, null],
  [290000, 23, 50500, 49700, 25250, 24850, null, null],
  [310000, 24, 53200, 52300, 26600, 26150, null, null],
  [350000, 25, 55100, 54200, 27550, 27100, null, null],
  [400000, 26, 56400, 55500, 28200, 27750, null, null],
  [500000, 27, 61700, 60700, 30850, 30350, null, null],
];
const sagamiharaCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of SAGAMIHARA_TABLE) {
  const f = { father: { shotokuwari: idx } };
  sagamiharaCases.push({ name: `相模原:所得割${idx} 第1子 標準=${std}`, muni: sagamihara, input: { ...f }, expected: { monthly: std, level } });
  sagamiharaCases.push({ name: `相模原:所得割${idx} 第1子 短時間=${sh}`, muni: sagamihara, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  sagamiharaCases.push({ name: `相模原:所得割${idx} 第2子 標準=${c2std}`, muni: sagamihara, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  sagamiharaCases.push({ name: `相模原:所得割${idx} 第2子 短時間=${c2sh}`, muni: sagamihara, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  sagamiharaCases.push({ name: `相模原:所得割${idx} 第3子=0`, muni: sagamihara, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  if (hStd != null) {
    sagamiharaCases.push({ name: `相模原:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: sagamihara, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    sagamiharaCases.push({ name: `相模原:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: sagamihara, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    sagamiharaCases.push({ name: `相模原:ひとり親等 所得割${idx} 第2子=0`, muni: sagamihara, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    sagamiharaCases.push({ name: `相模原:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: sagamihara, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    sagamiharaCases.push({ name: `相模原:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: sagamihara, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
sagamiharaCases.push(
  { name: '相模原:生活保護世帯等=0', muni: sagamihara, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '相模原:非課税世帯=0', muni: sagamihara, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '相模原:境界 所得割1→C2=7600', muni: sagamihara, input: { father: { shotokuwari: 1 } }, expected: { monthly: 7600, level: 4 } },
  { name: '相模原:境界 11,799→C2=7600', muni: sagamihara, input: { father: { shotokuwari: 11799 } }, expected: { monthly: 7600, level: 4 } },
  { name: '相模原:境界 11,800→C3=9200', muni: sagamihara, input: { father: { shotokuwari: 11800 } }, expected: { monthly: 9200, level: 5 } },
  { name: '相模原:境界 48,600→D1=13400', muni: sagamihara, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 13400, level: 6 } },
  { name: '相模原:境界 52,500→D2=14700', muni: sagamihara, input: { father: { shotokuwari: 52500 } }, expected: { monthly: 14700, level: 7 } },
  { name: '相模原:境界 55,000→D3=16300', muni: sagamihara, input: { father: { shotokuwari: 55000 } }, expected: { monthly: 16300, level: 8 } },
  { name: '相模原:境界 57,700→D4=16300', muni: sagamihara, input: { father: { shotokuwari: 57700 } }, expected: { monthly: 16300, level: 9 } },
  { name: '相模原:境界 64,000→D5=18000', muni: sagamihara, input: { father: { shotokuwari: 64000 } }, expected: { monthly: 18000, level: 10 } },
  { name: '相模原:境界 77,101→D6=18000', muni: sagamihara, input: { father: { shotokuwari: 77101 } }, expected: { monthly: 18000, level: 11 } },
  { name: '相模原:境界 79,000→D7=21300', muni: sagamihara, input: { father: { shotokuwari: 79000 } }, expected: { monthly: 21300, level: 12 } },
  { name: '相模原:境界 86,500→D8=23600', muni: sagamihara, input: { father: { shotokuwari: 86500 } }, expected: { monthly: 23600, level: 13 } },
  { name: '相模原:境界 97,000→D9=26500', muni: sagamihara, input: { father: { shotokuwari: 97000 } }, expected: { monthly: 26500, level: 14 } },
  { name: '相模原:境界 109,000→D10=29100', muni: sagamihara, input: { father: { shotokuwari: 109000 } }, expected: { monthly: 29100, level: 15 } },
  { name: '相模原:境界 124,000→D11=32000', muni: sagamihara, input: { father: { shotokuwari: 124000 } }, expected: { monthly: 32000, level: 16 } },
  { name: '相模原:境界 139,000→D12=34900', muni: sagamihara, input: { father: { shotokuwari: 139000 } }, expected: { monthly: 34900, level: 17 } },
  { name: '相模原:境界 154,000→D13=38000', muni: sagamihara, input: { father: { shotokuwari: 154000 } }, expected: { monthly: 38000, level: 18 } },
  { name: '相模原:境界 169,000→D14=40100', muni: sagamihara, input: { father: { shotokuwari: 169000 } }, expected: { monthly: 40100, level: 19 } },
  { name: '相模原:境界 199,000→D15=43600', muni: sagamihara, input: { father: { shotokuwari: 199000 } }, expected: { monthly: 43600, level: 20 } },
  { name: '相模原:境界 236,500→D16=46200', muni: sagamihara, input: { father: { shotokuwari: 236500 } }, expected: { monthly: 46200, level: 21 } },
  { name: '相模原:境界 260,500→D17=48800', muni: sagamihara, input: { father: { shotokuwari: 260500 } }, expected: { monthly: 48800, level: 22 } },
  { name: '相模原:境界 280,200→D18=50500', muni: sagamihara, input: { father: { shotokuwari: 280200 } }, expected: { monthly: 50500, level: 23 } },
  { name: '相模原:境界 301,000→D19=53200', muni: sagamihara, input: { father: { shotokuwari: 301000 } }, expected: { monthly: 53200, level: 24 } },
  { name: '相模原:境界 339,200→D20=55100', muni: sagamihara, input: { father: { shotokuwari: 339200 } }, expected: { monthly: 55100, level: 25 } },
  { name: '相模原:境界 373,000→D21=56400', muni: sagamihara, input: { father: { shotokuwari: 373000 } }, expected: { monthly: 56400, level: 26 } },
  { name: '相模原:境界 410,499→D21=56400', muni: sagamihara, input: { father: { shotokuwari: 410499 } }, expected: { monthly: 56400, level: 26 } },
  { name: '相模原:境界 410,500→D22=61700', muni: sagamihara, input: { father: { shotokuwari: 410500 } }, expected: { monthly: 61700, level: 27 } },
  { name: '相模原:ひとり親世帯等 境界 77,100→D5 別表 5400', muni: sagamihara, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 5400, level: 10 } },
  { name: '相模原:ひとり親世帯等 境界 77,101→通常 18000', muni: sagamihara, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 18000, level: 11 } },
  { name: '相模原:6/8補正 税額通知 64,800→48,600→D1=13400', muni: sagamihara, input: { father: { shotokuwari: 64800 }, isSeireiNotice: true }, expected: { monthly: 13400, level: 6 } },
  { name: '相模原:6/8補正 税額通知 64,796→48,597→C3=9200', muni: sagamihara, input: { father: { shotokuwari: 64796 }, isSeireiNotice: true }, expected: { monthly: 9200, level: 5 } },
  { name: '相模原:補正なしの入力 64,800→D5=18000', muni: sagamihara, input: { father: { shotokuwari: 64800 } }, expected: { monthly: 18000, level: 10 } },
  { name: '相模原:57,700未満は在園していない年上の子も数える（57,000・1人）→2人目 8150', muni: sagamihara, input: { father: { shotokuwari: 57000 }, olderNotEnrolled: 1 }, expected: { monthly: 8150 } },
  { name: '相模原:57,700以上は在園していない年上の子を数えない（58,000・1人）→1人目 16300', muni: sagamihara, input: { father: { shotokuwari: 58000 }, olderNotEnrolled: 1 }, expected: { monthly: 16300 } },
  { name: '相模原:ひとり親世帯等 77,101未満は年上の子も数える（70,000・1人）→2人目 0', muni: sagamihara, input: { father: { shotokuwari: 70000 }, hitorioya: true, olderNotEnrolled: 1 }, expected: { monthly: 0 } },
);

// --- 実自治体: 堺市(27140) 保育施設等 利用者負担額表（月額） ---
// 政令市（指定都市の税額通知は 6/8 補正）。C1=均等割の額のみ課税世帯 10,000（maxShotokuwari:0）。
// 第2子以降は上のきょうだいの年齢・世帯の所得を問わず 0。ひとり親世帯など= 77,101円未満（C1・C2・D1・D2 の一部）は 0。
// D2(70,900以上108,200未満)は 77,101 で 2 段に分けてある（level 6・7。金額は同じ）。
// 期待値は市のページ掲載の利用者負担額表 PDF から直接読んだ額（データファイルは施行規則 別表から作っており、写していない）。
// 出典: https://www.city.sakai.lg.jp/kosodate/hughug/hoiku/ketteigo_annai/riyousyahutangaku02R8.files/r5hoikuryouhyo.pdf (2026-12-10 取得)
const sakai = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/sakai/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]（表の各行の範囲内の 1 点）
const SAKAI_TABLE = [
  [0, 3, 10000, 9800, 0, 0, 0, 0],
  [30000, 4, 12000, 11700, 0, 0, 0, 0],
  [60000, 5, 17000, 16700, 0, 0, 0, 0],
  [75000, 6, 25000, 24500, 0, 0, 0, 0],
  [90000, 7, 25000, 24500, 0, 0, null, null],
  [120000, 8, 30000, 29400, 0, 0, null, null],
  [150000, 9, 40000, 39300, 0, 0, null, null],
  [250000, 10, 45000, 44200, 0, 0, null, null],
  [300000, 11, 54000, 53000, 0, 0, null, null],
  [350000, 12, 56000, 55000, 0, 0, null, null],
  [400000, 13, 67000, 65800, 0, 0, null, null],
];
const sakaiCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of SAKAI_TABLE) {
  const f = { father: { shotokuwari: idx } };
  sakaiCases.push({ name: `堺:所得割${idx} 第1子 標準=${std}`, muni: sakai, input: { ...f }, expected: { monthly: std, level } });
  sakaiCases.push({ name: `堺:所得割${idx} 第1子 短時間=${sh}`, muni: sakai, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  sakaiCases.push({ name: `堺:所得割${idx} 第2子 標準=${c2std}`, muni: sakai, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  sakaiCases.push({ name: `堺:所得割${idx} 第2子 短時間=${c2sh}`, muni: sakai, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  sakaiCases.push({ name: `堺:所得割${idx} 第3子=0`, muni: sakai, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  sakaiCases.push({ name: `堺:所得割${idx} 在園していない年上の子1人→第2子 標準=${c2std}`, muni: sakai, input: { ...f, olderNotEnrolled: 1 }, expected: { monthly: c2std } });
  sakaiCases.push({ name: `堺:所得割${idx} 在園していない年上の子2人→第3子=0`, muni: sakai, input: { ...f, olderNotEnrolled: 2 }, expected: { monthly: 0 } });
  if (hStd != null) {
    sakaiCases.push({ name: `堺:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: sakai, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    sakaiCases.push({ name: `堺:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: sakai, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    sakaiCases.push({ name: `堺:ひとり親等 所得割${idx} 第2子=0`, muni: sakai, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    sakaiCases.push({ name: `堺:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: sakai, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    sakaiCases.push({ name: `堺:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: sakai, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
sakaiCases.push(
  { name: '堺:生活保護世帯=0', muni: sakai, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '堺:非課税世帯=0', muni: sakai, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '堺:境界 所得割1→C2=12000', muni: sakai, input: { father: { shotokuwari: 1 } }, expected: { monthly: 12000, level: 4 } },
  { name: '堺:境界 48,599→C2=12000', muni: sakai, input: { father: { shotokuwari: 48599 } }, expected: { monthly: 12000, level: 4 } },
  { name: '堺:境界 48,600→D1=17000', muni: sakai, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 17000, level: 5 } },
  { name: '堺:境界 70,900→D2=25000', muni: sakai, input: { father: { shotokuwari: 70900 } }, expected: { monthly: 25000, level: 6 } },
  { name: '堺:境界 108,199→D2=25000', muni: sakai, input: { father: { shotokuwari: 108199 } }, expected: { monthly: 25000, level: 7 } },
  { name: '堺:境界 108,200→D3=30000', muni: sakai, input: { father: { shotokuwari: 108200 } }, expected: { monthly: 30000, level: 8 } },
  { name: '堺:境界 138,100→D4=40000', muni: sakai, input: { father: { shotokuwari: 138100 } }, expected: { monthly: 40000, level: 9 } },
  { name: '堺:境界 198,400→D5=45000', muni: sakai, input: { father: { shotokuwari: 198400 } }, expected: { monthly: 45000, level: 10 } },
  { name: '堺:境界 297,400→D6=54000', muni: sakai, input: { father: { shotokuwari: 297400 } }, expected: { monthly: 54000, level: 11 } },
  { name: '堺:境界 338,500→D7=56000', muni: sakai, input: { father: { shotokuwari: 338500 } }, expected: { monthly: 56000, level: 12 } },
  { name: '堺:境界 396,999→D7=56000', muni: sakai, input: { father: { shotokuwari: 396999 } }, expected: { monthly: 56000, level: 12 } },
  { name: '堺:境界 397,000→D8=67000', muni: sakai, input: { father: { shotokuwari: 397000 } }, expected: { monthly: 67000, level: 13 } },
  { name: '堺:ひとり親世帯など 境界 77,100→0', muni: sakai, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 0, level: 6 } },
  { name: '堺:ひとり親世帯など 境界 77,101→通常 25000', muni: sakai, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 25000, level: 7 } },
  { name: '堺:6/8補正 税額通知 64,800→48,600→D1=17000', muni: sakai, input: { father: { shotokuwari: 64800 }, isSeireiNotice: true }, expected: { monthly: 17000, level: 5 } },
  { name: '堺:補正なしの入力 64,800→D1=17000', muni: sakai, input: { father: { shotokuwari: 64800 } }, expected: { monthly: 17000, level: 5 } },
  { name: '堺:6/8補正 税額通知 94,532→70,899→D1=17000', muni: sakai, input: { father: { shotokuwari: 94532 }, isSeireiNotice: true }, expected: { monthly: 17000, level: 5 } },
  { name: '堺:高所得でも在園していない年上の子を数える（400,000・1人）→第2子 0', muni: sakai, input: { father: { shotokuwari: 400000 }, olderNotEnrolled: 1 }, expected: { monthly: 0 } },
);

// --- 実自治体: 広島市(34100) 令和8年度保育料（公私立）のお知らせ（令和8年9月〜）3歳未満児 ---
// 政令市（指定都市の税額通知は 6/8 補正）。均等割のみの段は無く C1=「均等割額のみ又は所得割合算額 39,600円未満」7,200。
// 第2子=半額（10円未満切り捨て）・第3子以降 0。きょうだいは年齢にかかわらず数える。
// ひとり親世帯等= C1〜C7(77,101未満)は別表の額（1,850〜5,620）・第2子以降 0。
// C7(64,000以上79,000未満)は 77,101 で 2 段に分けてある（level 9・10。金額は同じ）。
// 期待値は市のお知らせ PDF から直接読んだ額と、その半額（10円未満切り捨て）を手で計算した額
// （データファイルは施行細則 別表から作っており、写していない）。
// 出典: https://www.city.hiroshima.lg.jp/_res/projects/default_project/_page_/001/003/481/20260824_1.pdf (2026-12-10 取得)
const hiroshima = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/hiroshima/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]（表の各行の範囲内の 1 点）
const HIROSHIMA_TABLE = [
  [0, 3, 7200, 7050, 3600, 3520, 1850, 1810],
  [30000, 3, 7200, 7050, 3600, 3520, 1850, 1810],
  [40000, 4, 8000, 7850, 4000, 3920, 2090, 2050],
  [45000, 5, 9200, 9000, 4600, 4500, 2450, 2400],
  [50000, 6, 10700, 10500, 5350, 5250, 3210, 3150],
  [55000, 7, 12200, 11950, 6100, 5970, 3660, 3590],
  [60000, 8, 14250, 14000, 7120, 7000, 4270, 4190],
  [70000, 9, 18750, 18400, 9370, 9200, 5620, 5520],
  [78000, 10, 18750, 18400, 9370, 9200, null, null],
  [90000, 11, 23850, 23400, 11920, 11700, null, null],
  [100000, 12, 29750, 29200, 14870, 14600, null, null],
  [120000, 13, 35800, 35150, 17900, 17570, null, null],
  [140000, 14, 41600, 40850, 20800, 20420, null, null],
  [160000, 15, 44500, 43700, 22250, 21850, null, null],
  [200000, 16, 49800, 48950, 24900, 24470, null, null],
  [250000, 17, 52450, 51550, 26220, 25770, null, null],
  [300000, 18, 55450, 54500, 27720, 27250, null, null],
  [350000, 19, 57250, 56250, 28620, 28120, null, null],
  [400000, 20, 62400, 61300, 31200, 30650, null, null],
];
const hiroshimaCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of HIROSHIMA_TABLE) {
  const f = { father: { shotokuwari: idx } };
  hiroshimaCases.push({ name: `広島:所得割${idx} 第1子 標準=${std}`, muni: hiroshima, input: { ...f }, expected: { monthly: std, level } });
  hiroshimaCases.push({ name: `広島:所得割${idx} 第1子 短時間=${sh}`, muni: hiroshima, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  hiroshimaCases.push({ name: `広島:所得割${idx} 第2子 標準=${c2std}`, muni: hiroshima, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  hiroshimaCases.push({ name: `広島:所得割${idx} 第2子 短時間=${c2sh}`, muni: hiroshima, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  hiroshimaCases.push({ name: `広島:所得割${idx} 第3子=0`, muni: hiroshima, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  hiroshimaCases.push({ name: `広島:所得割${idx} 在園していない年上の子1人→第2子 標準=${c2std}`, muni: hiroshima, input: { ...f, olderNotEnrolled: 1 }, expected: { monthly: c2std } });
  hiroshimaCases.push({ name: `広島:所得割${idx} 在園していない年上の子2人→第3子=0`, muni: hiroshima, input: { ...f, olderNotEnrolled: 2 }, expected: { monthly: 0 } });
  if (hStd != null) {
    hiroshimaCases.push({ name: `広島:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: hiroshima, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    hiroshimaCases.push({ name: `広島:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: hiroshima, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    hiroshimaCases.push({ name: `広島:ひとり親等 所得割${idx} 第2子=0`, muni: hiroshima, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    hiroshimaCases.push({ name: `広島:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: hiroshima, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    hiroshimaCases.push({ name: `広島:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: hiroshima, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
hiroshimaCases.push(
  { name: '広島:生活保護世帯等=0', muni: hiroshima, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '広島:非課税世帯=0', muni: hiroshima, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '広島:境界 39,599→C1=7200', muni: hiroshima, input: { father: { shotokuwari: 39599 } }, expected: { monthly: 7200, level: 3 } },
  { name: '広島:境界 39,600→C2=8000', muni: hiroshima, input: { father: { shotokuwari: 39600 } }, expected: { monthly: 8000, level: 4 } },
  { name: '広島:境界 44,100→C3=9200', muni: hiroshima, input: { father: { shotokuwari: 44100 } }, expected: { monthly: 9200, level: 5 } },
  { name: '広島:境界 48,600→C4=10700', muni: hiroshima, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 10700, level: 6 } },
  { name: '広島:境界 54,000→C5=12200', muni: hiroshima, input: { father: { shotokuwari: 54000 } }, expected: { monthly: 12200, level: 7 } },
  { name: '広島:境界 59,000→C6=14250', muni: hiroshima, input: { father: { shotokuwari: 59000 } }, expected: { monthly: 14250, level: 8 } },
  { name: '広島:境界 64,000→C7=18750', muni: hiroshima, input: { father: { shotokuwari: 64000 } }, expected: { monthly: 18750, level: 9 } },
  { name: '広島:境界 79,000→C8=23850', muni: hiroshima, input: { father: { shotokuwari: 79000 } }, expected: { monthly: 23850, level: 11 } },
  { name: '広島:境界 97,000→C9=29750', muni: hiroshima, input: { father: { shotokuwari: 97000 } }, expected: { monthly: 29750, level: 12 } },
  { name: '広島:境界 114,000→C10=35800', muni: hiroshima, input: { father: { shotokuwari: 114000 } }, expected: { monthly: 35800, level: 13 } },
  { name: '広島:境界 133,000→C11=41600', muni: hiroshima, input: { father: { shotokuwari: 133000 } }, expected: { monthly: 41600, level: 14 } },
  { name: '広島:境界 151,000→C12=44500', muni: hiroshima, input: { father: { shotokuwari: 151000 } }, expected: { monthly: 44500, level: 15 } },
  { name: '広島:境界 169,000→C13=49800', muni: hiroshima, input: { father: { shotokuwari: 169000 } }, expected: { monthly: 49800, level: 16 } },
  { name: '広島:境界 205,000→C14=52450', muni: hiroshima, input: { father: { shotokuwari: 205000 } }, expected: { monthly: 52450, level: 17 } },
  { name: '広島:境界 256,000→C15=55450', muni: hiroshima, input: { father: { shotokuwari: 256000 } }, expected: { monthly: 55450, level: 18 } },
  { name: '広島:境界 301,000→C16=57250', muni: hiroshima, input: { father: { shotokuwari: 301000 } }, expected: { monthly: 57250, level: 19 } },
  { name: '広島:境界 396,999→C16=57250', muni: hiroshima, input: { father: { shotokuwari: 396999 } }, expected: { monthly: 57250, level: 19 } },
  { name: '広島:境界 397,000→C17=62400', muni: hiroshima, input: { father: { shotokuwari: 397000 } }, expected: { monthly: 62400, level: 20 } },
  { name: '広島:ひとり親世帯等 境界 77,100→5620', muni: hiroshima, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 5620, level: 9 } },
  { name: '広島:ひとり親世帯等 境界 77,101→通常 18750', muni: hiroshima, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 18750, level: 10 } },
  { name: '広島:6/8補正 税額通知 52,800→39,600→C2=8000', muni: hiroshima, input: { father: { shotokuwari: 52800 }, isSeireiNotice: true }, expected: { monthly: 8000, level: 4 } },
  { name: '広島:補正なしの入力 52,800→C4=10700', muni: hiroshima, input: { father: { shotokuwari: 52800 } }, expected: { monthly: 10700, level: 6 } },
  { name: '広島:高所得でも在園していない年上の子を数える（400,000・1人）→第2子 31200', muni: hiroshima, input: { father: { shotokuwari: 400000 }, olderNotEnrolled: 1 }, expected: { monthly: 31200 } },
  { name: '広島:高所得・在園していない年上の子 2人（400,000）→第3子 0', muni: hiroshima, input: { father: { shotokuwari: 400000 }, olderNotEnrolled: 2 }, expected: { monthly: 0 } },
);

// --- 実自治体: 岡山市(33100) 令和8年度 利用者負担額表（利用者負担についてのお知らせ・令和8年3月） ---
// 政令市（指定都市の税額通知は 6/8 補正）。C1=均等割のみ課税 9,000（maxShotokuwari:0）。第2子=表の（ ）内の実額・第3子以降 0。
// ひとり親世帯等= C1〜C3 は (額−1,000)/2、C4〜C6(77,101未満) は（ ）内の額（上限 9,000）・第2子以降 0。
// C6(65,000以上81,000未満)は 77,101 で 2 段（level 8・9。金額は同じ。お知らせの表も 77,101 と 81,000 の 2 行）。
// 期待値は市のお知らせ PDF から直接読んだ額と、そこに書かれた算式を手で計算した額
// （データファイルは保育利用ガイドの表から作っており、写していない）。
// 出典: https://www.city.okayama.jp/kurashi/cmsfiles/contents/0000012/12934/R8riyoushafutangakuzenki.pdf (2026-12-10 取得)
const okayama = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/okayama/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]（表の各行の範囲内の 1 点）
const OKAYAMA_TABLE = [
  [0, 3, 9000, 8800, 4500, 4400, 4000, 3900],
  [5000, 4, 10000, 9800, 5000, 4900, 4500, 4400],
  [30000, 5, 12000, 11700, 6000, 5850, 5500, 5350],
  [50000, 6, 14000, 13700, 7000, 6850, 7000, 6850],
  [60000, 7, 16000, 15600, 8000, 7800, 8000, 7800],
  [70000, 8, 20000, 19500, 10000, 9750, 9000, 9000],
  [80000, 9, 20000, 19500, 10000, 9750, null, null],
  [90000, 10, 24000, 23500, 12000, 11750, null, null],
  [100000, 11, 28000, 27400, 14000, 13700, null, null],
  [130000, 12, 32000, 31300, 16000, 15650, null, null],
  [150000, 13, 36000, 35300, 18000, 17650, null, null],
  [180000, 14, 40000, 39200, 20000, 19600, null, null],
  [200000, 15, 43000, 42200, 21500, 21100, null, null],
  [250000, 16, 45700, 44900, 22850, 22450, null, null],
  [350000, 17, 48000, 47100, 24000, 23550, null, null],
  [400000, 18, 55700, 54700, 27850, 27350, null, null],
];
const okayamaCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of OKAYAMA_TABLE) {
  const f = { father: { shotokuwari: idx } };
  okayamaCases.push({ name: `岡山:所得割${idx} 第1子 標準=${std}`, muni: okayama, input: { ...f }, expected: { monthly: std, level } });
  okayamaCases.push({ name: `岡山:所得割${idx} 第1子 短時間=${sh}`, muni: okayama, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  okayamaCases.push({ name: `岡山:所得割${idx} 第2子 標準=${c2std}`, muni: okayama, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  okayamaCases.push({ name: `岡山:所得割${idx} 第2子 短時間=${c2sh}`, muni: okayama, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  okayamaCases.push({ name: `岡山:所得割${idx} 第3子=0`, muni: okayama, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  if (hStd != null) {
    okayamaCases.push({ name: `岡山:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: okayama, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    okayamaCases.push({ name: `岡山:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: okayama, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    okayamaCases.push({ name: `岡山:ひとり親等 所得割${idx} 第2子=0`, muni: okayama, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    okayamaCases.push({ name: `岡山:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: okayama, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    okayamaCases.push({ name: `岡山:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: okayama, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
okayamaCases.push(
  { name: '岡山:生活保護受給世帯等=0', muni: okayama, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '岡山:非課税世帯=0', muni: okayama, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '岡山:境界 所得割1→C2=10000', muni: okayama, input: { father: { shotokuwari: 1 } }, expected: { monthly: 10000, level: 4 } },
  { name: '岡山:境界 10,800→C3=12000', muni: okayama, input: { father: { shotokuwari: 10800 } }, expected: { monthly: 12000, level: 5 } },
  { name: '岡山:境界 48,600→C4=14000', muni: okayama, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 14000, level: 6 } },
  { name: '岡山:境界 57,700→C5=16000', muni: okayama, input: { father: { shotokuwari: 57700 } }, expected: { monthly: 16000, level: 7 } },
  { name: '岡山:境界 65,000→C6=20000', muni: okayama, input: { father: { shotokuwari: 65000 } }, expected: { monthly: 20000, level: 8 } },
  { name: '岡山:境界 81,000→C7=24000', muni: okayama, input: { father: { shotokuwari: 81000 } }, expected: { monthly: 24000, level: 10 } },
  { name: '岡山:境界 97,000→C8=28000', muni: okayama, input: { father: { shotokuwari: 97000 } }, expected: { monthly: 28000, level: 11 } },
  { name: '岡山:境界 121,000→C9=32000', muni: okayama, input: { father: { shotokuwari: 121000 } }, expected: { monthly: 32000, level: 12 } },
  { name: '岡山:境界 145,000→C10=36000', muni: okayama, input: { father: { shotokuwari: 145000 } }, expected: { monthly: 36000, level: 13 } },
  { name: '岡山:境界 169,000→C11=40000', muni: okayama, input: { father: { shotokuwari: 169000 } }, expected: { monthly: 40000, level: 14 } },
  { name: '岡山:境界 199,000→C12=43000', muni: okayama, input: { father: { shotokuwari: 199000 } }, expected: { monthly: 43000, level: 15 } },
  { name: '岡山:境界 229,000→C13=45700', muni: okayama, input: { father: { shotokuwari: 229000 } }, expected: { monthly: 45700, level: 16 } },
  { name: '岡山:境界 301,000→C14=48000', muni: okayama, input: { father: { shotokuwari: 301000 } }, expected: { monthly: 48000, level: 17 } },
  { name: '岡山:境界 396,999→C14=48000', muni: okayama, input: { father: { shotokuwari: 396999 } }, expected: { monthly: 48000, level: 17 } },
  { name: '岡山:境界 397,000→C15=55700', muni: okayama, input: { father: { shotokuwari: 397000 } }, expected: { monthly: 55700, level: 18 } },
  { name: '岡山:ひとり親世帯等 境界 77,100→9000', muni: okayama, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 9000, level: 8 } },
  { name: '岡山:ひとり親世帯等 境界 77,101→通常 20000', muni: okayama, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 20000, level: 9 } },
  { name: '岡山:6/8補正 税額通知 64,800→48,600→C4=14000', muni: okayama, input: { father: { shotokuwari: 64800 }, isSeireiNotice: true }, expected: { monthly: 14000, level: 6 } },
  { name: '岡山:補正なしの入力 64,800→C5=16000', muni: okayama, input: { father: { shotokuwari: 64800 } }, expected: { monthly: 16000, level: 7 } },
  { name: '岡山:57,700未満は在園していない年上の子も数える（57,000・1人）→第2子 7000', muni: okayama, input: { father: { shotokuwari: 57000 }, olderNotEnrolled: 1 }, expected: { monthly: 7000 } },
  { name: '岡山:57,700以上は在園していない年上の子を数えない（58,000・1人）→第1子 16000', muni: okayama, input: { father: { shotokuwari: 58000 }, olderNotEnrolled: 1 }, expected: { monthly: 16000 } },
  { name: '岡山:ひとり親世帯等 77,101未満は年上の子も数える（70,000・1人）→第2子 0', muni: okayama, input: { father: { shotokuwari: 70000 }, hitorioya: true, olderNotEnrolled: 1 }, expected: { monthly: 0 } },
);

// --- 実自治体: 千葉市(12100) 令和8年度 保育認定（2号・3号）にかかる保育料（月額） ---
// 政令市（指定都市の税額通知は 6/8 補正）。C1=市民税所得割非課税世帯 4,110（maxShotokuwari:0）。
// きょうだいは在籍・年齢を問わず数える（2人目は半額・3人目以降 0）。要保護世帯等= 77,101円未満は別表（第2子 0）。
// D4(74,000以上97,000未満)は 77,101 で 2 段に分けてある（level 8・9。通常の額は同じ）。
// 期待値は市の保育料 PDF から直接読んだ額（データファイルは徴収規則 別表第1 から作っており、写していない）。
// 出典: https://www.city.chiba.jp/kodomomirai/yojikyoiku/unei/documents/r8_riyousyafutanngaku.pdf (2026-12-13 取得)
const chiba = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/chiba/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]（表の各行の範囲内の 1 点）
const CHIBA_TABLE = [
  [0, 3, 4110, 4040, 2050, 2020, 2050, 2020],
  [30000, 4, 6170, 6070, 3080, 3030, 3080, 3030],
  [50000, 5, 11180, 10990, 5590, 5490, 5590, 5490],
  [55000, 6, 14960, 14710, 7480, 7350, 7480, 7350],
  [60000, 7, 18840, 18520, 9420, 9260, 9000, 9000],
  [75000, 8, 26650, 26200, 13320, 13100, 9000, 9000],
  [90000, 9, 26650, 26200, 13320, 13100, null, null],
  [100000, 10, 33450, 32880, 16720, 16440, null, null],
  [120000, 11, 40760, 40070, 20380, 20030, null, null],
  [150000, 12, 44000, 43250, 22000, 21620, null, null],
  [180000, 13, 51690, 50810, 25840, 25400, null, null],
  [250000, 14, 54330, 53410, 27160, 26700, null, null],
  [350000, 15, 57460, 56480, 28730, 28240, null, null],
  [450000, 16, 60600, 59570, 30300, 29780, null, null],
  [600000, 17, 65750, 64630, 32870, 32310, null, null],
  [700000, 18, 70900, 69690, 35450, 34840, null, null],
];
const chibaCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of CHIBA_TABLE) {
  const f = { father: { shotokuwari: idx } };
  chibaCases.push({ name: `千葉:所得割${idx} 第1子 標準=${std}`, muni: chiba, input: { ...f }, expected: { monthly: std, level } });
  chibaCases.push({ name: `千葉:所得割${idx} 第1子 短時間=${sh}`, muni: chiba, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  chibaCases.push({ name: `千葉:所得割${idx} 第2子 標準=${c2std}`, muni: chiba, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  chibaCases.push({ name: `千葉:所得割${idx} 第2子 短時間=${c2sh}`, muni: chiba, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  chibaCases.push({ name: `千葉:所得割${idx} 第3子=0`, muni: chiba, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  chibaCases.push({ name: `千葉:所得割${idx} 在園していない年上の子1人→第2子 標準=${c2std}`, muni: chiba, input: { ...f, olderNotEnrolled: 1 }, expected: { monthly: c2std } });
  chibaCases.push({ name: `千葉:所得割${idx} 在園していない年上の子2人→第3子=0`, muni: chiba, input: { ...f, olderNotEnrolled: 2 }, expected: { monthly: 0 } });
  if (hStd != null) {
    chibaCases.push({ name: `千葉:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: chiba, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    chibaCases.push({ name: `千葉:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: chiba, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    chibaCases.push({ name: `千葉:ひとり親等 所得割${idx} 第2子=0`, muni: chiba, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    chibaCases.push({ name: `千葉:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: chiba, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    chibaCases.push({ name: `千葉:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: chiba, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
chibaCases.push(
  { name: '千葉:生活保護世帯=0', muni: chiba, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '千葉:非課税世帯=0', muni: chiba, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '千葉:境界 所得割1→C2=6170', muni: chiba, input: { father: { shotokuwari: 1 } }, expected: { monthly: 6170, level: 4 } },
  { name: '千葉:境界 48,599→C2=6170', muni: chiba, input: { father: { shotokuwari: 48599 } }, expected: { monthly: 6170, level: 4 } },
  { name: '千葉:境界 48,600→D1=11180', muni: chiba, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 11180, level: 5 } },
  { name: '千葉:境界 51,500→D2=14960', muni: chiba, input: { father: { shotokuwari: 51500 } }, expected: { monthly: 14960, level: 6 } },
  { name: '千葉:境界 56,600→D3=18840', muni: chiba, input: { father: { shotokuwari: 56600 } }, expected: { monthly: 18840, level: 7 } },
  { name: '千葉:境界 74,000→D4=26650', muni: chiba, input: { father: { shotokuwari: 74000 } }, expected: { monthly: 26650, level: 8 } },
  { name: '千葉:境界 96,999→D4=26650', muni: chiba, input: { father: { shotokuwari: 96999 } }, expected: { monthly: 26650, level: 9 } },
  { name: '千葉:境界 97,000→D5=33450', muni: chiba, input: { father: { shotokuwari: 97000 } }, expected: { monthly: 33450, level: 10 } },
  { name: '千葉:境界 112,000→D6=40760', muni: chiba, input: { father: { shotokuwari: 112000 } }, expected: { monthly: 40760, level: 11 } },
  { name: '千葉:境界 132,000→D7=44000', muni: chiba, input: { father: { shotokuwari: 132000 } }, expected: { monthly: 44000, level: 12 } },
  { name: '千葉:境界 169,000→D8=51690', muni: chiba, input: { father: { shotokuwari: 169000 } }, expected: { monthly: 51690, level: 13 } },
  { name: '千葉:境界 203,800→D9=54330', muni: chiba, input: { father: { shotokuwari: 203800 } }, expected: { monthly: 54330, level: 14 } },
  { name: '千葉:境界 301,000→D10=57460', muni: chiba, input: { father: { shotokuwari: 301000 } }, expected: { monthly: 57460, level: 15 } },
  { name: '千葉:境界 397,000→D11=60600', muni: chiba, input: { father: { shotokuwari: 397000 } }, expected: { monthly: 60600, level: 16 } },
  { name: '千葉:境界 480,000→D12=65750', muni: chiba, input: { father: { shotokuwari: 480000 } }, expected: { monthly: 65750, level: 17 } },
  { name: '千葉:境界 671,799→D12=65750', muni: chiba, input: { father: { shotokuwari: 671799 } }, expected: { monthly: 65750, level: 17 } },
  { name: '千葉:境界 671,800→D13=70900', muni: chiba, input: { father: { shotokuwari: 671800 } }, expected: { monthly: 70900, level: 18 } },
  { name: '千葉:要保護世帯等 境界 77,100→D4＊=9000', muni: chiba, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 9000, level: 8 } },
  { name: '千葉:要保護世帯等 境界 77,101→通常 D4=26650', muni: chiba, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 26650, level: 9 } },
  { name: '千葉:要保護世帯等 D3(60,000)・短時間=9000', muni: chiba, input: { father: { shotokuwari: 60000 }, hitorioya: true, timeType: 'short' }, expected: { monthly: 9000, level: 7 } },
  { name: '千葉:6/8補正 税額通知 64,800→48,600→D1=11180', muni: chiba, input: { father: { shotokuwari: 64800 }, isSeireiNotice: true }, expected: { monthly: 11180, level: 5 } },
  { name: '千葉:補正なしの入力 64,800→D3=18840', muni: chiba, input: { father: { shotokuwari: 64800 } }, expected: { monthly: 18840, level: 7 } },
  { name: '千葉:高所得でも在園していない年上の子を数える（700,000・1人）→第2子 35450', muni: chiba, input: { father: { shotokuwari: 700000 }, olderNotEnrolled: 1 }, expected: { monthly: 35450 } },
);

// --- 実自治体: 川崎市(14130) 川崎市保育料金額表（月額） ---
// 政令市（指定都市の税額通知は 6/8 補正）。C1=市民税均等割のみ 5,300（maxShotokuwari:0）。施設区分 3 つ（既定は認可保育所等）。
// きょうだいは年齢・利用施設を問わず数える（2人目は半額・3人目以降 0）。ひとり親世帯等= 77,100円以下は無料。
// C7(70,800以上84,600未満)は 77,101 で 2 段に分けてある（level 9・10。通常の額は同じ）。
// 期待値は「令和8年度 利用案内」49ページの表から目で読んで入力した額（データファイルは 3 資料の機械照合で作っており、写していない）。
// 出典: https://www.city.kawasaki.jp/450/cmsfiles/contents/0000170/170045/R8riyouannai.pdf (2026-12-13 取得)
const kawasaki = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/kawasaki/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]（表の各行の範囲内の 1 点）
const KAWASAKI_TABLE = [
  [0, 3, 5300, 5200, 2650, 2600, 0, 0],
  [3000, 4, 6300, 6100, 3150, 3050, 0, 0],
  [30000, 5, 7100, 6900, 3550, 3450, 0, 0],
  [49000, 6, 9200, 9000, 4600, 4500, 0, 0],
  [55000, 7, 11700, 11500, 5850, 5750, 0, 0],
  [65000, 8, 14700, 14400, 7350, 7200, 0, 0],
  [75000, 9, 18200, 17800, 9100, 8900, 0, 0],
  [80000, 10, 18200, 17800, 9100, 8900, null, null],
  [90000, 11, 22000, 21600, 11000, 10800, null, null],
  [100000, 12, 25700, 25200, 12850, 12600, null, null],
  [115000, 13, 29500, 28900, 14750, 14450, null, null],
  [130000, 14, 33300, 32700, 16650, 16350, null, null],
  [145000, 15, 37200, 36500, 18600, 18250, null, null],
  [160000, 16, 41200, 40500, 20600, 20250, null, null],
  [175000, 17, 45200, 44400, 22600, 22200, null, null],
  [190000, 18, 50000, 49100, 25000, 24550, null, null],
  [220000, 19, 54500, 53500, 27250, 26750, null, null],
  [240000, 20, 57000, 56000, 28500, 28000, null, null],
  [270000, 21, 59000, 58000, 29500, 29000, null, null],
  [290000, 22, 60500, 59400, 30250, 29700, null, null],
  [310000, 23, 65500, 64300, 32750, 32150, null, null],
  [330000, 24, 70000, 68800, 35000, 34400, null, null],
  [350000, 25, 73000, 71700, 36500, 35850, null, null],
  [380000, 26, 74000, 72700, 37000, 36350, null, null],
  [400000, 27, 81500, 80100, 40750, 40050, null, null],
  [500000, 28, 82800, 81400, 41400, 40700, null, null],
];
const kawasakiCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of KAWASAKI_TABLE) {
  const f = { father: { shotokuwari: idx } };
  kawasakiCases.push({ name: `川崎:所得割${idx} 第1子 標準=${std}`, muni: kawasaki, input: { ...f }, expected: { monthly: std, level } });
  kawasakiCases.push({ name: `川崎:所得割${idx} 第1子 短時間=${sh}`, muni: kawasaki, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  kawasakiCases.push({ name: `川崎:所得割${idx} 第2子 標準=${c2std}`, muni: kawasaki, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  kawasakiCases.push({ name: `川崎:所得割${idx} 第2子 短時間=${c2sh}`, muni: kawasaki, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  kawasakiCases.push({ name: `川崎:所得割${idx} 第3子=0`, muni: kawasaki, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  kawasakiCases.push({ name: `川崎:所得割${idx} 在園していない年上の子1人→第2子 標準=${c2std}`, muni: kawasaki, input: { ...f, olderNotEnrolled: 1 }, expected: { monthly: c2std } });
  kawasakiCases.push({ name: `川崎:所得割${idx} 在園していない年上の子2人→第3子=0`, muni: kawasaki, input: { ...f, olderNotEnrolled: 2 }, expected: { monthly: 0 } });
  if (hStd != null) {
    kawasakiCases.push({ name: `川崎:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: kawasaki, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    kawasakiCases.push({ name: `川崎:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: kawasaki, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    kawasakiCases.push({ name: `川崎:ひとり親等 所得割${idx} 第2子=0`, muni: kawasaki, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    kawasakiCases.push({ name: `川崎:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: kawasaki, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    kawasakiCases.push({ name: `川崎:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: kawasaki, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
kawasakiCases.push(
  { name: '川崎:生活保護世帯=0', muni: kawasaki, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '川崎:非課税世帯=0', muni: kawasaki, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '川崎:境界 所得割1→C2=6300', muni: kawasaki, input: { father: { shotokuwari: 1 } }, expected: { monthly: 6300, level: 4 } },
  { name: '川崎:境界 4,999→C2=6300', muni: kawasaki, input: { father: { shotokuwari: 4999 } }, expected: { monthly: 6300, level: 4 } },
  { name: '川崎:境界 5,000→C3=7100', muni: kawasaki, input: { father: { shotokuwari: 5000 } }, expected: { monthly: 7100, level: 5 } },
  { name: '川崎:境界 48,600→C4=9200', muni: kawasaki, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 9200, level: 6 } },
  { name: '川崎:境界 50,400→C5=11700', muni: kawasaki, input: { father: { shotokuwari: 50400 } }, expected: { monthly: 11700, level: 7 } },
  { name: '川崎:境界 60,000→C6=14700', muni: kawasaki, input: { father: { shotokuwari: 60000 } }, expected: { monthly: 14700, level: 8 } },
  { name: '川崎:境界 70,800→C7=18200', muni: kawasaki, input: { father: { shotokuwari: 70800 } }, expected: { monthly: 18200, level: 9 } },
  { name: '川崎:境界 84,599→C7=18200', muni: kawasaki, input: { father: { shotokuwari: 84599 } }, expected: { monthly: 18200, level: 10 } },
  { name: '川崎:境界 84,600→C8=22000', muni: kawasaki, input: { father: { shotokuwari: 84600 } }, expected: { monthly: 22000, level: 11 } },
  { name: '川崎:境界 97,000→C9=25700', muni: kawasaki, input: { father: { shotokuwari: 97000 } }, expected: { monthly: 25700, level: 12 } },
  { name: '川崎:境界 169,000→C14=45200', muni: kawasaki, input: { father: { shotokuwari: 169000 } }, expected: { monthly: 45200, level: 17 } },
  { name: '川崎:境界 301,000→C20=65500', muni: kawasaki, input: { father: { shotokuwari: 301000 } }, expected: { monthly: 65500, level: 23 } },
  { name: '川崎:境界 396,999→C23=74000', muni: kawasaki, input: { father: { shotokuwari: 396999 } }, expected: { monthly: 74000, level: 26 } },
  { name: '川崎:境界 397,000→C24=81500', muni: kawasaki, input: { father: { shotokuwari: 397000 } }, expected: { monthly: 81500, level: 27 } },
  { name: '川崎:境界 475,299→C24=81500', muni: kawasaki, input: { father: { shotokuwari: 475299 } }, expected: { monthly: 81500, level: 27 } },
  { name: '川崎:境界 475,300→C25=82800', muni: kawasaki, input: { father: { shotokuwari: 475300 } }, expected: { monthly: 82800, level: 28 } },
  { name: '川崎:ひとり親世帯等 境界 77,100→無料', muni: kawasaki, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 0, level: 9 } },
  { name: '川崎:ひとり親世帯等 境界 77,101→通常 C7=18200', muni: kawasaki, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 18200, level: 10 } },
  { name: '川崎:6/8補正 税額通知 64,800→48,600→C4=9200', muni: kawasaki, input: { father: { shotokuwari: 64800 }, isSeireiNotice: true }, expected: { monthly: 9200, level: 6 } },
  { name: '川崎:補正なしの入力 64,800→C6=14700', muni: kawasaki, input: { father: { shotokuwari: 64800 } }, expected: { monthly: 14700, level: 8 } },
  { name: '川崎:小規模B型 C1 標準=3600', muni: kawasaki, input: { father: { shotokuwari: 0 }, facility: 'kogataB' }, expected: { monthly: 3600, level: 3 } },
  { name: '川崎:小規模B型 C9(100,000) 標準=20600', muni: kawasaki, input: { father: { shotokuwari: 100000 }, facility: 'kogataB' }, expected: { monthly: 20600, level: 12 } },
  { name: '川崎:小規模B型 C9(100,000) 短時間=20300', muni: kawasaki, input: { father: { shotokuwari: 100000 }, facility: 'kogataB', timeType: 'short' }, expected: { monthly: 20300, level: 12 } },
  { name: '川崎:小規模B型 C9(100,000) 第2子 標準=10300', muni: kawasaki, input: { father: { shotokuwari: 100000 }, facility: 'kogataB', childOrder: 2 }, expected: { monthly: 10300 } },
  { name: '川崎:小規模B型 C9(100,000) 第2子 短時間=10150', muni: kawasaki, input: { father: { shotokuwari: 100000 }, facility: 'kogataB', childOrder: 2, timeType: 'short' }, expected: { monthly: 10150 } },
  { name: '川崎:小規模B型 C25(500,000) 標準=66200', muni: kawasaki, input: { father: { shotokuwari: 500000 }, facility: 'kogataB' }, expected: { monthly: 66200, level: 28 } },
  { name: '川崎:小規模B型 C25(500,000) 短時間=65100', muni: kawasaki, input: { father: { shotokuwari: 500000 }, facility: 'kogataB', timeType: 'short' }, expected: { monthly: 65100, level: 28 } },
  { name: '川崎:小規模B型 C17(240,000) 第2子 短時間=22400', muni: kawasaki, input: { father: { shotokuwari: 240000 }, facility: 'kogataB', childOrder: 2, timeType: 'short' }, expected: { monthly: 22400 } },
  { name: '川崎:家庭的保育 C1=2800', muni: kawasaki, input: { father: { shotokuwari: 0 }, facility: 'katei' }, expected: { monthly: 2800, level: 3 } },
  { name: '川崎:家庭的保育 C9(100,000)=16400', muni: kawasaki, input: { father: { shotokuwari: 100000 }, facility: 'katei' }, expected: { monthly: 16400, level: 12 } },
  { name: '川崎:家庭的保育 C9(100,000) 第2子=8200', muni: kawasaki, input: { father: { shotokuwari: 100000 }, facility: 'katei', childOrder: 2 }, expected: { monthly: 8200 } },
  { name: '川崎:家庭的保育 C16(220,000)=34800', muni: kawasaki, input: { father: { shotokuwari: 220000 }, facility: 'katei' }, expected: { monthly: 34800, level: 19 } },
  { name: '川崎:家庭的保育 C25(500,000)=52900', muni: kawasaki, input: { father: { shotokuwari: 500000 }, facility: 'katei' }, expected: { monthly: 52900, level: 28 } },
  { name: '川崎:家庭的保育 C25(500,000) 第2子=26450', muni: kawasaki, input: { father: { shotokuwari: 500000 }, facility: 'katei', childOrder: 2 }, expected: { monthly: 26450 } },
  { name: '川崎:家庭的保育 ひとり親世帯等 70,000→無料', muni: kawasaki, input: { father: { shotokuwari: 70000 }, facility: 'katei', hitorioya: true }, expected: { monthly: 0 } },
  { name: '川崎:高所得でも在園していない年上の子を数える（500,000・1人）→第2子 41400', muni: kawasaki, input: { father: { shotokuwari: 500000 }, olderNotEnrolled: 1 }, expected: { monthly: 41400 } },
);

// --- 実自治体: 仙台市(04100) 令和8年度 教育・保育給付認定における利用者負担額等（月額）令和8年9月時点 ---
// 政令市（指定都市の税額通知は 6/8 補正）。C1=均等割のみ 7,650（maxShotokuwari:0）。
// 令和8年9月から第2子以降は無料（生計が同一の子等を年齢・施設利用を問わず数える）。
// ひとり親世帯・障害者世帯= 77,101円未満は第1子に別表の額（C1〜C5）。C5 は 77,101 で 2 段（level 7・8）。
// 期待値は市の PDF（price_list_r0809.pdf）から目で読んで入力した額（データファイルは施行細則 別表から作っており、写していない）。
// 出典: https://www.city.sendai.jp/nintechosa/kurashi/kenkotofukushi/kosodate/documents/price_list_r0809.pdf (2026-12-13 取得)
const sendai = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/sendai/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]（表の各行の範囲内の 1 点）
const SENDAI_TABLE = [
  [0, 3, 7650, 7650, 0, 0, 1990, 1990],
  [30000, 4, 8860, 8860, 0, 0, 2350, 2350],
  [50000, 5, 11700, 11700, 0, 0, 3510, 3510],
  [60000, 6, 15300, 15300, 0, 0, 4590, 4590],
  [75000, 7, 20700, 20400, 0, 0, 6210, 6210],
  [80000, 8, 20700, 20400, 0, 0, null, null],
  [90000, 9, 27400, 27000, 0, 0, null, null],
  [100000, 10, 33500, 33000, 0, 0, null, null],
  [120000, 11, 39000, 38400, 0, 0, null, null],
  [150000, 12, 44500, 43800, 0, 0, null, null],
  [200000, 13, 49900, 49100, 0, 0, null, null],
  [250000, 14, 55400, 54500, 0, 0, null, null],
  [350000, 15, 59200, 58200, 0, 0, null, null],
  [400000, 16, 62400, 61400, 0, 0, null, null],
  [500000, 17, 65200, 64100, 0, 0, null, null],
  [600000, 18, 67600, 66500, 0, 0, null, null],
  [700000, 19, 70000, 68900, 0, 0, null, null],
];
const sendaiCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of SENDAI_TABLE) {
  const f = { father: { shotokuwari: idx } };
  sendaiCases.push({ name: `仙台:所得割${idx} 第1子 標準=${std}`, muni: sendai, input: { ...f }, expected: { monthly: std, level } });
  sendaiCases.push({ name: `仙台:所得割${idx} 第1子 短時間=${sh}`, muni: sendai, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  sendaiCases.push({ name: `仙台:所得割${idx} 第2子 標準=${c2std}`, muni: sendai, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  sendaiCases.push({ name: `仙台:所得割${idx} 第2子 短時間=${c2sh}`, muni: sendai, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  sendaiCases.push({ name: `仙台:所得割${idx} 第3子=0`, muni: sendai, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  sendaiCases.push({ name: `仙台:所得割${idx} 在園していない年上の子1人→第2子 標準=${c2std}`, muni: sendai, input: { ...f, olderNotEnrolled: 1 }, expected: { monthly: c2std } });
  sendaiCases.push({ name: `仙台:所得割${idx} 在園していない年上の子2人→第3子=0`, muni: sendai, input: { ...f, olderNotEnrolled: 2 }, expected: { monthly: 0 } });
  if (hStd != null) {
    sendaiCases.push({ name: `仙台:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: sendai, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    sendaiCases.push({ name: `仙台:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: sendai, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    sendaiCases.push({ name: `仙台:ひとり親等 所得割${idx} 第2子=0`, muni: sendai, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    sendaiCases.push({ name: `仙台:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: sendai, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    sendaiCases.push({ name: `仙台:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: sendai, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
sendaiCases.push(
  { name: '仙台:生活保護世帯=0', muni: sendai, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '仙台:非課税世帯=0', muni: sendai, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '仙台:境界 所得割1→C2=8860', muni: sendai, input: { father: { shotokuwari: 1 } }, expected: { monthly: 8860, level: 4 } },
  { name: '仙台:境界 48,599→C2=8860', muni: sendai, input: { father: { shotokuwari: 48599 } }, expected: { monthly: 8860, level: 4 } },
  { name: '仙台:境界 48,600→C3=11700', muni: sendai, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 11700, level: 5 } },
  { name: '仙台:境界 54,000→C4=15300', muni: sendai, input: { father: { shotokuwari: 54000 } }, expected: { monthly: 15300, level: 6 } },
  { name: '仙台:境界 69,000→C5=20700', muni: sendai, input: { father: { shotokuwari: 69000 } }, expected: { monthly: 20700, level: 7 } },
  { name: '仙台:境界 82,999→C5=20700', muni: sendai, input: { father: { shotokuwari: 82999 } }, expected: { monthly: 20700, level: 8 } },
  { name: '仙台:境界 83,000→C6=27400', muni: sendai, input: { father: { shotokuwari: 83000 } }, expected: { monthly: 27400, level: 9 } },
  { name: '仙台:境界 97,000→C7=33500', muni: sendai, input: { father: { shotokuwari: 97000 } }, expected: { monthly: 33500, level: 10 } },
  { name: '仙台:境界 114,000→C8=39000', muni: sendai, input: { father: { shotokuwari: 114000 } }, expected: { monthly: 39000, level: 11 } },
  { name: '仙台:境界 134,000→C9=44500', muni: sendai, input: { father: { shotokuwari: 134000 } }, expected: { monthly: 44500, level: 12 } },
  { name: '仙台:境界 169,000→C10=49900', muni: sendai, input: { father: { shotokuwari: 169000 } }, expected: { monthly: 49900, level: 13 } },
  { name: '仙台:境界 221,000→C11=55400', muni: sendai, input: { father: { shotokuwari: 221000 } }, expected: { monthly: 55400, level: 14 } },
  { name: '仙台:境界 301,000→C12=59200', muni: sendai, input: { father: { shotokuwari: 301000 } }, expected: { monthly: 59200, level: 15 } },
  { name: '仙台:境界 397,000→C13=62400', muni: sendai, input: { father: { shotokuwari: 397000 } }, expected: { monthly: 62400, level: 16 } },
  { name: '仙台:境界 457,000→C14=65200', muni: sendai, input: { father: { shotokuwari: 457000 } }, expected: { monthly: 65200, level: 17 } },
  { name: '仙台:境界 519,000→C15=67600', muni: sendai, input: { father: { shotokuwari: 519000 } }, expected: { monthly: 67600, level: 18 } },
  { name: '仙台:境界 610,999→C15=67600', muni: sendai, input: { father: { shotokuwari: 610999 } }, expected: { monthly: 67600, level: 18 } },
  { name: '仙台:境界 611,000→C16=70000', muni: sendai, input: { father: { shotokuwari: 611000 } }, expected: { monthly: 70000, level: 19 } },
  { name: '仙台:ひとり親世帯等 境界 77,100→6210', muni: sendai, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 6210, level: 7 } },
  { name: '仙台:ひとり親世帯等 境界 77,101→通常 C5=20700', muni: sendai, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 20700, level: 8 } },
  { name: '仙台:ひとり親世帯等 第2子=0', muni: sendai, input: { father: { shotokuwari: 60000 }, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } },
  { name: '仙台:6/8補正 税額通知 64,800→48,600→C3=11700', muni: sendai, input: { father: { shotokuwari: 64800 }, isSeireiNotice: true }, expected: { monthly: 11700, level: 5 } },
  { name: '仙台:補正なしの入力 64,800→C4=15300', muni: sendai, input: { father: { shotokuwari: 64800 } }, expected: { monthly: 15300, level: 6 } },
  { name: '仙台:第3子=0', muni: sendai, input: { father: { shotokuwari: 700000 }, childOrder: 3 }, expected: { monthly: 0 } },
  { name: '仙台:高所得でも在園していない年上の子を数える（700,000・1人）→第2子 0', muni: sendai, input: { father: { shotokuwari: 700000 }, olderNotEnrolled: 1 }, expected: { monthly: 0 } },
);

// --- 実自治体: 静岡市(22100) 令和8年度 静岡市利用者負担額表（保育料） ---
// 政令市（旧税率 6％で算定。税額通知は 6/8 補正）。C=所得割非課税（均等割のみ）7,500（maxShotokuwari:0）。
// 第2子以降は無料（所得・年齢・保育所等の利用を問わず数える）。
// 母子・父子世帯、在宅障がい児・者のいる世帯= C〜D4（77,101円未満）は下段の額。
// 期待値は市の PDF（202609riyoushafutangakuhyou.pdf）の税率6％の欄から目で読んで入力した額（データファイルは告示の表から作っており、写していない）。
// 出典: https://www.city.shizuoka.lg.jp/documents/2024/202609riyoushafutangakuhyou.pdf (2026-12-13 取得)
const shizuoka = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/shizuoka/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]（表の各行の範囲内の 1 点）
const SHIZUOKA_TABLE = [
  [0, 3, 7500, 7500, 0, 0, 0, 0],
  [30000, 4, 8500, 8500, 0, 0, 3100, 3100],
  [50000, 5, 13300, 12900, 0, 0, 5200, 5000],
  [65000, 6, 14800, 14400, 0, 0, 5800, 5600],
  [70000, 7, 17500, 17100, 0, 0, 7000, 6800],
  [90000, 8, 20500, 20100, 0, 0, null, null],
  [100000, 9, 25500, 24900, 0, 0, null, null],
  [120000, 10, 31500, 30900, 0, 0, null, null],
  [150000, 11, 32500, 31900, 0, 0, null, null],
  [180000, 12, 39000, 38100, 0, 0, null, null],
  [195000, 13, 42000, 41100, 0, 0, null, null],
  [205000, 14, 45000, 44100, 0, 0, null, null],
  [230000, 15, 45000, 44100, 0, 0, null, null],
  [280000, 16, 46500, 45600, 0, 0, null, null],
  [320000, 17, 52000, 50800, 0, 0, null, null],
  [350000, 18, 55200, 54000, 0, 0, null, null],
  [400000, 19, 57200, 55600, 0, 0, null, null],
];
const shizuokaCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of SHIZUOKA_TABLE) {
  const f = { father: { shotokuwari: idx } };
  shizuokaCases.push({ name: `静岡:所得割${idx} 第1子 標準=${std}`, muni: shizuoka, input: { ...f }, expected: { monthly: std, level } });
  shizuokaCases.push({ name: `静岡:所得割${idx} 第1子 短時間=${sh}`, muni: shizuoka, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  shizuokaCases.push({ name: `静岡:所得割${idx} 第2子 標準=${c2std}`, muni: shizuoka, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  shizuokaCases.push({ name: `静岡:所得割${idx} 第2子 短時間=${c2sh}`, muni: shizuoka, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  shizuokaCases.push({ name: `静岡:所得割${idx} 第3子=0`, muni: shizuoka, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  shizuokaCases.push({ name: `静岡:所得割${idx} 在園していない年上の子1人→第2子 標準=${c2std}`, muni: shizuoka, input: { ...f, olderNotEnrolled: 1 }, expected: { monthly: c2std } });
  shizuokaCases.push({ name: `静岡:所得割${idx} 在園していない年上の子2人→第3子=0`, muni: shizuoka, input: { ...f, olderNotEnrolled: 2 }, expected: { monthly: 0 } });
  if (hStd != null) {
    shizuokaCases.push({ name: `静岡:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: shizuoka, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    shizuokaCases.push({ name: `静岡:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: shizuoka, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    shizuokaCases.push({ name: `静岡:ひとり親等 所得割${idx} 第2子=0`, muni: shizuoka, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    shizuokaCases.push({ name: `静岡:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: shizuoka, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    shizuokaCases.push({ name: `静岡:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: shizuoka, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
shizuokaCases.push(
  { name: '静岡:生活保護世帯=0', muni: shizuoka, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '静岡:非課税世帯=0', muni: shizuoka, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '静岡:境界 所得割1→D1=8500', muni: shizuoka, input: { father: { shotokuwari: 1 } }, expected: { monthly: 8500, level: 4 } },
  { name: '静岡:境界 48,599→D1=8500', muni: shizuoka, input: { father: { shotokuwari: 48599 } }, expected: { monthly: 8500, level: 4 } },
  { name: '静岡:境界 48,600→D2=13300', muni: shizuoka, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 13300, level: 5 } },
  { name: '静岡:境界 60,000→D3=14800', muni: shizuoka, input: { father: { shotokuwari: 60000 } }, expected: { monthly: 14800, level: 6 } },
  { name: '静岡:境界 67,000→D4=17500', muni: shizuoka, input: { father: { shotokuwari: 67000 } }, expected: { monthly: 17500, level: 7 } },
  { name: '静岡:境界 77,100→D4=17500', muni: shizuoka, input: { father: { shotokuwari: 77100 } }, expected: { monthly: 17500, level: 7 } },
  { name: '静岡:境界 77,101→D5=20500', muni: shizuoka, input: { father: { shotokuwari: 77101 } }, expected: { monthly: 20500, level: 8 } },
  { name: '静岡:境界 97,000→D6=25500', muni: shizuoka, input: { father: { shotokuwari: 97000 } }, expected: { monthly: 25500, level: 9 } },
  { name: '静岡:境界 115,000→D7=31500', muni: shizuoka, input: { father: { shotokuwari: 115000 } }, expected: { monthly: 31500, level: 10 } },
  { name: '静岡:境界 133,000→D8=32500', muni: shizuoka, input: { father: { shotokuwari: 133000 } }, expected: { monthly: 32500, level: 11 } },
  { name: '静岡:境界 169,000→D9=39000', muni: shizuoka, input: { father: { shotokuwari: 169000 } }, expected: { monthly: 39000, level: 12 } },
  { name: '静岡:境界 189,000→D10=42000', muni: shizuoka, input: { father: { shotokuwari: 189000 } }, expected: { monthly: 42000, level: 13 } },
  { name: '静岡:境界 199,000→D11=45000', muni: shizuoka, input: { father: { shotokuwari: 199000 } }, expected: { monthly: 45000, level: 14 } },
  { name: '静岡:境界 211,000→D12=45000', muni: shizuoka, input: { father: { shotokuwari: 211000 } }, expected: { monthly: 45000, level: 15 } },
  { name: '静岡:境界 247,000→D13=46500', muni: shizuoka, input: { father: { shotokuwari: 247000 } }, expected: { monthly: 46500, level: 16 } },
  { name: '静岡:境界 301,000→D14=52000', muni: shizuoka, input: { father: { shotokuwari: 301000 } }, expected: { monthly: 52000, level: 17 } },
  { name: '静岡:境界 339,000→D15=55200', muni: shizuoka, input: { father: { shotokuwari: 339000 } }, expected: { monthly: 55200, level: 18 } },
  { name: '静岡:境界 396,999→D15=55200', muni: shizuoka, input: { father: { shotokuwari: 396999 } }, expected: { monthly: 55200, level: 18 } },
  { name: '静岡:境界 397,000→D16=57200', muni: shizuoka, input: { father: { shotokuwari: 397000 } }, expected: { monthly: 57200, level: 19 } },
  { name: '静岡:母子・父子世帯等 境界 77,100→7000', muni: shizuoka, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 7000, level: 7 } },
  { name: '静岡:母子・父子世帯等 境界 77,101→通常 D5=20500', muni: shizuoka, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 20500, level: 8 } },
  { name: '静岡:母子・父子世帯等 均等割のみ=0', muni: shizuoka, input: { father: { shotokuwari: 0 }, hitorioya: true }, expected: { monthly: 0, level: 3 } },
  { name: '静岡:6/8補正 税額通知 64,800→48,600→D2=13300', muni: shizuoka, input: { father: { shotokuwari: 64800 }, isSeireiNotice: true }, expected: { monthly: 13300, level: 5 } },
  { name: '静岡:6/8補正 税額通知 529,300→396,975→D15=55200', muni: shizuoka, input: { father: { shotokuwari: 529300 }, isSeireiNotice: true }, expected: { monthly: 55200, level: 18 } },
  { name: '静岡:第3子=0', muni: shizuoka, input: { father: { shotokuwari: 400000 }, childOrder: 3 }, expected: { monthly: 0 } },
  { name: '静岡:高所得でも在園していない年上の子を数える（400,000・1人）→第2子 0', muni: shizuoka, input: { father: { shotokuwari: 400000 }, olderNotEnrolled: 1 }, expected: { monthly: 0 } },
);

// --- 実自治体: 北九州市(40100) 令和8年度保育料【3歳未満児】令和8年4月〜適用分 ---
// 政令市（旧税率 6％で算定。税額通知は 6/8 補正）。C1=均等割のみ 12,000/11,800（maxShotokuwari:0）。
// 2人目以降は無料（上の子の利用の有無・年齢を問わず数える）。
// ひとり親世帯等= 77,101円未満は表2の額。D2 は 77,101 で 2 段（level 6・7）。
// 期待値は市の PDF（001137686.pdf）の表1・表2から目で読んで入力した額（データファイルは施行細則 別表と備考8 から作っており、写していない）。
// 出典: https://www.city.kitakyushu.lg.jp/files/001137686.pdf (2026-12-13 取得)
const kitakyushu = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/kitakyushu/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]（表の各行の範囲内の 1 点）
const KITAKYUSHU_TABLE = [
  [0, 3, 12000, 11800, 0, 0, 6000, 5900],
  [30000, 4, 14100, 13900, 0, 0, 7050, 6950],
  [50000, 5, 17100, 16800, 0, 0, 7200, 7100],
  [60000, 6, 21600, 21200, 0, 0, 7200, 7100],
  [78000, 7, 21600, 21200, 0, 0, null, null],
  [90000, 8, 28400, 27900, 0, 0, null, null],
  [100000, 9, 33200, 32600, 0, 0, null, null],
  [130000, 10, 39900, 39200, 0, 0, null, null],
  [160000, 11, 43800, 43000, 0, 0, null, null],
  [200000, 12, 49800, 48900, 0, 0, null, null],
  [250000, 13, 52800, 51900, 0, 0, null, null],
  [280000, 14, 55800, 54800, 0, 0, null, null],
  [320000, 15, 59300, 58300, 0, 0, null, null],
  [380000, 16, 61300, 60200, 0, 0, null, null],
  [400000, 17, 63300, 62200, 0, 0, null, null],
];
const kitakyushuCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of KITAKYUSHU_TABLE) {
  const f = { father: { shotokuwari: idx } };
  kitakyushuCases.push({ name: `北九州:所得割${idx} 第1子 標準=${std}`, muni: kitakyushu, input: { ...f }, expected: { monthly: std, level } });
  kitakyushuCases.push({ name: `北九州:所得割${idx} 第1子 短時間=${sh}`, muni: kitakyushu, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  kitakyushuCases.push({ name: `北九州:所得割${idx} 第2子 標準=${c2std}`, muni: kitakyushu, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  kitakyushuCases.push({ name: `北九州:所得割${idx} 第2子 短時間=${c2sh}`, muni: kitakyushu, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  kitakyushuCases.push({ name: `北九州:所得割${idx} 第3子=0`, muni: kitakyushu, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  kitakyushuCases.push({ name: `北九州:所得割${idx} 在園していない年上の子1人→第2子 標準=${c2std}`, muni: kitakyushu, input: { ...f, olderNotEnrolled: 1 }, expected: { monthly: c2std } });
  kitakyushuCases.push({ name: `北九州:所得割${idx} 在園していない年上の子2人→第3子=0`, muni: kitakyushu, input: { ...f, olderNotEnrolled: 2 }, expected: { monthly: 0 } });
  if (hStd != null) {
    kitakyushuCases.push({ name: `北九州:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: kitakyushu, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    kitakyushuCases.push({ name: `北九州:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: kitakyushu, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    kitakyushuCases.push({ name: `北九州:ひとり親等 所得割${idx} 第2子=0`, muni: kitakyushu, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    kitakyushuCases.push({ name: `北九州:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: kitakyushu, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    kitakyushuCases.push({ name: `北九州:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: kitakyushu, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
kitakyushuCases.push(
  { name: '北九州:生活保護世帯=0', muni: kitakyushu, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '北九州:非課税世帯=0', muni: kitakyushu, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '北九州:境界 所得割1→C2=14100', muni: kitakyushu, input: { father: { shotokuwari: 1 } }, expected: { monthly: 14100, level: 4 } },
  { name: '北九州:境界 48,599→C2=14100', muni: kitakyushu, input: { father: { shotokuwari: 48599 } }, expected: { monthly: 14100, level: 4 } },
  { name: '北九州:境界 48,600→D1=17100', muni: kitakyushu, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 17100, level: 5 } },
  { name: '北九州:境界 55,000→D2=21600', muni: kitakyushu, input: { father: { shotokuwari: 55000 } }, expected: { monthly: 21600, level: 6 } },
  { name: '北九州:境界 78,999→D2=21600', muni: kitakyushu, input: { father: { shotokuwari: 78999 } }, expected: { monthly: 21600, level: 7 } },
  { name: '北九州:境界 79,000→D3=28400', muni: kitakyushu, input: { father: { shotokuwari: 79000 } }, expected: { monthly: 28400, level: 8 } },
  { name: '北九州:境界 97,000→D4=33200', muni: kitakyushu, input: { father: { shotokuwari: 97000 } }, expected: { monthly: 33200, level: 9 } },
  { name: '北九州:境界 115,000→D5=39900', muni: kitakyushu, input: { father: { shotokuwari: 115000 } }, expected: { monthly: 39900, level: 10 } },
  { name: '北九州:境界 152,000→D6=43800', muni: kitakyushu, input: { father: { shotokuwari: 152000 } }, expected: { monthly: 43800, level: 11 } },
  { name: '北九州:境界 169,000→D7=49800', muni: kitakyushu, input: { father: { shotokuwari: 169000 } }, expected: { monthly: 49800, level: 12 } },
  { name: '北九州:境界 230,000→D8=52800', muni: kitakyushu, input: { father: { shotokuwari: 230000 } }, expected: { monthly: 52800, level: 13 } },
  { name: '北九州:境界 269,000→D9=55800', muni: kitakyushu, input: { father: { shotokuwari: 269000 } }, expected: { monthly: 55800, level: 14 } },
  { name: '北九州:境界 301,000→D10=59300', muni: kitakyushu, input: { father: { shotokuwari: 301000 } }, expected: { monthly: 59300, level: 15 } },
  { name: '北九州:境界 351,000→D11=61300', muni: kitakyushu, input: { father: { shotokuwari: 351000 } }, expected: { monthly: 61300, level: 16 } },
  { name: '北九州:境界 396,999→D11=61300', muni: kitakyushu, input: { father: { shotokuwari: 396999 } }, expected: { monthly: 61300, level: 16 } },
  { name: '北九州:境界 397,000→D12=63300', muni: kitakyushu, input: { father: { shotokuwari: 397000 } }, expected: { monthly: 63300, level: 17 } },
  { name: '北九州:ひとり親世帯等 境界 77,100→7200', muni: kitakyushu, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 7200, level: 6 } },
  { name: '北九州:ひとり親世帯等 境界 77,100 短時間→7100', muni: kitakyushu, input: { father: { shotokuwari: 77100 }, hitorioya: true, timeType: 'short' }, expected: { monthly: 7100, level: 6 } },
  { name: '北九州:ひとり親世帯等 境界 77,101→通常 D2=21600', muni: kitakyushu, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 21600, level: 7 } },
  { name: '北九州:ひとり親世帯等 第2子=0', muni: kitakyushu, input: { father: { shotokuwari: 30000 }, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } },
  { name: '北九州:6/8補正 税額通知 64,800→48,600→D1=17100', muni: kitakyushu, input: { father: { shotokuwari: 64800 }, isSeireiNotice: true }, expected: { monthly: 17100, level: 5 } },
  { name: '北九州:補正なしの入力 64,800→D2=21600', muni: kitakyushu, input: { father: { shotokuwari: 64800 } }, expected: { monthly: 21600, level: 6 } },
  { name: '北九州:第3子=0', muni: kitakyushu, input: { father: { shotokuwari: 400000 }, childOrder: 3 }, expected: { monthly: 0 } },
  { name: '北九州:高所得でも在園していない年上の子を数える（400,000・1人）→第2子 0', muni: kitakyushu, input: { father: { shotokuwari: 400000 }, olderNotEnrolled: 1 }, expected: { monthly: 0 } },
);

// --- 実自治体: さいたま市(11100) 子ども・子育て新制度における利用者負担額 ---
// 政令市（従前の税率 6％に換算。税額通知は 6/8 補正）。第3階層=均等割額のみ 8,000/7,800（maxShotokuwari:0）。
// 令和8年9月から、生計が同一の子が2人以上いる世帯の第2子は半額・第3子以降は無料（年齢・在園を問わず数える）。
// ひとり親世帯等= 77,101円未満は第1子半額（63,900円以上は 9,000円）、第2子以降無料。
// 期待値は市の PDF（riyousyahutanngaku.pdf）の表と注2 から目で読んで入力した額（データファイルは「保育施設利用のてびき」の表から作っており、写していない）。
// 出典: https://www.city.saitama.lg.jp/003/001/015/001/p042312_d/fil/riyousyahutanngaku.pdf (2026-12-13 取得)
const saitama = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/saitama/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]（表の各行の範囲内の 1 点）
const SAITAMA_TABLE = [
  [0, 3, 8000, 7800, 4000, 3900, 4000, 3900],
  [30000, 4, 10000, 9800, 5000, 4900, 5000, 4900],
  [50000, 5, 12500, 12200, 6250, 6100, 6250, 6100],
  [60000, 6, 12500, 12200, 6250, 6100, 6250, 6100],
  [70000, 7, 19500, 19100, 9750, 9550, 9000, 9000],
  [90000, 8, 19500, 19100, 9750, 9550, null, null],
  [100000, 9, 33000, 32400, 16500, 16200, null, null],
  [150000, 10, 44000, 43200, 22000, 21600, null, null],
  [200000, 11, 55000, 54000, 27500, 27000, null, null],
  [350000, 12, 60000, 58900, 30000, 29450, null, null],
  [400000, 13, 72800, 71500, 36400, 35750, null, null],
];
const saitamaCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of SAITAMA_TABLE) {
  const f = { father: { shotokuwari: idx } };
  saitamaCases.push({ name: `さいたま:所得割${idx} 第1子 標準=${std}`, muni: saitama, input: { ...f }, expected: { monthly: std, level } });
  saitamaCases.push({ name: `さいたま:所得割${idx} 第1子 短時間=${sh}`, muni: saitama, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  saitamaCases.push({ name: `さいたま:所得割${idx} 第2子 標準=${c2std}`, muni: saitama, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  saitamaCases.push({ name: `さいたま:所得割${idx} 第2子 短時間=${c2sh}`, muni: saitama, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  saitamaCases.push({ name: `さいたま:所得割${idx} 第3子=0`, muni: saitama, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  saitamaCases.push({ name: `さいたま:所得割${idx} 在園していない年上の子1人→第2子 標準=${c2std}`, muni: saitama, input: { ...f, olderNotEnrolled: 1 }, expected: { monthly: c2std } });
  saitamaCases.push({ name: `さいたま:所得割${idx} 在園していない年上の子2人→第3子=0`, muni: saitama, input: { ...f, olderNotEnrolled: 2 }, expected: { monthly: 0 } });
  if (hStd != null) {
    saitamaCases.push({ name: `さいたま:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: saitama, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    saitamaCases.push({ name: `さいたま:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: saitama, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    saitamaCases.push({ name: `さいたま:ひとり親等 所得割${idx} 第2子=0`, muni: saitama, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    saitamaCases.push({ name: `さいたま:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: saitama, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    saitamaCases.push({ name: `さいたま:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: saitama, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
saitamaCases.push(
  { name: 'さいたま:生活保護世帯=0', muni: saitama, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: 'さいたま:非課税世帯=0', muni: saitama, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: 'さいたま:境界 所得割1→第4=10000', muni: saitama, input: { father: { shotokuwari: 1 } }, expected: { monthly: 10000, level: 4 } },
  { name: 'さいたま:境界 48,599→第4=10000', muni: saitama, input: { father: { shotokuwari: 48599 } }, expected: { monthly: 10000, level: 4 } },
  { name: 'さいたま:境界 48,600→第5=12500', muni: saitama, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 12500, level: 5 } },
  { name: 'さいたま:境界 63,899→第5=12500', muni: saitama, input: { father: { shotokuwari: 63899 } }, expected: { monthly: 12500, level: 6 } },
  { name: 'さいたま:境界 63,900→第6=19500', muni: saitama, input: { father: { shotokuwari: 63900 } }, expected: { monthly: 19500, level: 7 } },
  { name: 'さいたま:境界 96,999→第6=19500', muni: saitama, input: { father: { shotokuwari: 96999 } }, expected: { monthly: 19500, level: 8 } },
  { name: 'さいたま:境界 97,000→第7=33000', muni: saitama, input: { father: { shotokuwari: 97000 } }, expected: { monthly: 33000, level: 9 } },
  { name: 'さいたま:境界 137,600→第8=44000', muni: saitama, input: { father: { shotokuwari: 137600 } }, expected: { monthly: 44000, level: 10 } },
  { name: 'さいたま:境界 169,000→第9=55000', muni: saitama, input: { father: { shotokuwari: 169000 } }, expected: { monthly: 55000, level: 11 } },
  { name: 'さいたま:境界 301,000→第10=60000', muni: saitama, input: { father: { shotokuwari: 301000 } }, expected: { monthly: 60000, level: 12 } },
  { name: 'さいたま:境界 396,999→第10=60000', muni: saitama, input: { father: { shotokuwari: 396999 } }, expected: { monthly: 60000, level: 12 } },
  { name: 'さいたま:境界 397,000→第11=72800', muni: saitama, input: { father: { shotokuwari: 397000 } }, expected: { monthly: 72800, level: 13 } },
  { name: 'さいたま:ひとり親世帯等 境界 63,899→6250', muni: saitama, input: { father: { shotokuwari: 63899 }, hitorioya: true }, expected: { monthly: 6250, level: 6 } },
  { name: 'さいたま:ひとり親世帯等 境界 63,900→9000', muni: saitama, input: { father: { shotokuwari: 63900 }, hitorioya: true }, expected: { monthly: 9000, level: 7 } },
  { name: 'さいたま:ひとり親世帯等 境界 77,100→9000', muni: saitama, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 9000, level: 7 } },
  { name: 'さいたま:ひとり親世帯等 境界 77,101→通常 第6=19500', muni: saitama, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 19500, level: 8 } },
  { name: 'さいたま:ひとり親世帯等 第2子=0', muni: saitama, input: { father: { shotokuwari: 60000 }, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } },
  { name: 'さいたま:6/8補正 税額通知 64,800→48,600→第5=12500', muni: saitama, input: { father: { shotokuwari: 64800 }, isSeireiNotice: true }, expected: { monthly: 12500, level: 5 } },
  { name: 'さいたま:補正なしの入力 64,800→第6=19500', muni: saitama, input: { father: { shotokuwari: 64800 } }, expected: { monthly: 19500, level: 7 } },
  { name: 'さいたま:第3子=0', muni: saitama, input: { father: { shotokuwari: 400000 }, childOrder: 3 }, expected: { monthly: 0 } },
  { name: 'さいたま:高所得でも在園していない年上の子を数える（400,000・1人）→第2子 36400', muni: saitama, input: { father: { shotokuwari: 400000 }, olderNotEnrolled: 1 }, expected: { monthly: 36400 } },
  { name: 'さいたま:高所得でも在園していない年上の子を数える（400,000・2人）→第3子 0', muni: saitama, input: { father: { shotokuwari: 400000 }, olderNotEnrolled: 2 }, expected: { monthly: 0 } },
);

// --- 実自治体: 東大阪市(27227) 利用者負担額表（2・3号認定）【令和8年度】 ---
// 一般市（6/8 補正なし）。表の額は 0歳児・1歳児の欄。2歳児クラスは令和8年度から無料（freePolicy.ages=['age2']）。
// 均等割のみの世帯は 03B（所得割課税額 48,600円未満）に入る。母子（父子）世帯・在宅障害児（者）のいる世帯= 03A（48,600円未満）・D01A（77,101円未満）は 6,520・第2子 0。
// D01(97,000円未満)は 57,700 と 77,101 で分けてある（level 4〜6。通常の額は同じ）。
// 期待値は「令和8年度保育施設案内」の利用者負担額表【令和8年度】から直接読んだ額（データファイルは市のページ掲載の額表 PDF から作っており、写していない）。
// 出典: https://www.city.higashiosaka.lg.jp/kosodate/cmsfiles/contents/0000015/15515/sisetuannai8.pdf (2026-12-10 取得)
const higashiosaka = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/higashiosaka/hoiku-2026.json'), 'utf8'));
// [所得割の合算額, level, 第1子 標準, 第1子 短時間, 第2子 標準, 第2子 短時間, ひとり親等 標準, ひとり親等 短時間]（表の各行の範囲内の 1 点）
const HIGASHIOSAKA_TABLE = [
  [0, 3, 14130, 13990, 7060, 6990, 6520, 6520],
  [30000, 3, 14130, 13990, 7060, 6990, 6520, 6520],
  [50000, 4, 21750, 21460, 10870, 10730, 6520, 6520],
  [60000, 5, 21750, 21460, 10870, 10730, 6520, 6520],
  [90000, 6, 21750, 21460, 10870, 10730, null, null],
  [120000, 7, 32260, 31820, 16130, 15910, null, null],
  [200000, 8, 44220, 43570, 22110, 21780, null, null],
  [350000, 9, 58000, 57130, 29000, 28560, null, null],
  [400000, 10, 75400, 74240, 37700, 37120, null, null],
];
const higashiosakaCases = [];
for (const [idx, level, std, sh, c2std, c2sh, hStd, hSh] of HIGASHIOSAKA_TABLE) {
  const f = { father: { shotokuwari: idx } };
  higashiosakaCases.push({ name: `東大阪:所得割${idx} 第1子 標準=${std}`, muni: higashiosaka, input: { ...f }, expected: { monthly: std, level } });
  higashiosakaCases.push({ name: `東大阪:所得割${idx} 第1子 短時間=${sh}`, muni: higashiosaka, input: { ...f, timeType: 'short' }, expected: { monthly: sh, level } });
  higashiosakaCases.push({ name: `東大阪:所得割${idx} 第2子 標準=${c2std}`, muni: higashiosaka, input: { ...f, childOrder: 2 }, expected: { monthly: c2std } });
  higashiosakaCases.push({ name: `東大阪:所得割${idx} 第2子 短時間=${c2sh}`, muni: higashiosaka, input: { ...f, childOrder: 2, timeType: 'short' }, expected: { monthly: c2sh } });
  higashiosakaCases.push({ name: `東大阪:所得割${idx} 第3子=0`, muni: higashiosaka, input: { ...f, childOrder: 3 }, expected: { monthly: 0 } });
  if (hStd != null) {
    higashiosakaCases.push({ name: `東大阪:ひとり親等 所得割${idx} 第1子 標準=${hStd}`, muni: higashiosaka, input: { ...f, hitorioya: true }, expected: { monthly: hStd, level } });
    higashiosakaCases.push({ name: `東大阪:ひとり親等 所得割${idx} 第1子 短時間=${hSh}`, muni: higashiosaka, input: { ...f, hitorioya: true, timeType: 'short' }, expected: { monthly: hSh, level } });
    higashiosakaCases.push({ name: `東大阪:ひとり親等 所得割${idx} 第2子=0`, muni: higashiosaka, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } });
  } else {
    higashiosakaCases.push({ name: `東大阪:ひとり親等 所得割${idx}(77,101以上) 第1子=通常の額${std}`, muni: higashiosaka, input: { ...f, hitorioya: true }, expected: { monthly: std, level } });
    higashiosakaCases.push({ name: `東大阪:ひとり親等 所得割${idx}(77,101以上) 第2子=${c2std}`, muni: higashiosaka, input: { ...f, hitorioya: true, childOrder: 2 }, expected: { monthly: c2std } });
  }
}
higashiosakaCases.push(
  { name: '東大阪:生活保護世帯=0', muni: higashiosaka, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '東大阪:非課税世帯=0', muni: higashiosaka, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '東大阪:均等割のみ→03B=14130', muni: higashiosaka, input: { father: { shotokuwari: 0 }, kintowariOnly: true }, expected: { monthly: 14130, level: 3 } },
  { name: '東大阪:境界 48,599→03B=14130', muni: higashiosaka, input: { father: { shotokuwari: 48599 } }, expected: { monthly: 14130, level: 3 } },
  { name: '東大阪:境界 48,600→D01B=21750', muni: higashiosaka, input: { father: { shotokuwari: 48600 } }, expected: { monthly: 21750, level: 4 } },
  { name: '東大阪:境界 96,999→D01=21750', muni: higashiosaka, input: { father: { shotokuwari: 96999 } }, expected: { monthly: 21750, level: 6 } },
  { name: '東大阪:境界 97,000→D02=32260', muni: higashiosaka, input: { father: { shotokuwari: 97000 } }, expected: { monthly: 32260, level: 7 } },
  { name: '東大阪:境界 168,999→D02=32260', muni: higashiosaka, input: { father: { shotokuwari: 168999 } }, expected: { monthly: 32260, level: 7 } },
  { name: '東大阪:境界 169,000→D03=44220', muni: higashiosaka, input: { father: { shotokuwari: 169000 } }, expected: { monthly: 44220, level: 8 } },
  { name: '東大阪:境界 300,999→D03=44220', muni: higashiosaka, input: { father: { shotokuwari: 300999 } }, expected: { monthly: 44220, level: 8 } },
  { name: '東大阪:境界 301,000→D04=58000', muni: higashiosaka, input: { father: { shotokuwari: 301000 } }, expected: { monthly: 58000, level: 9 } },
  { name: '東大阪:境界 396,999→D04=58000', muni: higashiosaka, input: { father: { shotokuwari: 396999 } }, expected: { monthly: 58000, level: 9 } },
  { name: '東大阪:境界 397,000→D05=75400', muni: higashiosaka, input: { father: { shotokuwari: 397000 } }, expected: { monthly: 75400, level: 10 } },
  { name: '東大阪:母子世帯等 境界 48,599→03A=6520', muni: higashiosaka, input: { father: { shotokuwari: 48599 }, hitorioya: true }, expected: { monthly: 6520, level: 3 } },
  { name: '東大阪:母子世帯等 境界 77,100→D01A=6520', muni: higashiosaka, input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 6520, level: 5 } },
  { name: '東大阪:母子世帯等 境界 77,101→通常 D01=21750', muni: higashiosaka, input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 21750, level: 6 } },
  { name: '東大阪:6/8補正はしない（一般市）64,800→D01=21750', muni: higashiosaka, input: { father: { shotokuwari: 64800 }, isSeireiNotice: true }, expected: { monthly: 21750, level: 5 } },
  { name: '東大阪:D01B(50,000) 在園していない年上の子1人→年齢制限なしで第2子=10870', muni: higashiosaka, input: { father: { shotokuwari: 50000 }, olderNotEnrolled: 1 }, expected: { monthly: 10870 } },
  { name: '東大阪:D01(60,000) 在園していない年上の子1人→数えない 第1子=21750', muni: higashiosaka, input: { father: { shotokuwari: 60000 }, olderNotEnrolled: 1 }, expected: { monthly: 21750, level: 5 } },
  { name: '東大阪:D01A(60,000・母子世帯等) 在園していない年上の子1人→第2子=0', muni: higashiosaka, input: { father: { shotokuwari: 60000 }, hitorioya: true, olderNotEnrolled: 1 }, expected: { monthly: 0 } },
  { name: '東大阪:2歳児クラス D05(400,000)→無料 0', muni: higashiosaka, input: { father: { shotokuwari: 400000 }, age: 'age2' }, expected: { monthly: 0 } },
  { name: '東大阪:2歳児クラス 03B(30,000)・短時間→無料 0', muni: higashiosaka, input: { father: { shotokuwari: 30000 }, age: 'age2', timeType: 'short' }, expected: { monthly: 0 } },
  { name: '東大阪:2歳児クラス D02(120,000)・第2子→無料 0', muni: higashiosaka, input: { father: { shotokuwari: 120000 }, age: 'age2', childOrder: 2 }, expected: { monthly: 0 } },
  { name: '東大阪:0・1歳児クラス（age1_2 を明示）D05(400,000)→75400', muni: higashiosaka, input: { father: { shotokuwari: 400000 }, age: 'age1_2' }, expected: { monthly: 75400, level: 10 } },
  { name: '東大阪:0歳児クラス（age0）D03(200,000)→0・1歳の額 44220', muni: higashiosaka, input: { father: { shotokuwari: 200000 }, age: 'age0' }, expected: { monthly: 44220, level: 8 } },
);

// --- 実自治体: 浜松市(22130) 3号認定 3歳未満児 ---
// 政令市。第2子=明示実額・第3子0。母子世帯等(ひとり親)=階層3-8a(≤77,101)別額・第2子0。階層8を77,101/84,900で分割(境界食い違い)。
const hamamatsu = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/hamamatsu/hoiku-2026.json'), 'utf8'));

// --- 実自治体: 札幌市(01100) 2・3号認定 3歳未満児 ---
// 政令市(6/8補正)。第2子以降=全世帯無条件0(R6.4〜)。ひとり親等=<77,101で一律4,400(C0/D01/D02)・第2子0。D2を77,100分割。
// ⚠️出典表はR5版(現行掲載・2024-03-15更新)。R8金額の一致は未確認のため status:'provisional'。
const sapporo = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/sapporo/hoiku-2026.json'), 'utf8'));

// --- 実自治体: 新潟市(15100) 3号認定 3歳未満児 ---
// 政令市(6%算定基準で階層判定・8%通知は6/8補正)。表①=第2子実額(C/D1=0,D2A以降=第1子×1/4)。
// 表③=ひとり親/在宅障がい児者/生保 かつ 6%77,101未満(D3Aまで)。第3子以降0。表②はセレクタギャップ(未実装)。
// 出典 R8hoikuryouhyou.pdf(令和8年4月版) 全4ページ本人提供・実額確認済 → status:'verified'。
const niigata = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../data/municipalities/niigata/hoiku-2026.json'), 'utf8'));
// 下地表の brackets 不変条件も同時に検証（free 自治体は auto-scan 対象外のためここで担保）
{
  const errs = validateBrackets(otaBase);
  if (errs.length) { console.log('✗ 大田区 baseTable validateBrackets:', errs.join(' / ')); process.exit(1); }
}

// { name, muni, input, expected:{monthly, level?} }
const CASES = [
  // --- 一般市: 標準/短時間 ---
  { name: '一般:level4標準', muni: generalCity,
    input: { father: { shotokuwari: 40000 }, mother: { shotokuwari: 30000 } }, expected: { monthly: 30000, level: 4 } },
  { name: '一般:level4短時間', muni: generalCity,
    input: { father: { shotokuwari: 40000 }, mother: { shotokuwari: 30000 }, timeType: 'short' }, expected: { monthly: 29600 } },
  // --- 0歳別額（優先ケース）---
  { name: '一般:level4・0歳別額', muni: generalCity,
    input: { father: { shotokuwari: 40000 }, mother: { shotokuwari: 30000 }, age: 'age0' }, expected: { monthly: 31000 } },
  // --- ひとり親軽減（優先ケース）---
  { name: '一般:level3ひとり親', muni: generalCity,
    input: { mother: { shotokuwari: 20000 }, hitorioya: true }, expected: { monthly: 9000, level: 3 } },
  // --- 多子軽減 ---
  { name: '一般:第2子半額', muni: generalCity,
    input: { father: { shotokuwari: 40000 }, mother: { shotokuwari: 30000 }, childOrder: 2 }, expected: { monthly: 15000 } },
  { name: '一般:第3子無償', muni: generalCity,
    input: { father: { shotokuwari: 40000 }, mother: { shotokuwari: 30000 }, childOrder: 3 }, expected: { monthly: 0 } },
  // --- 非課税/生活保護 ---
  { name: '一般:非課税0', muni: generalCity, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '一般:生活保護0', muni: generalCity, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  // --- 最上段（国基準上限）到達 ---
  { name: '一般:最上段104,000', muni: generalCity,
    input: { father: { shotokuwari: 300000 }, mother: { shotokuwari: 200000 } }, expected: { monthly: 104000, level: 8 } },
  // --- 政令市6/8（優先ケース）: 通知書8% 父80000+母40000=120000 → ×6/8=90000 → level4 33000 ---
  { name: '政令市:6/8補正後level4', muni: seireiCity,
    input: { father: { shotokuwari: 80000 }, mother: { shotokuwari: 40000 }, isSeireiNotice: true }, expected: { monthly: 33000, level: 4 } },
  // --- 政令市: 年収連動(6%相当を既に算出済)なら補正しない。90000そのまま → level4 ---
  { name: '政令市:年収連動は補正なし', muni: seireiCity,
    input: { father: { shotokuwari: 60000 }, mother: { shotokuwari: 30000 }, isSeireiNotice: false }, expected: { monthly: 33000, level: 4 } },
  // --- 東京free ---
  { name: '東京free:第1子0', muni: tokyoFree, input: { father: { shotokuwari: 999999 } }, expected: { monthly: 0 } },
  // --- 大阪市型(第2子無償) ---
  { name: '大阪型:第1子は有料', muni: secondFree,
    input: { father: { shotokuwari: 40000 }, mother: { shotokuwari: 30000 } }, expected: { monthly: 30000, level: 4 } },
  { name: '大阪型:第2子無償', muni: secondFree,
    input: { father: { shotokuwari: 40000 }, mother: { shotokuwari: 30000 }, childOrder: 2 }, expected: { monthly: 0 } },

  // --- 実自治体: 大田区(下地表 baseTable・公式実額) ---
  // 指数=区民税所得割の父母合算。1,2歳=standard / 0歳=byAge.age0 / 短時間=×0.983切捨。
  { name: '大田区:C1均等割のみ(index0)1,2歳', muni: otaBase,
    input: { father: { shotokuwari: 0 }, mother: { shotokuwari: 0 } }, expected: { monthly: 2000, level: 3 } },
  { name: '大田区:C2(所得割<3万)1,2歳', muni: otaBase,
    input: { father: { shotokuwari: 20000 }, mother: { shotokuwari: 0 } }, expected: { monthly: 3000, level: 4 } },
  { name: '大田区:C4(5万〜6万未満)1,2歳', muni: otaBase,
    input: { father: { shotokuwari: 55000 }, mother: { shotokuwari: 0 } }, expected: { monthly: 5400, level: 6 } },
  { name: '大田区:C4 0歳別額', muni: otaBase,
    input: { father: { shotokuwari: 55000 }, mother: { shotokuwari: 0 }, age: 'age0' }, expected: { monthly: 5700 } },
  { name: '大田区:C4 短時間(5400×0.983切捨)', muni: otaBase,
    input: { father: { shotokuwari: 55000 }, mother: { shotokuwari: 0 }, timeType: 'short' }, expected: { monthly: 5300 } },
  { name: '大田区:C4 0歳×短時間(5700×0.983切捨=5600)', muni: otaBase,
    input: { father: { shotokuwari: 55000 }, mother: { shotokuwari: 0 }, age: 'age0', timeType: 'short' }, expected: { monthly: 5600 } },
  { name: '大田区:C4 0歳×ひとり親(5700×0.40)', muni: otaBase,
    input: { father: { shotokuwari: 55000 }, mother: { shotokuwari: 0 }, age: 'age0', hitorioya: true }, expected: { monthly: 2280 } },
  { name: '大田区:境界 index30000→C3', muni: otaBase,
    input: { father: { shotokuwari: 30000 }, mother: { shotokuwari: 0 } }, expected: { monthly: 4000, level: 5 } },
  { name: '大田区:境界 index193300→C15', muni: otaBase,
    input: { father: { shotokuwari: 100000 }, mother: { shotokuwari: 93300 } }, expected: { monthly: 33000, level: 17 } },
  { name: '大田区:C27最上段(60万〜)1,2歳', muni: otaBase,
    input: { father: { shotokuwari: 400000 }, mother: { shotokuwari: 200000 } }, expected: { monthly: 69800, level: 29 } },
  { name: '大田区:ひとり親C1(均等割のみ/所得割0)×0.40', muni: otaBase,
    input: { father: { shotokuwari: 0 }, mother: { shotokuwari: 0 }, hitorioya: true }, expected: { monthly: 800, level: 3 } },
  { name: '大田区:ひとり親C2(所得割<77101)×0.40', muni: otaBase,
    input: { mother: { shotokuwari: 20000 }, hitorioya: true }, expected: { monthly: 1200 } },
  { name: '大田区:ひとり親C6内・所得割75000(<77101)×0.40', muni: otaBase,
    input: { father: { shotokuwari: 75000 }, mother: { shotokuwari: 0 }, hitorioya: true }, expected: { monthly: 4520, level: 8 } },
  { name: '大田区:ひとり親C6内・所得割78000(>=77101)は軽減なし', muni: otaBase,
    input: { father: { shotokuwari: 78000 }, mother: { shotokuwari: 0 }, hitorioya: true }, expected: { monthly: 11300, level: 8 } },
  { name: '大田区:第2子無償', muni: otaBase,
    input: { father: { shotokuwari: 300000 }, mother: { shotokuwari: 0 }, childOrder: 2 }, expected: { monthly: 0 } },
  { name: '大田区:非課税0', muni: otaBase, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },

  // --- 実自治体: 大阪市(下地表 baseTable・公式実額・R8.4〜8月分) ---
  // 指数=保護者等の市町村民税所得割合算(税額控除前)。政令市は通知書8%なら isSeireiNotice:true で×6/8。
  { name: '大阪:第3(課税・所得割0)', muni: osakaBase,
    input: { father: { shotokuwari: 0 }, mother: { shotokuwari: 0 } }, expected: { monthly: 8100, level: 3 } },
  { name: '大阪:第3 短時間', muni: osakaBase,
    input: { father: { shotokuwari: 0 }, timeType: 'short' }, expected: { monthly: 8000, level: 3 } },
  { name: '大阪:第3 ひとり親等=2,000', muni: osakaBase,
    input: { father: { shotokuwari: 0 }, hitorioya: true }, expected: { monthly: 2000, level: 3 } },
  { name: '大阪:第4 境界 index45999', muni: osakaBase,
    input: { father: { shotokuwari: 45999 } }, expected: { monthly: 10100, level: 4 } },
  { name: '大阪:第5 境界 index46000', muni: osakaBase,
    input: { father: { shotokuwari: 46000 } }, expected: { monthly: 11800, level: 5 } },
  { name: '大阪:第5 ひとり親等=5,000', muni: osakaBase,
    input: { father: { shotokuwari: 46000 }, hitorioya: true }, expected: { monthly: 5000, level: 5 } },
  { name: '大阪:第8A index57699', muni: osakaBase,
    input: { father: { shotokuwari: 30000 }, mother: { shotokuwari: 27699 } }, expected: { monthly: 18300, level: 8 } },
  { name: '大阪:第8B index57700(同額)', muni: osakaBase,
    input: { father: { shotokuwari: 57700 } }, expected: { monthly: 18300, level: 9 } },
  { name: '大阪:第9 index77100 ひとり親等=9,000', muni: osakaBase,
    input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 9000, level: 10 } },
  { name: '大阪:第10 index77101 ひとり親等は本則21,500', muni: osakaBase,
    input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 21500, level: 11 } },
  { name: '大阪:第11 短時間 index80000', muni: osakaBase,
    input: { father: { shotokuwari: 80000 }, timeType: 'short' }, expected: { monthly: 24700, level: 12 } },
  { name: '大阪:第14 index150000', muni: osakaBase,
    input: { father: { shotokuwari: 100000 }, mother: { shotokuwari: 50000 } }, expected: { monthly: 39400, level: 15 } },
  { name: '大阪:第22 境界 index535999', muni: osakaBase,
    input: { father: { shotokuwari: 535999 } }, expected: { monthly: 65900, level: 23 } },
  { name: '大阪:第23 最上段 index536000', muni: osakaBase,
    input: { father: { shotokuwari: 536000 } }, expected: { monthly: 70600, level: 24 } },
  { name: '大阪:第23 短時間', muni: osakaBase,
    input: { father: { shotokuwari: 600000 }, timeType: 'short' }, expected: { monthly: 70000, level: 24 } },
  { name: '大阪:通知書8% 100,000×6/8=75,000→第9', muni: osakaBase,
    input: { father: { shotokuwari: 100000 }, isSeireiNotice: true }, expected: { monthly: 21500, level: 10 } },
  { name: '大阪:第2子=0(全世帯)', muni: osakaBase,
    input: { father: { shotokuwari: 300000 }, childOrder: 2 }, expected: { monthly: 0 } },
  { name: '大阪:第3子=0', muni: osakaBase,
    input: { father: { shotokuwari: 300000 }, childOrder: 3 }, expected: { monthly: 0 } },
  { name: '大阪:非課税0', muni: osakaBase, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '大阪:生活保護0', muni: osakaBase, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },

  // --- 実自治体: 横浜市(6%基準・第2子実額・ひとり親E階層) ---
  { name: '横浜:C均等割のみ(index0)第1子', muni: yokohama,
    input: { father: { shotokuwari: 0 }, mother: { shotokuwari: 0 } }, expected: { monthly: 6700, level: 3 } },
  { name: '横浜:境界 D1(index10000以下)', muni: yokohama,
    input: { father: { shotokuwari: 10000 }, mother: { shotokuwari: 0 } }, expected: { monthly: 8200, level: 4 } },
  { name: '横浜:境界 D2(index10100)', muni: yokohama,
    input: { father: { shotokuwari: 10100 }, mother: { shotokuwari: 0 } }, expected: { monthly: 10000, level: 5 } },
  { name: '横浜:D5境界(index77100)', muni: yokohama,
    input: { father: { shotokuwari: 77100 }, mother: { shotokuwari: 0 } }, expected: { monthly: 16500, level: 8 } },
  { name: '横浜:D27最上段', muni: yokohama,
    input: { father: { shotokuwari: 500000 }, mother: { shotokuwari: 0 } }, expected: { monthly: 77500, level: 30 } },
  { name: '横浜:D13 第1子(index20万は父母合算)', muni: yokohama,
    input: { father: { shotokuwari: 120000 }, mother: { shotokuwari: 80000 } }, expected: { monthly: 47500, level: 16 } },
  { name: '横浜:D13 第2子(明示実額)', muni: yokohama,
    input: { father: { shotokuwari: 120000 }, mother: { shotokuwari: 80000 }, childOrder: 2 }, expected: { monthly: 21400 } },
  { name: '横浜:第2子短時間(D13)', muni: yokohama,
    input: { father: { shotokuwari: 120000 }, mother: { shotokuwari: 80000 }, childOrder: 2, timeType: 'short' }, expected: { monthly: 21000 } },
  { name: '横浜:第3子=0', muni: yokohama,
    input: { father: { shotokuwari: 500000 }, mother: { shotokuwari: 0 }, childOrder: 3 }, expected: { monthly: 0 } },
  { name: '横浜:ひとり親 C→E0', muni: yokohama,
    input: { father: { shotokuwari: 0 }, mother: { shotokuwari: 0 }, hitorioya: true }, expected: { monthly: 2300, level: 3 } },
  { name: '横浜:ひとり親 D5→E5(境界77100)', muni: yokohama,
    input: { father: { shotokuwari: 77100 }, mother: { shotokuwari: 0 }, hitorioya: true }, expected: { monthly: 3200, level: 8 } },
  { name: '横浜:ひとり親 D6は付け替えなし', muni: yokohama,
    input: { father: { shotokuwari: 90000 }, mother: { shotokuwari: 0 }, hitorioya: true }, expected: { monthly: 20400, level: 9 } },
  { name: '横浜:ひとり親 第2子=0(E child2)', muni: yokohama,
    input: { father: { shotokuwari: 0 }, mother: { shotokuwari: 0 }, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } },
  { name: '横浜:6/8補正 通知書8%所得割100000→75000→D5', muni: yokohama,
    input: { father: { shotokuwari: 100000 }, mother: { shotokuwari: 0 }, isSeireiNotice: true }, expected: { monthly: 16500, level: 8 } },
  { name: '横浜:非課税0', muni: yokohama, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '横浜:生活保護0', muni: yokohama, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  // 施設タイプ: 小規模保育(kogata) — 認可より安い別額列
  { name: '横浜:小規模 C第1子', muni: yokohama,
    input: { father: { shotokuwari: 0 }, mother: { shotokuwari: 0 }, facility: 'kogata' }, expected: { monthly: 4000, level: 3 } },
  { name: '横浜:小規模 C第2子', muni: yokohama,
    input: { father: { shotokuwari: 0 }, mother: { shotokuwari: 0 }, facility: 'kogata', childOrder: 2 }, expected: { monthly: 1600 } },
  { name: '横浜:小規模 D27第1子', muni: yokohama,
    input: { father: { shotokuwari: 500000 }, mother: { shotokuwari: 0 }, facility: 'kogata' }, expected: { monthly: 58100, level: 30 } },
  { name: '横浜:小規模 ひとり親C→E0', muni: yokohama,
    input: { father: { shotokuwari: 0 }, mother: { shotokuwari: 0 }, facility: 'kogata', hitorioya: true }, expected: { monthly: 1600, level: 3 } },
  { name: '横浜:小規模 短時間(C)', muni: yokohama,
    input: { father: { shotokuwari: 0 }, mother: { shotokuwari: 0 }, facility: 'kogata', timeType: 'short' }, expected: { monthly: 3900 } },
  { name: '横浜:facility既定=認可(6700)', muni: yokohama,
    input: { father: { shotokuwari: 0 }, mother: { shotokuwari: 0 } }, expected: { monthly: 6700, level: 3 } },

  // --- 京都市: timeBand 7区分 × facility A/B/C（公式表A/B/Cの実額） ---
  // 公式算定例: 父母各40,000(旧6%)=80,000 → ⑩階層, 10時間, 表A = 24,300
  { name: '京都:公式例 ⑩/10時間/A=24300', muni: kyoto,
    input: { father: { shotokuwari: 40000 }, mother: { shotokuwari: 40000 }, timeType: 'std_10h', facility: 'A' }, expected: { monthly: 24300, level: 10 } },
  // facility 既定=A（defaultFacility）で同額
  { name: '京都:facility既定=A(⑩/10時間)', muni: kyoto,
    input: { father: { shotokuwari: 40000 }, mother: { shotokuwari: 40000 }, timeType: 'std_10h' }, expected: { monthly: 24300, level: 10 } },
  // 時間区分の両端（表A ⑦: 短時間12,800 / 11時間15,600）
  { name: '京都:A ⑦ 短時間=12800', muni: kyoto,
    input: { father: { shotokuwari: 58099 }, timeType: 'short', facility: 'A' }, expected: { monthly: 12800, level: 7 } },
  { name: '京都:A ⑦ 11時間=15600', muni: kyoto,
    input: { father: { shotokuwari: 58099 }, timeType: 'std_11h', facility: 'A' }, expected: { monthly: 15600, level: 7 } },
  // 既定 timeType（省略時=std_11h）で最上段 ㉒ 表A = 94,400
  { name: '京都:A ㉒ 既定std_11h=94400', muni: kyoto,
    input: { father: { shotokuwari: 400000 }, facility: 'A' }, expected: { monthly: 94400, level: 22 } },
  // 施設B/C の別額（表B ⑩ 10時間=21,900 / 表C ⑨ 11時間=22,800）
  { name: '京都:B ⑩ 10時間=21900', muni: kyoto,
    input: { father: { shotokuwari: 80000 }, timeType: 'std_10h', facility: 'B' }, expected: { monthly: 21900, level: 10 } },
  { name: '京都:C ⑨ 11時間=22800', muni: kyoto,
    input: { father: { shotokuwari: 77100 }, timeType: 'std_11h', facility: 'C' }, expected: { monthly: 22800, level: 9 } },
  // 階層境界 ⑨(≤77,100)／⑩(77,101〜) 表A 11時間
  { name: '京都:境界 index=77100→⑨/A/11時間=24700', muni: kyoto,
    input: { father: { shotokuwari: 77100 }, timeType: 'std_11h', facility: 'A' }, expected: { monthly: 24700, level: 9 } },
  { name: '京都:境界 index=77101→⑩/A/11時間=25800', muni: kyoto,
    input: { father: { shotokuwari: 77101 }, timeType: 'std_11h', facility: 'A' }, expected: { monthly: 25800, level: 10 } },
  // ③=均等割のみ(所得割0) 表A 短時間=3,800 ／ ②非課税=0
  { name: '京都:③ index=0/A/短時間=3800', muni: kyoto,
    input: { father: { shotokuwari: 0 }, timeType: 'short', facility: 'A' }, expected: { monthly: 3800, level: 3 } },
  { name: '京都:非課税=0', muni: kyoto, input: { hikazei: true, facility: 'A' }, expected: { monthly: 0, level: 2 } },
  // 第2子以降=全階層無償
  { name: '京都:⑩ 第2子=0', muni: kyoto,
    input: { father: { shotokuwari: 40000 }, mother: { shotokuwari: 40000 }, timeType: 'std_10h', facility: 'A', childOrder: 2 }, expected: { monthly: 0 } },
  // ひとり親(≤第9階層): 1人目=はぐくみ応援額（表A ⑨ 11時間=8,900 / 表B ⑨ 短時間=7,000）、2人目以降=0
  { name: '京都:ひとり親 ⑨/A/11時間=8900', muni: kyoto,
    input: { father: { shotokuwari: 77100 }, hitorioya: true, timeType: 'std_11h', facility: 'A' }, expected: { monthly: 8900, level: 9 } },
  { name: '京都:ひとり親 ⑨/B/短時間=7000', muni: kyoto,
    input: { father: { shotokuwari: 77100 }, hitorioya: true, timeType: 'short', facility: 'B' }, expected: { monthly: 7000, level: 9 } },
  { name: '京都:ひとり親 ⑩は対象外→基準額24300', muni: kyoto,
    input: { father: { shotokuwari: 40000 }, mother: { shotokuwari: 40000 }, hitorioya: true, timeType: 'std_10h', facility: 'A' }, expected: { monthly: 24300, level: 10 } },
  // 指定都市6/8補正: 通知書8% 父80,000+母40,000=120,000 → ×6/8=90,000 → ⑪(≤96,999) 表A 11時間=27,000
  { name: '京都:6/8補正後 ⑪/A/11時間=27000', muni: kyoto,
    input: { father: { shotokuwari: 80000 }, mother: { shotokuwari: 40000 }, isSeireiNotice: true, timeType: 'std_11h', facility: 'A' }, expected: { monthly: 27000, level: 11 } },

  // --- 名古屋市: 施設区分なし単一表・所得割(税源移譲前基準)を直接照合 ---
  // 基準額(標準/短時間)
  { name: '名古屋:C1均等割(index=0)標準=5700', muni: nagoya,
    input: { father: { shotokuwari: 0 } }, expected: { monthly: 5700, level: 3 } },
  { name: '名古屋:非課税=0', muni: nagoya, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '名古屋:生活保護=0', muni: nagoya, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '名古屋:父母合算50,000→C5標準=17500', muni: nagoya,
    input: { father: { shotokuwari: 30000 }, mother: { shotokuwari: 20000 } }, expected: { monthly: 17500, level: 7 } },
  { name: '名古屋:C10 短時間=42000', muni: nagoya,
    input: { father: { shotokuwari: 150000 }, timeType: 'short' }, expected: { monthly: 42000, level: 13 } },
  { name: '名古屋:C16(最高額)標準=64000', muni: nagoya,
    input: { father: { shotokuwari: 600000 } }, expected: { monthly: 64000, level: 19 } },
  // 階層境界
  { name: '名古屋:境界 index=9999→C2 短時間=6300', muni: nagoya,
    input: { father: { shotokuwari: 9999 }, timeType: 'short' }, expected: { monthly: 6300, level: 4 } },
  { name: '名古屋:境界 index=10000→C3 短時間=11100', muni: nagoya,
    input: { father: { shotokuwari: 10000 }, timeType: 'short' }, expected: { monthly: 11100, level: 5 } },
  { name: '名古屋:境界 index=518000→C16 標準=64000', muni: nagoya,
    input: { father: { shotokuwari: 518000 } }, expected: { monthly: 64000, level: 19 } },
  // 多子(2人目1/2・3人目0)
  { name: '名古屋:C3 第2子=1/2=5600', muni: nagoya,
    input: { father: { shotokuwari: 20000 }, childOrder: 2 }, expected: { monthly: 5600 } },
  { name: '名古屋:C3 第3子=0', muni: nagoya,
    input: { father: { shotokuwari: 20000 }, childOrder: 3 }, expected: { monthly: 0 } },
  // ひとり親(C1-C3半額・C4-C7a=3,800・2人目0/C7b以上対象外)
  { name: '名古屋:ひとり親 C1 1人目=半額2850', muni: nagoya,
    input: { father: { shotokuwari: 0 }, hitorioya: true }, expected: { monthly: 2850, level: 3 } },
  { name: '名古屋:ひとり親 C4 1人目=3800', muni: nagoya,
    input: { father: { shotokuwari: 41000 }, hitorioya: true }, expected: { monthly: 3800, level: 6 } },
  { name: '名古屋:ひとり親 C7a(index=77100)1人目=3800', muni: nagoya,
    input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 3800, level: 9 } },
  { name: '名古屋:ひとり親 C7a 2人目=0', muni: nagoya,
    input: { father: { shotokuwari: 77100 }, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } },
  { name: '名古屋:ひとり親 C7b(index=77101)対象外=25800', muni: nagoya,
    input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 25800, level: 10 } },

  // --- 神戸市: 第2子=明示実額・ひとり親(要保護者等)C/D1-D2a/D2b ---
  { name: '神戸:生活保護=0', muni: kobe, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '神戸:非課税=0', muni: kobe, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '神戸:C 第1子 標準=12300', muni: kobe,
    input: { father: { shotokuwari: 30000 } }, expected: { monthly: 12300, level: 3 } },
  { name: '神戸:C 第2子(明示)=6200', muni: kobe,
    input: { father: { shotokuwari: 30000 }, childOrder: 2 }, expected: { monthly: 6200 } },
  { name: '神戸:D6 第1子 標準=66000', muni: kobe,
    input: { father: { shotokuwari: 400000 } }, expected: { monthly: 66000, level: 10 } },
  { name: '神戸:D3 短時間=35000', muni: kobe,
    input: { father: { shotokuwari: 100000 }, timeType: 'short' }, expected: { monthly: 35000, level: 7 } },
  { name: '神戸:境界 index=48600→D1=20300', muni: kobe,
    input: { father: { shotokuwari: 48600 } }, expected: { monthly: 20300, level: 4 } },
  { name: '神戸:ひとり親 C 第1子=6100', muni: kobe,
    input: { father: { shotokuwari: 30000 }, hitorioya: true }, expected: { monthly: 6100, level: 3 } },
  { name: '神戸:ひとり親 C 第2子=0', muni: kobe,
    input: { father: { shotokuwari: 30000 }, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } },
  { name: '神戸:ひとり親 D2a(≤77,100)第1子=9000', muni: kobe,
    input: { father: { shotokuwari: 70000 }, hitorioya: true }, expected: { monthly: 9000, level: 5 } },
  { name: '神戸:ひとり親 D2b(>77,100)第1子=基準額24000', muni: kobe,
    input: { father: { shotokuwari: 80000 }, hitorioya: true }, expected: { monthly: 24000, level: 6 } },
  { name: '神戸:ひとり親 D2b 第2子=0', muni: kobe,
    input: { father: { shotokuwari: 80000 }, hitorioya: true, childOrder: 2 }, expected: { monthly: 0 } },
  { name: '神戸:6/8補正 8%64,800→48,600→D1=20300', muni: kobe,
    input: { father: { shotokuwari: 64800 }, isSeireiNotice: true }, expected: { monthly: 20300, level: 4 } },

  // --- 浜松市: 母子/その他の境界食い違い(階層8=77,101/84,900)を段分割で吸収 ---
  { name: '浜松:生保=0', muni: hamamatsu, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '浜松:階層3(index=0)標準=8100', muni: hamamatsu,
    input: { father: { shotokuwari: 0 } }, expected: { monthly: 8100, level: 3 } },
  { name: '浜松:階層17 標準=73600', muni: hamamatsu,
    input: { father: { shotokuwari: 400000 } }, expected: { monthly: 73600, level: 18 } },
  { name: '浜松:階層5 第2子(明示)=5900', muni: hamamatsu,
    input: { father: { shotokuwari: 30000 }, childOrder: 2 }, expected: { monthly: 5900 } },
  { name: '浜松:階層5 第3子=0', muni: hamamatsu,
    input: { father: { shotokuwari: 30000 }, childOrder: 3 }, expected: { monthly: 0 } },
  { name: '浜松:母子 階層3 第1子=3000', muni: hamamatsu,
    input: { father: { shotokuwari: 0 }, hitorioya: true }, expected: { monthly: 3000, level: 3 } },
  { name: '浜松:母子 階層8a(index=77100)第1子=5400', muni: hamamatsu,
    input: { father: { shotokuwari: 77100 }, hitorioya: true }, expected: { monthly: 5400, level: 8 } },
  { name: '浜松:境界食い違い ひとり親 階層8b(index=77101)=母子軽減なし20100', muni: hamamatsu,
    input: { father: { shotokuwari: 77101 }, hitorioya: true }, expected: { monthly: 20100, level: 9 } },

  // --- 札幌市: 第2子以降全世帯0(R6.4〜)・ひとり親一律4,400(<77,101)。出典R5表・現行性[要確認] ---
  { name: '札幌:生保=0', muni: sapporo, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '札幌:非課税=0', muni: sapporo, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '札幌:均等割のみ(index0)→C1標準=11000', muni: sapporo,
    input: { father: { shotokuwari: 0 } }, expected: { monthly: 11000, level: 3 } },
  { name: '札幌:D9標準=75900', muni: sapporo,
    input: { father: { shotokuwari: 400000 } }, expected: { monthly: 75900, level: 13 } },
  { name: '札幌:境界 index48600→D1標準=15680', muni: sapporo,
    input: { father: { shotokuwari: 48600 } }, expected: { monthly: 15680, level: 4 } },
  { name: '札幌:D2分割 index77101→D2b level6', muni: sapporo,
    input: { father: { shotokuwari: 77101 } }, expected: { monthly: 22550, level: 6 } },
  { name: '札幌:第2子=全世帯0', muni: sapporo,
    input: { father: { shotokuwari: 30000 }, childOrder: 2 }, expected: { monthly: 0 } },
  { name: '札幌:ひとり親 C0(index30000)=4400', muni: sapporo,
    input: { father: { shotokuwari: 30000 }, hitorioya: true }, expected: { monthly: 4400, level: 3 } },
  { name: '札幌:ひとり親 D02a(index70000,≤77,100)=4400', muni: sapporo,
    input: { father: { shotokuwari: 70000 }, hitorioya: true }, expected: { monthly: 4400, level: 5 } },
  { name: '札幌:ひとり親 D2b(index80000,>77,101)=基準額22550', muni: sapporo,
    input: { father: { shotokuwari: 80000 }, hitorioya: true }, expected: { monthly: 22550, level: 6 } },
  { name: '札幌:6/8補正 8%64,800→48,600→D1標準15680', muni: sapporo,
    input: { father: { shotokuwari: 64800 }, isSeireiNotice: true }, expected: { monthly: 15680, level: 4 } },

  // --- 新潟市: 6%算定基準で階層判定・表①第2子実額(×1/4)・表③ひとり親等(D3Aまで)。R8実額[確認済] ---
  { name: '新潟:生保=0', muni: niigata, input: { seikatsuhogo: true }, expected: { monthly: 0, level: 1 } },
  { name: '新潟:非課税=0', muni: niigata, input: { hikazei: true }, expected: { monthly: 0, level: 2 } },
  { name: '新潟:C所得割非課税(index0)標準=11000', muni: niigata,
    input: { father: { shotokuwari: 0 } }, expected: { monthly: 11000, level: 3 } },
  { name: '新潟:D1標準=13300', muni: niigata,
    input: { father: { shotokuwari: 30000 } }, expected: { monthly: 13300, level: 4 } },
  { name: '新潟:境界 index48600→D2A標準=16300', muni: niigata,
    input: { father: { shotokuwari: 48600 } }, expected: { monthly: 16300, level: 5 } },
  { name: '新潟:D3A/D3B境界 index77101→D3B level8', muni: niigata,
    input: { father: { shotokuwari: 77101 } }, expected: { monthly: 20500, level: 8 } },
  { name: '新潟:D11標準=57200', muni: niigata,
    input: { father: { shotokuwari: 400000 } }, expected: { monthly: 57200, level: 16 } },
  { name: '新潟:第2子D2A(実額×1/4)標準=4070', muni: niigata,
    input: { father: { shotokuwari: 50000 }, childOrder: 2 }, expected: { monthly: 4070, level: 5 } },
  { name: '新潟:第2子D1=0(表①C/D1は第2子0)', muni: niigata,
    input: { father: { shotokuwari: 30000 }, childOrder: 2 }, expected: { monthly: 0 } },
  { name: '新潟:第3子以降=0', muni: niigata,
    input: { father: { shotokuwari: 400000 }, childOrder: 3 }, expected: { monthly: 0 } },
  { name: '新潟:表③ひとり親D2A(index50000)=8150', muni: niigata,
    input: { father: { shotokuwari: 50000 }, hitorioya: true }, expected: { monthly: 8150, level: 5 } },
  { name: '新潟:表③ D3A(index77000)標準=9000', muni: niigata,
    input: { father: { shotokuwari: 77000 }, hitorioya: true }, expected: { monthly: 9000, level: 7 } },
  { name: '新潟:表③外 D3B(index78000)ひとり親→表①20500', muni: niigata,
    input: { father: { shotokuwari: 78000 }, hitorioya: true }, expected: { monthly: 20500, level: 8 } },
  { name: '新潟:6/8補正 8%64,800→48,600→D2A標準16300', muni: niigata,
    input: { father: { shotokuwari: 64800 }, isSeireiNotice: true }, expected: { monthly: 16300, level: 5 } },
  // 表②(child2alt): 非在園の年上きょうだい=第2子×1/2。C/D1/D2Aのみ。第2子・非ひとり親でのみ
  { name: '新潟:表② C(index0)第2子=5500', muni: niigata,
    input: { father: { shotokuwari: 0 }, childOrder: 2, olderSiblingNotEnrolled: true }, expected: { monthly: 5500, level: 3 } },
  { name: '新潟:表② C 短時間=5400', muni: niigata,
    input: { father: { shotokuwari: 0 }, childOrder: 2, olderSiblingNotEnrolled: true, timeType: 'short' }, expected: { monthly: 5400 } },
  { name: '新潟:表② D2A(index50000)第2子=8150', muni: niigata,
    input: { father: { shotokuwari: 50000 }, childOrder: 2, olderSiblingNotEnrolled: true }, expected: { monthly: 8150, level: 5 } },
  // 表②の対象外(6%57,700以上)では非在園きょうだいを第1子・第2子の数に入れない(新潟市保育料等のお知らせ R8 p.1-2)。
  // UI はフラグONで childOrder を+1 して渡すので、childOrder=2＋フラグ＝在園は本人だけ → 第1子の額。
  { name: '新潟:表②なし D2B(index58000)フラグ＋childOrder2→第1子16300', muni: niigata,
    input: { father: { shotokuwari: 58000 }, childOrder: 2, olderSiblingNotEnrolled: true }, expected: { monthly: 16300, level: 6 } },
  { name: '新潟:表②なし D5(index100000)フラグ＋childOrder2→第1子29500', muni: niigata,
    input: { father: { shotokuwari: 100000 }, childOrder: 2, olderSiblingNotEnrolled: true }, expected: { monthly: 29500 } },
  { name: '新潟:表②なし D11(index400000)フラグ＋childOrder2→第1子57200', muni: niigata,
    input: { father: { shotokuwari: 400000 }, childOrder: 2, olderSiblingNotEnrolled: true }, expected: { monthly: 57200 } },
  { name: '新潟:表②なし D5 在園兄姉1＋フラグ(childOrder3)→第3子以降0', muni: niigata,
    input: { father: { shotokuwari: 100000 }, childOrder: 3, olderSiblingNotEnrolled: true }, expected: { monthly: 0 } },
  { name: '新潟:表②なし D5 フラグ無し在園の第2子=7370', muni: niigata,
    input: { father: { shotokuwari: 100000 }, childOrder: 2 }, expected: { monthly: 7370 } },
  { name: '新潟:フラグ無し C第2子=0(表①)', muni: niigata,
    input: { father: { shotokuwari: 0 }, childOrder: 2 }, expected: { monthly: 0 } },
  { name: '新潟:第1子は表②非適用 C=11000', muni: niigata,
    input: { father: { shotokuwari: 0 }, olderSiblingNotEnrolled: true }, expected: { monthly: 11000, level: 3 } },
  { name: '新潟:表③優先 ひとり親×フラグ C第2子=0', muni: niigata,
    input: { father: { shotokuwari: 0 }, childOrder: 2, hitorioya: true, olderSiblingNotEnrolled: true }, expected: { monthly: 0 } },
  // 表② 境界値(off-by-one 防護): D2A上端57,699=表②8,150 / D2B先頭57,700=表①4,070
  { name: '新潟:表② 境界 index57699(D2A)第2子=8150', muni: niigata,
    input: { father: { shotokuwari: 57699 }, childOrder: 2, olderSiblingNotEnrolled: true }, expected: { monthly: 8150, level: 5 } },
  { name: '新潟:表②なし 境界 index57700(D2B)フラグ＋childOrder2→第1子16300', muni: niigata,
    input: { father: { shotokuwari: 57700 }, childOrder: 2, olderSiblingNotEnrolled: true }, expected: { monthly: 16300, level: 6 } },
  { name: '新潟:表② D1 第2子=6650', muni: niigata,
    input: { father: { shotokuwari: 30000 }, childOrder: 2, olderSiblingNotEnrolled: true }, expected: { monthly: 6650, level: 4 } },
  { name: '新潟:表② 第3子+フラグ=0(第3子以降優先)', muni: niigata,
    input: { father: { shotokuwari: 0 }, childOrder: 3, olderSiblingNotEnrolled: true }, expected: { monthly: 0 } },
  { name: '新潟:表② 非課税+フラグ=0', muni: niigata,
    input: { hikazei: true, childOrder: 2, olderSiblingNotEnrolled: true }, expected: { monthly: 0, level: 2 } },
  ...chigasakiCases,
  ...kawaguchiCases,
  ...funabashiCases,
  ...himejiCases,
  ...gifuCases,
  ...matsuyamaCases,
  ...kagoshimaCases,
  ...toyookashiCases,
  ...kanazawaCases,
  ...sagamiharaCases,
  ...sakaiCases,
  ...hiroshimaCases,
  ...okayamaCases,
  ...chibaCases,
  ...kawasakiCases,
  ...sendaiCases,
  ...shizuokaCases,
  ...kitakyushuCases,
  ...saitamaCases,
  ...higashiosakaCases,
];

function main() {
  let pass = 0, fail = 0;
  for (const c of CASES) {
    let got;
    try { got = calcHoiku(c.input, c.muni); }
    catch (e) { console.log(`✗ ${c.name}: 例外 ${e.message}`); fail++; continue; }
    const okMonthly = got.monthly === c.expected.monthly;
    const okLevel = c.expected.level == null || got.level === c.expected.level;
    if (okMonthly && okLevel) { console.log(`  ✓ ${c.name}  月額${got.monthly}${c.expected.level != null ? ` / level${got.level}` : ''}`); pass++; }
    else {
      console.log(`✗ ${c.name}: got={monthly:${got.monthly}, level:${got.level}} want={monthly:${c.expected.monthly}${c.expected.level != null ? `, level:${c.expected.level}` : ''}}`);
      fail++;
    }
  }
  console.log(`\n結果: ${pass} passed, ${fail} failed（CASES=${CASES.length}）`);
  console.log('※フィクスチャ由来。実自治体の公式表を収集したら CASES に実額を転記して増やすこと。');
  process.exit(fail ? 1 : 0);
}

main();
