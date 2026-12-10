// 2 人（A・B）の分類 CSV を数える。Node の標準モジュールだけ。読み取りだけで、書き込み・通信はしない。
//   node count.mjs [CSV] [--exclude-slugs a,b] [--read-slugs a,b] [--json]
// 終了コード: 0 = 数えられた（関門に通らなくても 0）、1 = CSV か引数が不正
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const KINDS = ['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K8', 'K9', 'K0']; // 表示の順
const OTHER = new Set(['K9', 'K0']);
const COLUMNS = ['finding_id', 'slug', 'initial_judgment', 'quotable', 'kind_a', 'secondary_a', 'kind_b', 'secondary_b', 'agree'];
const QUOTABLE = new Set(['引用可', '言い換えのみ', '引用不可']);
const USABLE = new Set(['引用可', '言い換えのみ']);
const kindNo = (k) => Number(k.slice(1)); // 対の並べ方だけに使う（K0 が最小）

// ---- 読み込みと検査 ----
export class InputError extends Error {
  constructor(list) { super(list.join('\n')); this.list = list; }
}

export function parse(text) {
  const errors = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  while (lines.length && lines.at(-1) === '') lines.pop();
  if (!lines.length) throw new InputError(['CSV が空']);
  const header = lines[0].split(',');
  const missing = COLUMNS.filter((c) => !header.includes(c));
  if (missing.length) errors.push(`列が欠けている: ${missing.join(', ')}`);
  if (new Set(header).size !== header.length) errors.push('同じ名前の列がある');
  if (lines.length === 1) errors.push('データの行が無い');
  if (errors.length) throw new InputError(errors);

  const rows = [];
  const seen = new Set();
  lines.slice(1).forEach((line, i) => {
    const at = `${i + 2} 行目`;
    if (line.includes('"')) { errors.push(`${at}: 引用符は使えない`); return; }
    const cells = line.split(',');
    if (cells.length !== header.length) { errors.push(`${at}: 列の数が ${cells.length}（見出しは ${header.length}）`); return; }
    const r = Object.fromEntries(header.map((c, j) => [c, cells[j]]));
    if (!r.finding_id) errors.push(`${at}: finding_id が空`);
    if (!r.slug) errors.push(`${at}: slug が空`);
    if (!r.initial_judgment) errors.push(`${at}: initial_judgment が空`);
    if (seen.has(r.finding_id)) errors.push(`${at}: ID が重複: ${r.finding_id}`);
    seen.add(r.finding_id);
    if (!QUOTABLE.has(r.quotable)) errors.push(`${at}: 未知の quotable`);
    for (const c of ['kind_a', 'kind_b']) if (!KINDS.includes(r[c])) errors.push(`${at}: 未知の種類（${c}）`);
    for (const c of ['secondary_a', 'secondary_b']) if (r[c] && !KINDS.includes(r[c])) errors.push(`${at}: 未知の種類（${c}）`);
    if (r.agree !== (r.kind_a === r.kind_b ? 'yes' : 'no')) errors.push(`${at}: agree が kind_a と kind_b の一致と食い違う`);
    rows.push(r);
  });
  if (errors.length) throw new InputError(errors);
  return rows;
}

// ---- 集計 ----
export const thresholds = (n) => ({ minAgree: Math.ceil((n * 8) / 10), maxOther: Math.floor(n / 10) });

const articles = (rows) => new Set(rows.map((r) => r.slug)).size;
const byKind = (rows, col) => Object.fromEntries(KINDS.map((k) => {
  const hit = rows.filter((r) => r[col] === k);
  return [k, { count: hit.length, articles: articles(hit) }];
}));

// 割り算を最後の 1 回だけにする。κ = (n×一致 − S) ÷ (n×n − S)、S = Σ(A の件数 × B の件数)
export function kappa(rows) {
  const n = rows.length;
  let s = 0;
  for (const k of KINDS) s += rows.filter((r) => r.kind_a === k).length * rows.filter((r) => r.kind_b === k).length;
  const num = n * rows.filter((r) => r.kind_a === r.kind_b).length - s;
  const den = n * n - s;
  return den === 0 ? null : { num, den };
}
const rate = (rows) => ({ count: rows.length, articles: articles(rows), agree: rows.filter((r) => r.kind_a === r.kind_b).length, kappa: kappa(rows) });

