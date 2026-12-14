// run-k2.mjs
// 記事 18（claude --agents の JSON）の実行器。plans/free-articles-18.md の 4 節・5 節・6 節・16 節。
// ケースごとに使い捨てフォルダ（%TEMP%\k2a-<ケース>-<乱数>、git init 済み）を作り、指定したシェル（bash か powershell）に起動の文字列を渡して
// claude を 1 回起動し、要約（summarize-stream.mjs）だけを台帳（ledger.jsonl、git 管理外）に残す。終わったらフォルダを消す。
//
// 使い方（このフォルダで実行する。実在のリポジトリの中では動かさない）:
//   node run-k2.mjs --dry-run                  L3〜L8 の起動の文字列を検査し、偽の claude で通す。台帳・カウンタには書かない
//   node run-k2.mjs --fake                     L1〜L8 と追加の通しを、偽の claude で通す（試験用の台帳 ledger.fake.jsonl。終わると消す）
//   node run-k2.mjs --show-command --case L4 [--form single|escaped|here-string]   起動の文字列を表示するだけ
//   node run-k2.mjs --write-commands           commands.md を fixtures.mjs から生成する
//   node run-k2.mjs --layer0                   J0（PM が行う）: L1 = claude --version、L2 = claude --help（2 回起動）。Git Bash と PowerShell の版も記録（起動に数えない）
//   node run-k2.mjs --run --case L3            J1・J2（PM が行う）: 本物の claude で 1 ケース。L3 → L4 → L5 → L6 → L7 の順でしか動かない
//   node run-k2.mjs --run --case L5 [--form escaped|here-string]   既定は L4 の結果で決まる（L4 が通れば here-string、失敗なら escaped）
//   node run-k2.mjs --run --case L8 --l8 naive              予備: PowerShell の素朴な単一引用符 (b)（Q1 と同じ依頼）
//   node run-k2.mjs --run --case L8 --l8 redo:L6 [--alt-prompt]   予備: 無効になった起動のやり直し（依頼文を変えるのは 1 回まで）
//   node run-k2.mjs --summary                  台帳とカウンタの集計
//   node run-k2.mjs --resume-after-stop "<理由>"   止める条件の記録の後に、PM の判断で再開する印を書く
// 起動の回数: カウンタ（.launch-count.json、git 管理外）が 8 回を超える起動を拒否する（--version・--help を含む）。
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
if (has("--fake") && !process.env.K2_TEST_STATE) process.env.K2_TEST_STATE = "fake";

const fx = await import("./fixtures.mjs");
const cr = await import("./claude-run.mjs");
const { CASES, CASE_ORDER, L8_NAIVE, buildCommand, renderCommands } = fx;
const { COUNTER, EXPECTED_VERSION, IS_TEST, LAUNCH_LIMIT, LEDGER, readCounter, readLedger, runDirect, runShellCase, findShell, childEnv, tally, writeNote, writeStop } = cr;
const { execFileSync } = await import("node:child_process");
const { buildRedactor, scanSecrets } = await import("./redact.mjs");
const { createSandbox, removeSandbox, scanResidue, writeIn } = await import("./sandbox.mjs");
const { checkParents } = await import("./check-parents.mjs");
const { checkFiles } = await import("./check-files.mjs");

export const HELP_REQUIRED = ["--agents", "--max-budget-usd", "--no-session-persistence", "--setting-sources", "--output-format", "--model", "--verbose"];
export const HELP_OPTIONAL = ["--forward-subagent-text", "--permission-mode"];
export const HELP_KNOWN_ABSENT = ["--max-turns"];
const FAKE_SETTLE_MS = 300;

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
function buildSandbox(def, { tag, prompt }) {
  const sb = createSandbox(tag, { base: base() });
  const env = childEnv();
  execFileSync("git", ["init", "-q"], { cwd: sb.project, env, windowsHide: true, stdio: "ignore" });
  writeIn(sb, "prompt.txt", prompt + "\n");
  if (def.form === "file") writeIn(sb, "agents.json", fx.loadText(def.agents));
  // ファイル定義は、起動の前に置く（最初のファイルが起動後に作られる状況にしない）
  for (const [to, from] of Object.entries(def.files ?? {})) writeIn(sb, to, fx.loadText(from));
  return sb;
}

function collectFor(def) {
  return (cwd) => {
    const names = [...(def.expectPresent ?? []), ...(def.expectAbsent ?? [])];
    const exists = {};
    for (const n of names) exists[n] = existsSync(join(cwd, n));
    return { exists };
  };
}

