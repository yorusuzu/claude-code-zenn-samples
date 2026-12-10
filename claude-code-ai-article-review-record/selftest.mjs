// fixtures の期待値と count.mjs の出力を照合する。1 つでも違えば終了コード 1。
import { deepStrictEqual } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KINDS, analyze, g1, g2, g3, kappa, parse, run, thresholds } from './count.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fx = (f) => join(here, 'fixtures', f);
const exec = (...args) => spawnSync(process.execPath, [join(here, 'count.mjs'), ...args], { encoding: 'utf8' });
let pass = 0;
let fail = 0;
function eq(name, got, want) {
  try {
    deepStrictEqual(got, want);
    pass++;
    console.log(`ok   ${name}`);
  } catch {
    fail++;
    console.log(`FAIL ${name}\n     実際: ${JSON.stringify(got)}\n     期待: ${JSON.stringify(want)}`);
  }
}

// 1. 架空 12 行: コマンドとして実行した結果と、手で数えた期待値
const want = JSON.parse(readFileSync(fx('expected.json'), 'utf8'));
const opts = ['--exclude-slugs', 'article-d', '--read-slugs', 'article-a'];
const r = exec(fx('sample.csv'), ...opts, '--json');
eq('sample.csv の終了コード', r.status, 0);
const got = JSON.parse(r.stdout);
const k = (x) => x && [x.num, x.den];
const kinds = (o, pick) => Object.fromEntries(KINDS.filter((n) => o[n].count).map((n) => [n, pick(o[n])]));
for (const set of ['all', 'excluded']) {
  const [g, w] = [got[set], want[set]];
  for (const f of ['count', 'articles', 'agree', 'minAgree', 'maxOther', 'otherA', 'otherB', 'pairs', 'secondary']) eq(`${set}.${f}`, g[f], w[f]);
  eq(`${set}.kappa`, k(g.kappa), w.kappa);
  eq(`${set}.A`, kinds(g.kindsA, (x) => [x.count, x.articles]), w.A);
  eq(`${set}.B`, kinds(g.kindsB, (x) => [x.count, x.articles]), w.B);
  eq(`${set}.agreed`, kinds(g.kindsAgreed, (x) => [x.count, x.articles, x.usable]), w.agreed);
  for (const part of ['read', 'unread']) eq(`${set}.${part}`, { ...g[part], kappa: k(g[part].kappa) }, w[part]);
}
eq('gates', got.gates, want.gates);

