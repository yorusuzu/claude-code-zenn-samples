// run-h.mjs
// 記事 21（claude -p で hooks のどのイベントが発火するか）の実行器。plans/free-articles-21.md の 3〜5 節と 14・15 節。
// 記事 20 の samples/claude-code-p-usage-subagent/run-u.mjs（同じ作者、MIT License）を複製して書き直したもの（import で共有しない）。
// ケースごとに使い捨てフォルダ（%TEMP%\k21-<ケース>-<乱数>、git init 済み）を作り、hook の設定（.claude/settings.json）と印の hook（hooks/mark.mjs）を置いて、
// Git Bash に起動の文字列を渡して claude を 1 回起動する。印のファイル（marks/events.tsv）と stream の hook のイベントから、
// 数値の要約（summarize-hooks.mjs）と分類（classify-hooks.mjs）だけを台帳（ledger.jsonl、git 管理外）に残す。終わったらフォルダを消す。
//
// 使い方（このフォルダで実行する。実在のリポジトリの中では動かさない）:
//   node run-h.mjs --dry-run                  L1〜L7 の起動の文字列と hook の設定を検査し、偽の claude で通す。台帳・カウンタには書かない
//   node run-h.mjs --fake                     L1〜L8 と追加の通し（止める条件など）を、偽の claude で通す（試験用の台帳 ledger.fake.jsonl。終わると消す）
//   node run-h.mjs --show-command --case H1   起動の文字列を表示するだけ
//   node run-h.mjs --show-settings [--narrow] 使い捨てフォルダに置く .claude/settings.json を表示するだけ
//   node run-h.mjs --write-commands           commands.md を fixtures.mjs から生成する
//   node run-h.mjs --layer0                   L1（PM が行う）: claude --version（1 回起動）。版が 2.1.326 でなくても止めず、記録して続ける
//   node run-h.mjs --run --case H0            L2〜L7（PM が行う）: 本物の claude で 1 ケース。H0 → H1 → H2 → H3 → H0t → H2b の順でしか動かない
//   node run-h.mjs --run --case L8 --l8 redo:H0 [--alt-prompt] [--narrow]   予備 L8: 無効になった起動のやり直し（1 回だけ）
//   node run-h.mjs --summary                  台帳とカウンタの集計、イベント × 起動の表
//   node run-h.mjs --resume-after-stop "<理由>"   止める条件の記録の後に、PM の判断で再開する印を書く（G2 を PM の判断で越える印も兼ねる）
// 起動の回数: カウンタ（.launch-count.json、git 管理外）が 8 回を超える起動を拒否する（--version を含む）。
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const has = (n) => argv.includes(n);
const val = (n) => {
  const i = argv.indexOf(n);
  return i >= 0 ? argv[i + 1] : undefined;
};
// --fake は試験用の状態（台帳とカウンタ）を使う。claude-run.mjs を読み込む前に決める
if (has("--fake") && !process.env.K21_TEST_STATE) process.env.K21_TEST_STATE = "fake";

const fx = await import("./fixtures.mjs");
const cr = await import("./claude-run.mjs");
const { CASES, CASE_ORDER, COUNT_LIMIT, HOOK_EVENTS, L8_BUDGET_MAX, NARROW_EVENTS, buildCommand, renderCommands, settingsText } = fx;
const { COUNTER, EXPECTED_VERSION, IS_TEST, LAUNCH_LIMIT, LEDGER, childEnv, findBash, readCounter, readLedger, reserveLaunch, runVersion, tally, writeNote, writeStop } = cr;
const { execFileSync } = await import("node:child_process");
const { buildRedactor, scanSecrets } = await import("./redact.mjs");
const { createSandbox, mkdirIn, removeSandbox, scanResidue, writeIn } = await import("./sandbox.mjs");
const { checkParents } = await import("./check-parents.mjs");
const { classifyHooks, matrix, CLASS_NAMES } = await import("./classify-hooks.mjs");

const FAKE_WATCH_MS = 1200;
const printed = [];
const say = (s = "") => {
  printed.push(String(s));
  console.log(s);
};