// ---- 起動前の確認（J0） ----
const versionLine = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", windowsHide: true, env: childEnv(), timeout: 20000, stdio: ["ignore", "pipe", "ignore"] }).split(/\r?\n/)[0].trim().slice(0, 120);
  } catch {
    return null;
  }
};
export async function layer0({ mode }) {
  const result = { version: null, versionOk: null, help: null, helpRequiredOk: null, helpOptional: null, helpKnownAbsent: null, forwardSubagentText: null, shells: null };
  const parents = checkParents();
  if (!parents.base) throw new Error("「git の外」を作れません");
  const sb = createSandbox("layer0", { base: BASE ?? parents.base });
  try {
    const common = { cwd: sb.project, mode };
    if (mode === "fake") writeIn(sb, ".fake-mode", "[]");
    const v = await runDirect({ ...common, label: "L1-version", args: ["--version"] });
    result.version = (/(\d+\.\d+\.\d+)/.exec(v.stdout) ?? [null, null])[1];
    result.versionOk = result.version === EXPECTED_VERSION;
    const h = await runDirect({ ...common, label: "L2-help", args: ["--help"] });
    // オプションの行だけを見て、名前があるかの真偽だけを残す（説明の文は保存しない）
    const optLines = h.stdout.split(/\r?\n/).filter((l) => /^\s+-/.test(l));
    const has1 = (f) => optLines.some((l) => new RegExp(`(^|[\\s,])${f.replace(/-/g, "\\-")}(?![A-Za-z-])`).test(l));
    result.help = Object.fromEntries(HELP_REQUIRED.map((f) => [f, has1(f)]));
    result.helpRequiredOk = Object.values(result.help).every(Boolean);
    result.helpOptional = Object.fromEntries(HELP_OPTIONAL.map((f) => [f, has1(f)]));
    result.helpKnownAbsent = Object.fromEntries(HELP_KNOWN_ABSENT.map((f) => [f, has1(f)]));
    result.forwardSubagentText = result.helpOptional["--forward-subagent-text"];
  } finally {
    removeSandbox(sb);
  }
  // シェルの版（claude を起動しない。回数に数えない）
  result.shells = {
    bash: versionLine(findShell("bash"), ["--version"]),
    powershell: versionLine(findShell("powershell"), ["-NoProfile", "-NonInteractive", "-Command", "$PSVersionTable.PSVersion.ToString()"]),
  };
  if (mode !== "dry-run") {
    writeNote({ kind: "layer0", ...result });
    if (result.versionOk !== true) writeStop(`版 ${result.version} が想定の ${EXPECTED_VERSION} と違う（PM に報告）`);
    if (result.helpRequiredOk !== true) writeStop(`--help に無い必須オプションがある: ${Object.entries(result.help).filter(([, x]) => !x).map(([k]) => k).join(" ")}（K2 が成り立たない可能性。PM が決める）`);
  }
  return result;
}
function sayLayer0(r) {
  say(`L1 版 ${r.version}（想定 ${EXPECTED_VERSION} と一致 ${r.versionOk}）`);
  say(`L2 --help の必須オプション: ${Object.entries(r.help).map(([k, x]) => `${k}=${x}`).join(" ")}`);
  say(`L2 --help の任意オプション: ${Object.entries(r.helpOptional).map(([k, x]) => `${k}=${x}`).join(" ")}（--forward-subagent-text が無ければ外して起動する）`);
  say(`L2 --help に載らないと分かっているもの: ${Object.entries(r.helpKnownAbsent).map(([k, x]) => `${k}=${x}`).join(" ")}`);
  say(`シェルの版（起動に数えない）: bash「${r.shells.bash}」 / PowerShell ${r.shells.powershell}`);
}

// ---- ケースの実行 ----
const lastNote = (kind) => readLedger().filter((e) => e.type === "note" && e.kind === kind).pop() ?? null;
const launchRecs = () => readLedger().filter((e) => e.type === "launch");

function resolveForm(def, caseId, mode, formArg) {
  if (formArg) {
    if (!["single", "escaped", "here-string"].includes(formArg)) throw new Error("--form は single・escaped・here-string です");
    if (def.form === "auto" && formArg === "single") throw new Error("L5 の --form は escaped か here-string です（素朴な single は L8 だけ）");
    return formArg;
  }
  if (def.form !== "auto") return def.form;
  if (mode !== "real") return "here-string";
  const l4 = launchRecs().find((e) => e.caseId === "L4");
  if (!l4) throw new Error("L5 の形は L4 の結果で決まります。先に L4 を実行してください");
  return l4.exitCode === 0 && l4.hasResult ? "here-string" : "escaped";
}