// 2. 文字の表示
const t = exec(fx('sample.csv'), ...opts).stdout;
for (const line of ['一致: 8/12 件（66.7%）、割れた: 4 件', 'Cohen の κ: 0.6000（45/75）', '  K3-K4: 2 件  X06 X11', 'G1: 通らなかった', 'G2: 通らなかった', 'G3: 通らなかった']) {
  eq(`表示: ${line.trim()}`, t.split('\n').includes(line), true);
}
eq('表示に絶対パスが無い', /[A-Za-z]:[\\/]|\/(home|Users)\//.test(t), false);

// 3. 基準の整数（割合から出した値が、決めてあった整数と同じか）
eq('基準 69 件', thresholds(69), { minAgree: 56, maxOther: 6 });
eq('基準 59 件', thresholds(59), { minAgree: 48, maxOther: 5 });

// 4. 関門の境目（その場で作る架空の行: A の種類、B の種類、件数、slug）
const mk = (list) => list.flatMap(([a, b, n, slugs = ['s1', 's2']]) => Array.from({ length: n }, (_, i) => ({
  slug: slugs[i % slugs.length], quotable: '引用可', kind_a: a, secondary_a: '', kind_b: b, secondary_b: '',
}))).map((x, i) => ({ finding_id: `Z${i}`, ...x }));
const s = (list) => analyze(mk(list));
eq('G1 69 件中 56 は通る', g1(s([['K1', 'K1', 28], ['K2', 'K2', 14], ['K3', 'K3', 14], ['K4', 'K5', 13]])), true);
eq('G1 69 件中 55 は通らない', g1(s([['K1', 'K1', 28], ['K2', 'K2', 14], ['K3', 'K3', 13], ['K4', 'K5', 14]])), false);
eq('G1 59 件中 48 は通る', g1(s([['K1', 'K1', 24], ['K2', 'K2', 12], ['K3', 'K3', 12], ['K4', 'K5', 11]])), true);
eq('G1 59 件中 47 は通らない', g1(s([['K1', 'K1', 24], ['K2', 'K2', 12], ['K3', 'K3', 11], ['K4', 'K5', 12]])), false);
eq('G1 κ ちょうど 0.70 は通る', g1(s([['K1', 'K1', 17], ['K2', 'K2', 17], ['K1', 'K2', 3], ['K2', 'K1', 3]])), true);
eq('G1 一致率 82.5% でも κ が 0.70 未満なら通らない', g1(s([['K1', 'K1', 17], ['K2', 'K2', 16], ['K1', 'K2', 3], ['K2', 'K1', 4]])), false);
eq('G2 69 件中 6 は通る', g2(s([['K1', 'K1', 63], ['K9', 'K9', 3], ['K0', 'K0', 3]])), true);
eq('G2 69 件中 A だけ 7 は通らない', g2(s([['K1', 'K1', 62], ['K9', 'K9', 6], ['K9', 'K1', 1]])), false);
eq('G2 69 件中 B だけ 7 は通らない', g2(s([['K1', 'K1', 62], ['K0', 'K0', 6], ['K1', 'K0', 1]])), false);
eq('G3 4 種類で通る', g3(s([['K1', 'K1', 3], ['K2', 'K2', 3], ['K3', 'K3', 3], ['K4', 'K4', 3]])).pass, true);
eq('G3 1 本だけの種類は数えない', g3(s([['K1', 'K1', 3], ['K2', 'K2', 3], ['K3', 'K3', 3], ['K4', 'K4', 3, ['s1']]])).pass, false);
eq('G3 2 件の種類は数えない', g3(s([['K1', 'K1', 3], ['K2', 'K2', 3], ['K3', 'K3', 3], ['K4', 'K4', 2]])).pass, false);
eq('G3 K9・K0 は数えない', g3(s([['K1', 'K1', 3], ['K2', 'K2', 3], ['K9', 'K9', 3], ['K0', 'K0', 3]])).pass, false);
eq('κ 全員が同じ種類なら計算できない', kappa(mk([['K1', 'K1', 5]])), null);
eq('κ 0 件なら計算できない', kappa([]), null);
const part = [['K1', 'K1', 4], ['K2', 'K3', 1], ['K2', 'K2', 5, ['ex']]];
eq('G1 は全体と除外後の両方で決まる', [g1(s(part)), run(mk(part), { exclude: ['ex'] }).gates.G1], [true, false]);

// 5. 不正な入力
function bad(name, args, words) {
  const e = exec(...args);
  eq(`${name}: 終了コード 1、標準出力なし`, [e.status, e.stdout], [1, '']);
  for (const w of words) eq(`${name}: 「${w}」を出す`, e.stderr.includes(w), true);
  eq(`${name}: 絶対パスが無い`, e.stderr.includes(here), false);
}
bad('列の欠け', [fx('bad-missing-column.csv')], ['列が欠けている: agree']);
bad('不正な行', [fx('bad-rows.csv')], ['3 行目: ID が重複: X01', '4 行目: 未知の種類（kind_a）', '5 行目: agree が']);
bad('無い slug', [fx('sample.csv'), '--exclude-slugs', 'no-such'], ['CSV に無い slug: no-such']);
bad('無いファイル', [fx('no-such.csv')], ['読めない: no-such.csv']);
const crlf = readFileSync(fx('sample.csv'), 'utf8').replace(/\r?\n/g, '\r\n');
eq('CRLF と BOM でも同じ件数', parse(`\uFEFF${crlf}`).length, 12);

console.log(`\n${pass} ok, ${fail} FAIL`);
process.exitCode = fail ? 1 : 0;