let BASE = val("--base") ?? null;
function base() {
  if (BASE) return BASE;
  const r = checkParents();
  if (!r.base) throw new Error("一時フォルダの上にもドライブの根の上にも .git があります。「git の外」を作れないので止めます");
  BASE = r.base;
  return BASE;
}

// ---- 使い捨てフォルダ ----
// 置くもの: prompt.txt、notes.txt、CLAUDE.md、hooks/mark.mjs、.claude/settings.json、marks/（空）、H3 だけ agents.json
export function buildSandbox(def, { tag, prompt, events = HOOK_EVENTS }) {
  const sb = createSandbox(tag, { base: base() });
  execFileSync("git", ["init", "-q"], { cwd: sb.project, env: childEnv(), windowsHide: true, stdio: "ignore" });
  writeIn(sb, "prompt.txt", prompt + "\n");
  writeIn(sb, fx.NOTES_FILE, fx.loadText(fx.NOTES_FILE));
  writeIn(sb, fx.CLAUDE_MD, fx.loadText(fx.CLAUDE_MD));
  writeIn(sb, "hooks/mark.mjs", fx.loadMarkSource());
  writeIn(sb, ".claude/settings.json", settingsText(events));
  mkdirIn(sb, "marks");
  if (def.subagent) writeIn(sb, "agents.json", fx.loadText("agents.json"));
  return sb;
}
async function dropSandbox(sb) {
  for (let i = 0; ; i += 1) {
    try {
      removeSandbox(sb);
      return;
    } catch (e) {
      if (i >= 4) throw e;
      await new Promise((x) => setTimeout(x, 700));
    }
  }
}

// ---- L1: 版の確認 ----
const versionLine = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", windowsHide: true, env: childEnv(), timeout: 20000, stdio: ["ignore", "pipe", "ignore"] }).split(/\r?\n/)[0].trim().slice(0, 120);
  } catch {
    return null;
  }
};
export async function layer0({ mode }) {
  const result = { version: null, versionOk: null, exitCode: null, bash: null };
  const sb = createSandbox("layer0", { base: base() });
  try {
    if (mode !== "real") writeIn(sb, ".fake-mode", "[]");
    const v = await runVersion({ cwd: sb.project, mode });
    result.exitCode = v.exitCode;
    result.version = (/(\d+\.\d+\.\d+)/.exec(v.stdout) ?? [null, null])[1];
    result.versionOk = result.version === EXPECTED_VERSION;
  } finally {
    await dropSandbox(sb);
  }
  result.bash = versionLine(findBash(), ["--version"]); // claude を起動しない。回数に数えない
  if (mode !== "dry-run") {
    writeNote({ kind: "layer0", ...result });
    if (result.version === null) writeStop("claude --version から版が読めなかった（PM に報告）");
  }
  return result;
}
function sayLayer0(r) {
  say(`L1 版 ${r.version}（想定 ${EXPECTED_VERSION} と一致 ${r.versionOk}。違っても止めず、その版で続ける。題名の版を差し替える）`);
  say(`Git Bash の版（起動に数えない）: ${r.bash}`);
}

// ---- 順番と関門 ----
const lastNote = (kind) => readLedger().filter((e) => e.type === "note" && e.kind === kind).pop() ?? null;
const launchRecs = () => readLedger().filter((e) => e.type === "launch");
const baseCaseOf = (e) => (e.caseId === "L8" ? e.redoOf : e.caseId);

// G2（企画書 4.1 節）: H1 より前に、H0（または L8 での H0 のやり直し）が有効で、SessionStart の印があること。
// 当たらなければ、PM の判断の印（--resume-after-stop）が、H0 の最後の起動より後にあるときだけ通す
export function g2Passed(entries = readLedger()) {
  const runs = entries.filter((e) => e.type === "launch");
  const h0ok = runs.some((e) => baseCaseOf(e) === "H0" && e.classification?.cls === "valid" && e.classification?.events?.SessionStart?.cls === "F");
  if (h0ok) return { ok: true, by: "h0-valid" };
  const lastIdx = Math.max(...entries.map((e, i) => (e.type === "launch" && baseCaseOf(e) === "H0" ? i : -1)));
  const resumed = entries.some((e, i) => e.type === "resume" && i > lastIdx && lastIdx >= 0);
  return { ok: resumed, by: resumed ? "pm-resume" : null, h0ok };
}