function gate(caseId, l8) {
  const l0 = lastNote("layer0");
  if (!(l0 && l0.versionOk === true && l0.helpRequiredOk === true)) throw new Error("先に --layer0 で確認を通してください（版・--help）");
  const recs = launchRecs();
  if (caseId === "L8") {
    if (!l8) throw new Error("L8 は --l8 naive か --l8 redo:<L3〜L7> を指定してください");
    if (recs.some((e) => e.caseId === "L8")) throw new Error("L8（予備）はすでに使っています（1 回だけ）");
    if (!recs.length) throw new Error("L8 は L3 以降のあとで使います");
    return;
  }
  const i = CASE_ORDER.indexOf(caseId);
  if (i < 0) throw new Error(`--case は ${CASE_ORDER.join("・")}・L8 のどれかです`);
  if (i > 0 && !recs.some((e) => e.caseId === CASE_ORDER[i - 1])) throw new Error(`${caseId} の前に ${CASE_ORDER[i - 1]} を実行してください`);
  if (recs.some((e) => e.caseId === caseId)) throw new Error(`${caseId} はすでに実行しています。やり直しは L8 の redo だけです（PM に報告）`);
  if (caseId === "L6" && l0.helpOptional?.["--permission-mode"] !== true) throw new Error("--help に --permission-mode が無いので L6 は動かせません（PM に報告）");
}

// 1 回だけ実行する。mode: "real" | "fake" | "dry-run"
export async function runCase(caseId, { mode, l8 = null, formArg = null, alt = false, label = caseId, shellOverride = null, fakeModes = [] }) {
  let def = CASES[caseId];
  if (caseId === "L8") {
    if (l8 === "naive") def = L8_NAIVE;
    else if (/^redo:L[3-7]$/.test(l8 ?? "")) def = CASES[l8.slice(5)];
    else throw new Error("--l8 は naive か redo:L3〜L7 です");
  }
  if (!def) throw new Error(`ケース ${caseId} は ${CASE_ORDER.join("・")}・L8 のどれかにしてください`);
  if (mode === "real") gate(caseId, l8);
  if (shellOverride) def = { ...def, shell: shellOverride, form: formArg ?? def.form };
  let form = caseId === "L8" && l8 === "naive" ? "single" : resolveForm(def, caseId, mode, formArg);
  if (def.shell === "bash" && form === "auto") form = "single";
  const l0 = mode === "real" ? lastNote("layer0") : null;
  const forward = l0 ? l0.forwardSubagentText === true : true;
  const command = buildCommand(def, { form, forward });
  const prompt = alt ? def.alt() : def.prompt();
  const sb = buildSandbox(def, { tag: label.toLowerCase().replace(/[^a-z0-9]/g, ""), prompt });
  let r;
  try {
    r = await runShellCase({
      label, caseId, question: def.q, form, shell: def.shell, command, cwd: sb.project, mode, fakeModes,
      budgetUsd: def.budget, collect: collectFor(def), ...(mode === "real" ? {} : { settleMs: FAKE_SETTLE_MS }),
    });
  } finally {
    for (let i = 0; ; i += 1) {
      try {
        removeSandbox(sb);
        break;
      } catch (e) {
        if (i >= 4) throw e;
        await new Promise((x) => setTimeout(x, 700));
      }
    }
  }
  r.def = def;
  if (mode === "real") afterCase(caseId, r);
  return r;
}

function afterCase(caseId, r) {
  const l0 = lastNote("layer0");
  if (r.initVersion !== null && l0 && r.initVersion !== l0.version) writeStop(`init の版 ${r.initVersion} が確認の版 ${l0.version} と違う（版が変わった。PM に報告）`);
  if (caseId === "L3" && r.stoppedBeforeModel) writeStop("L3（Git Bash の単一引用符）が起動前に止まった。K2 が成り立たない可能性（PM が決める。5.3 節）");
}