export function analyze(rows, readSlugs = null) {
  const agreed = rows.filter((r) => r.kind_a === r.kind_b);
  const other = (col) => rows.filter((r) => OTHER.has(r[col])).length;
  const pairs = {};
  for (const r of rows) {
    if (r.kind_a === r.kind_b) continue;
    const key = [r.kind_a, r.kind_b].sort((x, y) => kindNo(x) - kindNo(y)).join('-');
    (pairs[key] ??= []).push(r.finding_id);
  }
  return {
    ...rate(rows),
    ...thresholds(rows.length),
    kindsA: byKind(rows, 'kind_a'),
    kindsB: byKind(rows, 'kind_b'),
    kindsAgreed: Object.fromEntries(KINDS.map((k) => {
      const hit = agreed.filter((r) => r.kind_a === k);
      return [k, { count: hit.length, articles: articles(hit), usable: hit.filter((r) => USABLE.has(r.quotable)).length, ids: hit.map((r) => r.finding_id) }];
    })),
    otherA: other('kind_a'),
    otherB: other('kind_b'),
    pairs: Object.fromEntries(Object.entries(pairs).sort(([a], [b]) => (a < b ? -1 : 1))),
    secondary: {
      a: rows.filter((r) => r.secondary_a).length,
      b: rows.filter((r) => r.secondary_b).length,
      both: rows.filter((r) => r.secondary_a && r.secondary_b).length,
      either: rows.filter((r) => r.secondary_a || r.secondary_b).length,
    },
    ...(readSlugs && {
      read: rate(rows.filter((r) => readSlugs.includes(r.slug))),
      unread: rate(rows.filter((r) => !readSlugs.includes(r.slug))),
    }),
  };
}

// ---- 関門（基準は数える前に決めたもの。整数だけで比べる） ----
export const g1 = (s) => s.agree >= s.minAgree && s.kappa !== null && 10 * s.kappa.num >= 7 * s.kappa.den;
export const g2 = (s) => s.otherA <= s.maxOther && s.otherB <= s.maxOther;
export function g3(s) {
  // K9・K0 はチェック表の行にならないので数えない
  const rows = KINDS.filter((k) => !OTHER.has(k) && s.kindsAgreed[k].count >= 3 && s.kindsAgreed[k].articles >= 2);
  return { kinds: rows, withEvidence: rows.filter((k) => s.kindsAgreed[k].usable >= 2), pass: rows.length >= 4 };
}

export function run(rows, { exclude = [], read = null } = {}) {
  const unknown = [...exclude, ...(read ?? [])].filter((s) => !rows.some((r) => r.slug === s));
  if (unknown.length) throw new InputError([`CSV に無い slug: ${[...new Set(unknown)].join(', ')}`]);
  const kept = rows.filter((r) => !exclude.includes(r.slug));
  if (!kept.length) throw new InputError(['除外すると 0 件になる']);
  const all = analyze(rows, read);
  const ex = exclude.length ? analyze(kept, read) : null;
  const sets = ex ? [all, ex] : [all];
  return {
    all, excluded: ex,
    gates: { G1: sets.every(g1), G2: sets.every(g2), G3: g3(ex ?? all) },
  };
}

// ---- 表示 ----
const pct = (a, n) => (n ? `${((a / n) * 100).toFixed(1)}%` : '計算できない');
const kap = (k) => (k ? `${(k.num / k.den).toFixed(4)}（${k.num}/${k.den}）` : '計算できない');
const ok = (b) => (b ? '通った' : '通らなかった');