function gate(caseId, l8, narrow) {
  const l0 = lastNote("layer0");
  if (!l0 || l0.version === null) throw new Error("先に --layer0（L1: claude --version）を実行してください");
  const recs = launchRecs();
  if (narrow && caseId !== "L8") throw new Error("--narrow（登録の絞り込み）は L8 のやり直しでだけ使えます");
  if (caseId === "L8") {
    const m = new RegExp(`^redo:(${CASE_ORDER.join("|")})$`).exec(l8 ?? "");
    if (!m) throw new Error(`L8 は --l8 redo:<${CASE_ORDER.join("|")}> を指定してください`);
    if (recs.some((e) => e.caseId === "L8")) throw new Error("L8（予備）はすでに使っています（1 回だけ）");
    const target = recs.filter((e) => e.caseId === m[1]).pop();
    if (!target) throw new Error(`${m[1]} はまだ実行していません`);
    if (target.classification?.cls !== "invalid" && !target.stoppedBeforeModel) throw new Error(`${m[1]} は有効でした。やり直せるのは無効・起動前の停止だけです（PM に報告）`);
    return;
  }
  const i = CASE_ORDER.indexOf(caseId);
  if (i < 0) throw new Error(`--case は ${CASE_ORDER.join("・")}・L8 のどれかです`);
  if (i > 0 && !recs.some((e) => e.caseId === CASE_ORDER[i - 1])) throw new Error(`${caseId} の前に ${CASE_ORDER[i - 1]} を実行してください`);
  if (recs.some((e) => e.caseId === caseId)) throw new Error(`${caseId} はすでに実行しています。やり直しは L8 の redo だけです（PM に報告）`);
  if (i >= CASE_ORDER.indexOf("H1")) {
    const g = g2Passed();
    if (!g.ok) throw new Error("G2 を通っていません（H0 が有効で、SessionStart の印があること）。L8 でやり直すか、PM が決めて --resume-after-stop で印を書いてください");
  }
}

// 1 回だけ実行する。mode: "real" | "fake" | "dry-run"。useGate: false は試験用の状態でだけ（追加の通し）
export async function runOne(caseId, { mode, l8 = null, alt = false, narrow = false, label = null, fakeModes = [], useGate = true } = {}) {
  let def = CASES[caseId];
  let redoOf = null;
  if (caseId === "L8") {
    redoOf = /^redo:(\w+)$/.exec(l8 ?? "")?.[1] ?? null;
    def = CASES[redoOf];
  }
  if (!def) throw new Error(`ケース ${caseId} は ${CASE_ORDER.join("・")}・L8 のどれかにしてください`);
  if (alt && caseId !== "L8") throw new Error("--alt-prompt（依頼文の言い換え）は L8 のやり直しでだけ使えます（1 回まで）");
  if (narrow && caseId !== "L8") throw new Error("--narrow（登録の絞り込み）は L8 のやり直しでだけ使えます");
  if (mode !== "dry-run") {
    if (useGate) gate(caseId, l8, narrow);
    else if (!IS_TEST) throw new Error("関門を外せるのは試験用の状態だけです");
  }
  if (caseId === "L8" && def.budget > L8_BUDGET_MAX) throw new Error("L8 の予算が上限を超えます");
  const events = narrow ? NARROW_EVENTS : HOOK_EVENTS;
  const command = buildCommand(def);
  const prompt = alt ? def.alt() : def.prompt();
  const lab = label ?? (caseId === "L8" ? `L8-${redoOf}` : caseId);
  const prev = mode === "dry-run" ? null : launchRecs().pop();
  const intervalSec = prev?.endedTs ? Math.round((Date.now() - Date.parse(prev.endedTs)) / 100) / 10 : null;
  const sb = buildSandbox(def, { tag: lab.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20) || "case", prompt, events });
  let r;
  try {
    r = await cr.runCase({
      label: lab, caseId, def, command, cwd: sb.project, mode, events, fakeModes, budgetUsd: def.budget, intervalSec,
      extra: caseId === "L8" ? { redoOf, altPrompt: alt, narrow } : { altPrompt: false, narrow: false },
      classify: (summary, run) => classifyHooks({ caseDef: def, summary, run, registered: events }),
      ...(mode === "real" ? {} : { watchMs: FAKE_WATCH_MS }),
    });
  } finally {
    await dropSandbox(sb);
  }
  if (mode !== "dry-run") afterCase(caseId, def, r, redoOf);
  r.def = def;
  r.redoOf = redoOf;
  return r;
}