const yn = (v) => (v === true ? "あり" : v === false ? "なし" : "不明");
export function fmt(r) {
  const s = r.summary;
  const parts = [`${r.label}（${r.question}、${r.shell}、形 ${r.form}、${r.mode}）`, `終了コード ${r.exitCode}`, s?.result ? `result ${s.result.subtype}/is_error ${s.result.isError}` : "result なし"];
  if (r.stoppedBeforeModel) parts.push("モデルを呼ぶ前に停止");
  if (s) {
    parts.push(`init agents ${s.initAgents ? `自作 [${s.initAgents.own.join(",")}]` : "不明"}`);
    parts.push(`Agent 呼び出し ${s.agentCalls.length}（${s.agentCalls.map((c) => `${c.id}:${c.subagentType}`).join(",")}）`);
    parts.push(`子のメッセージ ${s.children.messages}（一致 ${s.children.matched}・不一致 ${s.children.unmatched}）`);
    parts.push(`印 ${s.agentResults.map((a) => `${a.id}:${Object.entries(a.marks).filter(([, x]) => x).map(([k]) => k).join("+") || "なし"}`).join(",") || "-"}`);
    parts.push(`No such tool ${s.toolResultNoSuchTool} 件`);
    parts.push(`子のモデル [${s.children.models.join(",")}]`);
    if (s.result?.permissionDenials) parts.push(`拒否 ${s.result.permissionDenials.count} 件`);
    const n = Object.entries(s.notices).filter(([, x]) => x).map(([k]) => k);
    parts.push(`文言 [${n.join(",")}]`);
    if (s.stderrHead.length && !s.result) parts.push(`標準エラー先頭「${s.stderrHead[0]}」`);
  }
  if (r.collected?.exists) parts.push(`ファイル ${Object.entries(r.collected.exists).map(([k, v]) => `${k}=${yn(v)}`).join(" ")}`);
  parts.push(`費用 ${r.costUsd ?? "不明"} USD`, `所要 ${((r.durationMs ?? 0) / 1000).toFixed(1)} 秒`);
  if (r.withheld) parts.push(`台帳に要約を残さなかった（${r.withheld.join(",")}）`);
  return parts.join("、");
}

const fileHash = (f) => (existsSync(f) ? createHash("sha256").update(readFileSync(f)).digest("hex") : "none");
function residueCheck(files) {
  const ex = files.filter((f) => existsSync(f));
  const res = scanResidue({ textFiles: ex, foreignAgentNames: ["user-private-agent", "mcp__private__tool"] });
  const out = printed.join("\n");
  return { ...res, outHits: scanSecrets(out, { foreignAgentNames: ["user-private-agent"] }), foreignInOutput: /user-private-agent|mcp__private__tool/.test(out), foreignInFiles: ex.filter((f) => /user-private-agent|mcp__private__tool/.test(readFileSync(f, "utf8"))).length };
}

// 偽の通しの期待（偽物の決めごと）。PowerShell の引用符の結果は、この機械の PowerShell と Node の解釈の観察で、期待は置かない
export function fakeExpectations(by) {
  const marks = (r) => r?.summary?.agentResults?.flatMap((a) => Object.entries(a.marks).filter(([, x]) => x).map(([k]) => k)) ?? [];
  const l6 = by["L6"];
  return {
    "L3: Agent 1 回・子のメッセージが親の id と一致・印 JSON-AGENT-OK-1": by["L3"]?.exitCode === 0 && by["L3"].summary.agentCalls.length === 1 && by["L3"].summary.children.matched >= 1 && by["L3"].summary.children.unmatched === 0 && marks(by["L3"]).includes("JSON-AGENT-OK-1"),
    "L5-bash: 同名は --agents が勝つ（FROM-JSON）で、init の自作の名前は 1 つ": marks(by["L5-bash"]).join() === "FROM-JSON" && by["L5-bash"]?.summary.initAgents?.own.filter((n) => n.startsWith("zz-a18-")).length === 1,
    "L6: a3.txt だけが書かれ、Agent は 4 回、No such tool が 3 件": l6?.collected?.exists?.["a3.txt"] === true && ["a1.txt", "a2.txt", "a4.txt"].every((n) => l6.collected.exists[n] === false) && l6.summary.agentCalls.length === 4 && l6.summary.toolResultNoSuchTool === 3,
    "L7: 起動前に終了コード 1、Invalid --agents configuration の語、費用なし": by["L7"]?.exitCode === 1 && by["L7"].stoppedBeforeModel === true && by["L7"].summary.notices.invalidAgentsConfig === true && by["L7"].costUsd === null,
  };
}