function showSet(title, s) {
  const out = [`== ${title}: ${s.count} 件・${s.articles} 本 ==`, '種類  A 件/本  B 件/本  一致のみ 件/本（うち引用可・言い換えのみ）  一致した件の ID'];
  for (const k of KINDS) {
    const [a, b, c] = [s.kindsA[k], s.kindsB[k], s.kindsAgreed[k]];
    out.push(`${k}    ${a.count}/${a.articles}    ${b.count}/${b.articles}    ${c.count}/${c.articles}（${c.usable}）${c.ids.length ? `  ${c.ids.join(' ')}` : ''}`);
  }
  out.push(`一致: ${s.agree}/${s.count} 件（${pct(s.agree, s.count)}）、割れた: ${s.count - s.agree} 件`);
  out.push(`Cohen の κ: ${kap(s.kappa)}`);
  out.push(`K9+K0: A ${s.otherA} 件、B ${s.otherB} 件`);
  out.push('割れた件の組合せ（K の番号の小さい順の対。A・B の向きは区別しない）:');
  const p = Object.entries(s.pairs);
  if (!p.length) out.push('  なし');
  for (const [key, ids] of p) out.push(`  ${key}: ${ids.length} 件  ${ids.join(' ')}`);
  out.push(`副の種類がある件: A ${s.secondary.a}、B ${s.secondary.b}、両方 ${s.secondary.both}、どちらか ${s.secondary.either}`);
  for (const [label, r] of [['規則の前に読んだ記事', s.read], ['読んでいない記事', s.unread]]) {
    if (r) out.push(`${label}: ${r.count} 件・${r.articles} 本、一致 ${r.agree}/${r.count}（${pct(r.agree, r.count)}）、κ ${kap(r.kappa)}`);
  }
  return out;
}

function showGates(res) {
  const out = ['== 関門 =='];
  const sets = res.excluded ? [res.all, res.excluded] : [res.all];
  for (const s of sets) out.push(`G1 ${s.count} 件: 一致 ${s.agree}（${s.minAgree} 以上）、κ ${kap(s.kappa)}（0.70 以上）→ ${ok(g1(s))}`);
  out.push(`G1: ${ok(res.gates.G1)}`);
  for (const s of sets) out.push(`G2 ${s.count} 件: K9+K0 が A ${s.otherA}・B ${s.otherB}（どちらも ${s.maxOther} 以下）→ ${ok(g2(s))}`);
  out.push(`G2: ${ok(res.gates.G2)}`);
  const g = res.gates.G3;
  out.push(`G3 ${(res.excluded ?? res.all).count} 件: 一致が 3 件以上かつ 2 本以上の種類 ${g.kinds.length}（4 以上）: ${g.kinds.join(' ') || 'なし'}`);
  out.push(`   うち 引用可・言い換えのみ が 2 件以上: ${g.withEvidence.length}: ${g.withEvidence.join(' ') || 'なし'}（根拠の最終判定は人が行う）`);
  out.push(`G3: ${ok(g.pass)}`);
  if (!res.excluded) out.push('（--exclude-slugs が無いので、除外後の判定はしていない）');
  return out;
}

// ---- 入口 ----
function main(argv) {
  let file = null;
  let exclude = [];
  let read = null;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const list = () => {
      const v = argv[++i];
      if (!v || v.startsWith('--')) throw new InputError([`${a} の値が無い`]);
      return [...new Set(v.split(',').map((x) => x.trim()).filter(Boolean))];
    };
    if (a === '--exclude-slugs') exclude = list();
    else if (a === '--read-slugs') read = list();
    else if (a === '--json') json = true;
    else if (a.startsWith('--')) throw new InputError([`未知のオプション: ${a}`]);
    else if (file !== null) throw new InputError(['CSV は 1 つだけ']);
    else file = a;
  }
  file ??= join(dirname(fileURLToPath(import.meta.url)), 'classification.csv');
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (e) { throw new InputError([`読めない: ${basename(file)}（${e.code}）`]); }
  const res = run(parse(text), { exclude, read });
  if (json) { console.log(JSON.stringify(res, null, 2)); return; }
  const out = [`対象: ${basename(file)}`, '', ...showSet('全体', res.all)];
  if (res.excluded) out.push('', ...showSet('除外後', res.excluded));
  out.push('', ...showGates(res));
  console.log(out.join('\n'));
}

if (process.argv[1] && basename(process.argv[1]) === 'count.mjs') {
  try { main(process.argv.slice(2)); } catch (e) {
    if (!(e instanceof InputError)) throw e;
    for (const m of e.list) console.error(`エラー: ${m}`);
    process.exitCode = 1;
  }
}