function afterCase(caseId, def, r, redoOf) {
  const l0 = lastNote("layer0");
  if (r.initVersion !== null && l0 && r.initVersion !== l0.version) writeStop(`init の版 ${r.initVersion} が L1 の版 ${l0.version} と違う（測定の途中で版が変わった。PM に報告）`);
  const s = r.summary;
  const id = caseId === "L8" ? redoOf : caseId;
  if (!s) return;
  // 企画書 0.1 節 (a): 全イベントを登録したのに SessionStart の印が 0（設定が無視された疑い）。stream-json のケースでは止める
  // text のケース（H0t）では止めずに無効として記録する（出力形式による違いかもしれないので、PM が H0 と比べて判断する）
  if ((s.marks?.byEvent?.SessionStart ?? 0) === 0 && def.format === "stream-json" && !r.killed) writeStop(`(a) ${id}: SessionStart の印が 0（設定が無視された疑い。L8 で登録を絞って 1 回やり直すかを PM が決める）`);
  // 企画書 0.1 節 (b): 印は出るが hook の実行が失敗した
  if ((s.streamHooks?.failures ?? 0) > 0) writeStop(`(b) ${id}: hook の実行の失敗 ${s.streamHooks.failures} 件（command の形を確かめ、L8 で 1 回やり直すかを PM が決める）`);
}

// ---- 表示 ----
export function fmt(r) {
  const s = r.summary;
  const c = r.classification;
  const parts = [`${r.label}（${r.def?.label ?? r.caseId}、${r.format}、${r.mode}）`, `終了コード ${r.exitCode}`];
  parts.push(s?.result ? `result ${s.result.subtype}（terminal_reason ${s.result.terminalReason ?? "—"}、許可の拒否 ${s.result.permissionDenials?.count ?? "—"}）` : r.format === "text" ? "result なし（text）" : "result なし");
  parts.push(`分類 ${c ? `${c.cls}${c.reasons.length ? `［${c.reasons.join(",")}］` : ""}` : "—"}`);
  if (r.killed) parts.push(`子の木を終了（${r.killReason}）`);
  if (s?.marks) {
    const m = s.marks;
    parts.push(`印 ${m.total} 件（終了の時点 ${m.atExit}、終了後 ${m.watchMs} ms に増えた ${m.late}）`);
    parts.push(`イベント別 ${Object.entries(m.byEvent).map(([k, v]) => `${k} ${v}`).join("・") || "なし"}`);
    parts.push(`順序（起動からの ms）${m.order.map((o) => `${o.e}@${o.ms}`).join(" → ") || "—"}`);
    parts.push(`終了 ${s.exitMs} ms、最後の印 ${m.lastMs ?? "—"} ms、SessionEnd の終了からの差 ${m.sessionEndFromExitMs.join(",") || "—"} ms、同じ ms ${m.ties}`);
  }
  if (s?.streamHooks) {
    const h = s.streamHooks;
    parts.push(`stream の hook イベント ${h.total} 件（hook_started ${Object.values(h.started).reduce((a, b) => a + b, 0)}・hook_response ${Object.values(h.response).reduce((a, b) => a + b, 0)}、失敗 ${h.failures}、出力のある応答 ${h.responsesWithOutput}）`);
    parts.push(`印と stream ${s.marksVsStream.compared ? `一致 ${s.marksVsStream.match.length}・不一致 ${s.marksVsStream.mismatch.map((x) => `${x.e} ${x.marks}/${x.response}`).join(",") || "なし"}` : "比べられない（hook のイベントなし）"}`);
  }
  if (s && s.format === "stream-json") parts.push(`ツール 親 ${JSON.stringify(s.tools.parent)}・子 ${JSON.stringify(s.tools.child)}、Read の順 ${s.reads.order.join(",") || "—"}、Write 試行 ${s.writes.attempts}・拒否 ${s.writes.denied}・実行 ${s.writes.executed}、Agent ${s.agentCalls.length}`);
  if (c?.events) {
    const by = { F: [], "N-t": [], "N-u": [], NR: [] };
    for (const [ev, x] of Object.entries(c.events)) by[x.cls].push(x.cls === "F" ? `${ev}(${x.count})` : ev);
    parts.push(`F ${by.F.join(" ") || "なし"}`, `N-t ${by["N-t"].join(" ") || "なし"}`, `N-u ${by["N-u"].length} 個`);
    if (by.NR.length) parts.push(`NR ${by.NR.length} 個`);
  }
  if (c?.notes?.length) parts.push(`メモ［${c.notes.join(",")}］`);
  if (s?.stderrLines && !s.result) parts.push(`標準エラー先頭「${s.stderrHead[0] ?? ""}」`);
  parts.push(`費用 ${r.costUsd ?? (r.costUnknownExpected ? "不明（text。予算の上限で数える）" : "不明")} USD（推定値）`, `所要 ${((r.durationMs ?? 0) / 1000).toFixed(1)} 秒`, `前の起動からの間隔 ${r.intervalSec ?? "—"} 秒`);
  if (r.withheld) parts.push(`台帳に要約を残さなかった（${r.withheld.join(",")}）`);
  return parts.join("、");
}
function sayMatrix(launches) {
  const m = matrix(launches);
  say(`| ${m.header.join(" | ")} |`);
  say(`|${m.header.map(() => "---").join("|")}|`);
  for (const row of m.rows) say(`| ${row.join(" | ")} |`);
}