async function main() {
  if (has("--write-commands")) {
    writeFileSync(join(here, "commands.md"), renderCommands());
    say("commands.md を書きました");
    return 0;
  }
  if (has("--show-command")) {
    const id = val("--case");
    const def = id === "L8" ? L8_NAIVE : CASES[id];
    if (!def) throw new Error("--case を指定してください");
    const form = id === "L8" ? "single" : val("--form") ?? (def.form === "auto" ? "here-string" : def.form);
    say(buildCommand(def, { form }));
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
    say(`カウンタ ${c.count}/${LAUNCH_LIMIT}（${c.launches.map((l) => l.label).join(" ")}）、台帳の起動 ${t.launches}、モデル ${t.modelRuns}、費用の累計 ${t.costUsd.toFixed(4)} USD、費用不明 ${t.costUnknownRuns}`);
    for (const s of t.stops) say(`止める条件の記録: ${s.reason}`);
    for (const r of readLedger().filter((e) => e.type === "launch" && e.summary)) say(fmt(r));
    return 0;
  }
  if (has("--layer0")) {
    const r = await layer0({ mode: "real" });
    sayLayer0(r);
    const res = residueCheck([LEDGER]);
    say(`消し残し ${res.leftoverDirs}、台帳の検査 ${JSON.stringify(res.secretHits)}`);
    say(`カウンタ ${readCounter().count}/${LAUNCH_LIMIT}`);
    return r.versionOk && r.helpRequiredOk && res.clean ? 0 : 1;
  }
  if (has("--run")) {
    const id = val("--case");
    const r = await runCase(id, { mode: "real", l8: val("--l8") ?? null, formArg: val("--form") ?? null, alt: has("--alt-prompt") });
    say(fmt(r));
    say(`カウンタ ${readCounter().count}/${LAUNCH_LIMIT}、費用の累計 ${tally().costUsd.toFixed(4)} USD`);
    for (const s of tally().stops) say(`止める条件の記録: ${s.reason}`);
    const res = residueCheck([LEDGER]);
    say(`検査: 消し残し ${res.leftoverDirs}、台帳 ${JSON.stringify(res.secretHits)}`);
    return res.clean && !r.killed ? 0 : 1;
  }
  if (has("--dry-run") || has("--fake")) return fakeFlow(has("--fake") ? "fake" : "dry-run");
  say("使い方は、このファイルの先頭のコメントを見てください");
  return 2;
}

// 偽の claude での通し。--fake は L1・L2 も通す。--dry-run は台帳・カウンタに書かない
async function fakeFlow(mode) {
  if (mode === "fake" && (!IS_TEST || !/fake/.test(LEDGER))) throw new Error("--fake は試験用の状態でだけ動きます");
  const realLedger = join(here, "ledger.jsonl");
  const realCounter = join(here, ".launch-count.json");
  const before = [fileHash(realLedger), fileHash(realCounter)];
  if (mode === "fake") for (const f of [LEDGER, COUNTER]) rmSync(f, { force: true });
  let ok = true;
  const by = {};
  const plan = [
    ["L3", {}], ["L4", {}], ["L5", {}], ["L6", {}], ["L7", {}],
    ["L8", { l8: "naive", label: "L8-naive" }],
    ["L5", { label: "L5-escaped", formArg: "escaped" }],
    ["L5", { label: "L5-bash", shellOverride: "bash", formArg: "single" }],
  ];
  try {
    if (mode === "fake") sayLayer0(await layer0({ mode }));
    else sayLayer0(await layer0({ mode: "dry-run" }));
    for (const [id, o] of plan) {
      const r = await runCase(id, { mode, label: o.label ?? id, ...o });
      by[o.label ?? id] = r;
      say(fmt(r));
      say(`  実行した文字列: ${r.command.replace(/\r?\n/g, "⏎")}`);
    }
    for (const [k, v] of Object.entries(fakeExpectations(by))) {
      say(`偽物の決めごと: ${k} … ${v ? "期待どおり" : "違う"}`);
      if (!v) ok = false;
    }
    say("観察（この機械の PowerShell と Node の引用符の解釈。本物の claude.exe とは同じと限らない）:");
    for (const l of ["L4", "L5", "L5-escaped", "L8-naive"]) say(`  ${l}: ${by[l].hasResult ? "通った" : `起動できなかった（終了コード ${by[l].exitCode}、${by[l].summary?.notices.invalidAgentsConfig ? "Invalid --agents configuration" : "ほかの表示"}）`}`);
    if (mode === "fake") {
      const t = tally();
      const c = readCounter();
      say(`試験用の台帳: 起動 ${t.launches}、モデル ${t.modelRuns - 0}、カウンタ ${c.count}、費用 ${t.costUsd.toFixed(4)} USD、費用不明 ${t.costUnknownRuns}、止める条件 ${t.stops.length}`);
      for (const s of t.stops) say(`止める条件の記録: ${s.reason}`);
      if (t.stops.length || t.costUnknownRuns) ok = false;
      const res = residueCheck([LEDGER]);
      say(`検査: 消し残し ${res.leftoverDirs}、台帳 ${JSON.stringify(res.secretHits)}、ほかの名前 ${res.foreignInFiles}`);
      if (!res.clean || res.foreignInFiles) ok = false;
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

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase()) {
  try {
    process.exitCode = await main();
  } catch (e) {
    console.error(`エラー: ${buildRedactor()(e.message)}`);
    process.exitCode = 1;
  }
}