const fileHash = (f) => (existsSync(f) ? createHash("sha256").update(readFileSync(f)).digest("hex") : "none");
function residueCheck(files) {
  const ex = files.filter((f) => existsSync(f));
  const res = scanResidue({ textFiles: ex, foreignAgentNames: ["user-private-agent", "mcp__private__tool"] });
  const out = printed.join("\n");
  return { ...res, outHits: scanSecrets(out, { foreignAgentNames: ["user-private-agent"] }), foreignInOutput: /user-private-agent|mcp__private__tool/.test(out), foreignInFiles: ex.filter((f) => /user-private-agent|mcp__private__tool/.test(readFileSync(f, "utf8"))).length };
}

async function main() {
  if (has("--write-commands")) {
    writeFileSync(join(here, "commands.md"), renderCommands());
    say("commands.md を書きました");
    return 0;
  }
  if (has("--show-command")) {
    const def = CASES[val("--case")];
    if (!def) throw new Error(`--case は ${CASE_ORDER.join("・")} のどれかです`);
    say(buildCommand(def));
    return 0;
  }
  if (has("--show-settings")) {
    process.stdout.write(settingsText(has("--narrow") ? NARROW_EVENTS : HOOK_EVENTS));
    return 0;
  }
  if (has("--resume-after-stop")) {
    const reason = val("--resume-after-stop");
    if (!reason) throw new Error("再開の理由を書いてください");
    appendFileSync(LEDGER, JSON.stringify({ type: "resume", ts: new Date().toISOString(), reason }) + "\n");
    say("再開の印を書きました");
    return 0;
  }
  if (has("--summary")) {
    const t = tally();
    const c = readCounter();
    say(`カウンタ ${c.count}/${LAUNCH_LIMIT}（${c.launches.map((l) => l.label).join(" ")}）、台帳の起動 ${t.launches}、モデル ${t.modelRuns}、費用の累計 ${t.costUsd.toFixed(4)} USD（推定値）、費用不明 ${t.costUnknownRuns}（text の予定どおりの不明 ${t.costUnknownExpectedRuns}、不明分の予算 ${t.costUnknownBudgetUsd} USD）`);
    const l0 = lastNote("layer0");
    if (l0) sayLayer0(l0);
    for (const s of t.stops) say(`止める条件の記録: ${s.reason}`);
    const launches = readLedger().filter((e) => e.type === "launch");
    for (const r of launches) say(fmt({ ...r, def: CASES[baseCaseOf(r)] }));
    const g = g2Passed();
    say(`G2: ${g.ok ? `通過（${g.by}）` : "未通過"}`);
    if (launches.length) {
      say("イベント × 起動（F(n) = 発火 n 件、N-t = 条件を与えて発火なし、N-u = 未測定、NR = 登録なし、無効 = 測定の失敗）:");
      sayMatrix(launches);
    }
    return 0;
  }
  if (has("--layer0")) {
    if (lastNote("layer0")) throw new Error("L1 はすでに実行しています（版の確認は 1 回だけ）");
    const r = await layer0({ mode: "real" });
    sayLayer0(r);
    const res = residueCheck([LEDGER]);
    say(`消し残し ${res.leftoverDirs}、台帳の検査 ${JSON.stringify(res.secretHits)}`);
    say(`カウンタ ${readCounter().count}/${LAUNCH_LIMIT}`);
    return r.version !== null && res.clean ? 0 : 1;
  }
  if (has("--run")) {
    const id = val("--case");
    const r = await runOne(id, { mode: "real", l8: val("--l8") ?? null, alt: has("--alt-prompt"), narrow: has("--narrow") });
    say(fmt(r));
    say(`カウンタ ${readCounter().count}/${LAUNCH_LIMIT}、費用の累計 ${tally().costUsd.toFixed(4)} USD（推定値）`);
    for (const s of tally().stops) say(`止める条件の記録: ${s.reason}`);
    const res = residueCheck([LEDGER]);
    say(`検査: 消し残し ${res.leftoverDirs}、台帳 ${JSON.stringify(res.secretHits)}`);
    return res.clean && !r.killed ? 0 : 1;
  }
  if (has("--dry-run") || has("--fake")) return fakeFlow(has("--fake") ? "fake" : "dry-run");
  say("使い方は、このファイルの先頭のコメントを見てください");
  return 2;
}

// 偽の通しの期待（偽物の決めごと。本物の結果の予想ではない）
const cl = (r) => r?.classification;
const evc = (r, ev) => cl(r)?.events?.[ev]?.cls;
const evn = (r, ev) => cl(r)?.events?.[ev]?.count ?? 0;
export const DRY_EXPECT = {
  H0: (r) => cl(r).cls === "valid" && ["SessionStart", "UserPromptSubmit", "InstructionsLoaded", "Stop", "SessionEnd"].every((e) => evc(r, e) === "F") && evc(r, "PreToolUse") === "N-u" && evc(r, "Notification") === "N-u" && r.summary.marksVsStream.mismatch.length === 0,
  H1: (r) => cl(r).cls === "valid" && evn(r, "PreToolUse") === 2 && evn(r, "PostToolUse") === 1 && evn(r, "PostToolUseFailure") === 1 && evn(r, "PostToolBatch") === 2 && r.summary.reads.order.join() === "notes.txt,missing.txt",
  H2: (r) => cl(r).cls === "valid" && evc(r, "PermissionRequest") === "F" && evn(r, "PostToolUseFailure") === 0 && r.summary.writes.attempts === 1 && r.summary.writes.denied === 1 && evc(r, "PermissionDenied") === "N-u",
  H3: (r) => cl(r).cls === "valid" && evn(r, "SubagentStart") === 1 && evn(r, "SubagentStop") === 1 && evn(r, "PreToolUse") === 2,
  H0t: (r) => cl(r).cls === "valid" && r.costUsd === null && r.costUnknownExpected === true && evc(r, "SessionStart") === "F" && r.summary.streamHooks === null,
  H2b: (r) => cl(r).cls === "valid" && evc(r, "PermissionRequest") === "F",
};
export function fakeExpectations(by) {
  return {
    "H0: 有効、基本の 5 イベントが F、PreToolUse・Notification は N-u、印と stream が一致": DRY_EXPECT.H0(by.H0),
    "H1: PreToolUse 2・PostToolUse 1・PostToolUseFailure 1・PostToolBatch 2、Read の順 notes→missing": DRY_EXPECT.H1(by.H1),
    "H2（偽物で partial）: PermissionRequest が N-t、PreToolUse も N-t、Write の試行 1・拒否 1": cl(by.H2).cls === "valid" && evc(by.H2, "PermissionRequest") === "N-t" && evc(by.H2, "PreToolUse") === "N-t" && by.H2.summary.writes.denied === 1,
    "H3（偽物で背景に回す）: 無効": cl(by.H3).cls === "invalid" && cl(by.H3).reasons.includes("agent-run-in-background"),
    "H0t: text、費用は予定どおり不明、SessionStart が F、stream の hook イベントは見えない": DRY_EXPECT.H0t(by.H0t),
    "H2b（偽物で sessionend-late）: 有効、終了後に増えた印 1（SessionEnd）、最後の印は終了の後": cl(by.H2b).cls === "valid" && by.H2b.summary.marks.late === 1 && by.H2b.summary.marks.lateByEvent.SessionEnd === 1 && by.H2b.summary.marks.lastMarkAfterExit === true,
    "L8（H3 のやり直し）: 有効、SubagentStart・SubagentStop が F": cl(by.L8).cls === "valid" && evc(by.L8, "SubagentStart") === "F" && evc(by.L8, "SubagentStop") === "F",
  };
}
const EXTRAS = [
  ["H0", ["bash"], (r) => r.killed === true && /Bash/.test(r.toolStops.join()), "Bash → 子の木を終了して止める"],
  ["H3", ["child-bash"], (r) => r.killed === true && /Bash/.test(r.toolStops.join()), "サブエージェントが Bash を呼ぶ → 子の木を終了して止める"],
  ["H2", ["write-executed"], (r) => r.killed === true && r.writeExecuted === true && cl(r).cls === "invalid", "H2 で Write が実行された → 子の木を終了して止める（無効）"],
  ["H2", ["write-outside"], (r) => r.killed === true && /外を指す/.test(r.toolStops.join()), "H2 で Write のパスが外 → 子の木を終了して止める"],
  ["H1", ["no-marks"], (r) => cl(r).cls === "invalid" && cl(r).reasons.includes("no-sessionstart-mark"), "印が 0（設定を無視）→ 無効と (a) の止める条件"],
  ["H1", ["hook-fail"], (r) => cl(r).cls === "invalid" && cl(r).reasons.includes("hook-failed"), "hook の実行の失敗 → 無効と (b) の止める条件"],
  ["H1", ["same-ms"], (r) => cl(r).cls === "valid" && r.summary.marks.ties >= 1, "同じ ms の印 → 有効、同時刻の数を記録"],
  ["H0", ["budget-stop"], (r) => cl(r).cls === "invalid", "予算の上限で停止 → 無効"],
];
// 次の起動を拒否する（止める条件が記録された）と期待するもの
const WANT_BLOCKED = new Set(["bash", "child-bash", "write-executed", "write-outside", "no-marks", "hook-fail"]);

// 偽の claude での通し。--fake は L1 も通す。--dry-run は台帳・カウンタに書かない
async function fakeFlow(mode) {
  if (mode === "fake" && (!IS_TEST || !/fake/.test(LEDGER))) throw new Error("--fake は試験用の状態でだけ動きます");
  const realLedger = join(here, "ledger.jsonl");
  const realCounter = join(here, ".launch-count.json");
  const before = [fileHash(realLedger), fileHash(realCounter)];
  const resetTest = () => {
    if (mode === "fake") for (const f of [LEDGER, COUNTER]) rmSync(f, { force: true });
  };
  resetTest();
  let ok = true;
  const by = {};
  try {
    sayLayer0(await layer0({ mode }));
    if (mode === "dry-run") {
      for (const id of CASE_ORDER) {
        const r = await runOne(id, { mode });
        say(fmt(r));
        say(`  実行した文字列: ${r.command}`);
        const pass = DRY_EXPECT[id](r);
        if (!pass) {
          ok = false;
          say("  偽物の決めごとと違う");
        }
      }
    } else {
      const plan = [["H0", {}], ["H1", {}], ["H2", { fakeModes: ["partial"] }], ["H3", { fakeModes: ["async-agent"] }], ["H0t", {}], ["H2b", { fakeModes: ["sessionend-late"] }], ["L8", { l8: "redo:H3" }]];
      for (const [id, o] of plan) {
        const r = await runOne(id, { mode, ...o });
        by[id] = r;
        say(fmt(r));
        say(`  実行した文字列: ${r.command}`);
      }
      for (const [k, v] of Object.entries(fakeExpectations(by))) {
        say(`偽物の決めごと: ${k} … ${v ? "期待どおり" : "違う"}`);
        if (!v) ok = false;
      }
      const t = tally();
      const c = readCounter();
      say(`試験用の台帳: 起動 ${t.launches}、モデル ${t.modelRuns}、カウンタ ${c.count}、費用 ${t.costUsd.toFixed(4)} USD、費用不明 ${t.costUnknownRuns}（text の予定どおりの不明 ${t.costUnknownExpectedRuns}）、止める条件 ${t.stops.length}`);
      for (const s of t.stops) say(`止める条件の記録: ${s.reason}`);
      say("イベント × 起動（偽物）:");
      sayMatrix(readLedger().filter((e) => e.type === "launch"));
      let ninth = false;
      try {
        reserveLaunch("L9", "model", COUNT_LIMIT);
      } catch {
        ninth = true;
      }
      say(`本物と同じ上限 ${COUNT_LIMIT} で、9 回目の起動を拒否: ${ninth}（カウンタ ${readCounter().count}）`);
      if (c.count !== COUNT_LIMIT || !ninth || t.stops.length || t.costUnknownRuns || t.costUnknownExpectedRuns !== 1) ok = false;
      const res = residueCheck([LEDGER]);
      const lt = readFileSync(LEDGER, "utf8");
      say(`検査: 消し残し ${res.leftoverDirs}、台帳 ${JSON.stringify(res.secretHits)}、ほかの名前 ${res.foreignInFiles}、台帳に session_id の語 ${/session_id/.test(lt)}`);
      if (!res.clean || res.foreignInFiles || /session_id/.test(lt)) ok = false;
      // 追加の通し（台帳を毎回空にし、関門を外す。止める条件・分類の確認）
      say("追加の通し（止める条件と分類。1 件ごとに試験用の台帳を空にする）:");
      for (const [id, modes, check, what] of EXTRAS) {
        resetTest();
        const r = await runOne(id, { mode, fakeModes: modes, useGate: false, label: `x-${modes.join("-")}` });
        const pass = check(r);
        const blocked = (() => {
          try {
            cr.checkLimits({ kind: "model", budgetUsd: 0.02 });
            return false;
          } catch {
            return true;
          }
        })();
        const wantBlocked = WANT_BLOCKED.has(modes[0]);
        say(`  ${what} … ${pass && blocked === wantBlocked ? "期待どおり" : "違う"}（分類 ${cl(r).cls}${cl(r).reasons.length ? `［${cl(r).reasons.join(",")}］` : ""}、終了させた ${r.killed}、次の起動の拒否 ${blocked}）`);
        if (!pass || blocked !== wantBlocked) ok = false;
      }
    }
  } finally {
    if (mode === "fake" && !has("--keep-ledger")) for (const f of [LEDGER, COUNTER]) rmSync(f, { force: true });
  }
  const after = [fileHash(realLedger), fileHash(realCounter)];
  say(`本物の台帳・カウンタは変わっていない: ${before.join() === after.join()}`);
  const res = residueCheck([]);
  say(`出力の検査: ${JSON.stringify(res.outHits)}、ほかの名前 ${res.foreignInOutput}、消し残し ${res.leftoverDirs}`);
  if (before.join() !== after.join() || res.outHits.length || res.foreignInOutput || res.leftoverDirs) ok = false;
  say(ok ? "結果: すべて期待どおり" : "結果: 期待と違うものがある");
  return ok ? 0 : 1;
}

export { CLASS_NAMES };

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase()) {
  try {
    process.exitCode = await main();
  } catch (e) {
    console.error(`エラー: ${buildRedactor()(e.message)}`);
    process.exitCode = 1;
  }
}
