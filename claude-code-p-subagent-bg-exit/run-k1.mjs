// run-k1.mjs
// 記事 19（claude -p とサブエージェントの背景コマンド）の実行器。plans/free-articles-19.md の 4〜6 節・16 節・17 節。
// ケースごとに使い捨てフォルダ（%TEMP%\k19-<ケース>-<乱数>、git init 済み）を作り、固定のスクリプト k1-wait.mjs・依頼文・（あれば）agents.json を置いて、
// 指定したシェル（bash か powershell）に起動の文字列を渡して claude を 1 回起動し、観察窓（25 秒）のあとに要約と分類だけを台帳（ledger.jsonl、git 管理外）に残す。終わったらフォルダを消す。
// 記事 18 の samples/claude-code-agents-flag-json/run-k2.mjs（同じ作者、MIT License）をもとに書き直したもの（import で共有しない）。
//
// 使い方（このフォルダで実行する。実在のリポジトリの中では動かさない）:
//   node run-k1.mjs --dry-run                       全ケースの起動の文字列を検査し、偽の claude で通す。台帳・カウンタには書かない
//   node run-k1.mjs --fake                          L1 と全ケースを偽の claude で通す（試験用の台帳 ledger.fake.jsonl。終わると消す）
//   node run-k1.mjs --show-command --case C1 [--shell bash|powershell]   起動の文字列を表示するだけ
//   node run-k1.mjs --write-commands                commands.md を fixtures.mjs から生成する
//   node run-k1.mjs --layer0                        J0（PM が行う）: L1 = claude --version（1 回起動）。Git Bash と PowerShell の版も記録（起動に数えない）
//   node run-k1.mjs --run --case C0                 J1・J2（PM が行う）: 本物の claude で 1 ケース。分岐は 5.3 節（下の gate）
//   node run-k1.mjs --run --case L8 --l8 alt130     予備 L8: 前景の既定 2 分を使う代替（C1 が R-D のときだけ）
//   node run-k1.mjs --run --case L8 --l8 redo:C1 [--alt-prompt]   予備 L8: 無効になった起動のやり直し（依頼文を変えるのは 1 回まで）
//   node run-k1.mjs --summary                       台帳とカウンタの集計
//   node run-k1.mjs --resume-after-stop "<理由>"    止める条件の記録の後に、PM の判断で再開する印を書く
// 起動の回数: カウンタ（.launch-count.json、git 管理外）が 8 回を超える起動を拒否する（--version を含む）。
// 本物の claude の起動は PM が行う。この道具を作った builder は、本物の claude を 1 回も起動していない（--fake・--dry-run・selftest は偽物だけ）。
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
if (has("--fake") && !process.env.K1_TEST_STATE) process.env.K1_TEST_STATE = "fake";

const fx = await import("./fixtures.mjs");
const cr = await import("./claude-run.mjs");
const { CASES, CASE_ORDER, buildCommand, renderCommands } = fx;
const { COUNTER, EXPECTED_VERSION, IS_TEST, LAUNCH_LIMIT, LEDGER, readCounter, readLedger, runDirect, runShellCase, findShell, childEnv, tally, writeNote, writeStop } = cr;
const { execFileSync } = await import("node:child_process");
const { buildRedactor, scanSecrets } = await import("./redact.mjs");
const { createSandbox, removeSandbox, scanResidue, writeIn } = await import("./sandbox.mjs");
const { checkParents } = await import("./check-parents.mjs");
const { CLASS_NAMES } = await import("./classify-outcome.mjs");

// 偽物の試験用の尺度（本物では使わない）: 「1 秒」を unit ミリ秒に縮める。観察窓・間隔も短くする
export const FAKE = { unit: 50, windowMs: 2500, intervalMs: 250 };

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
  // 固定のスクリプトは、バイト列をそのままコピーする（ハッシュを起動の前後で確かめる）
  writeIn(sb, "k1-wait.mjs", readFileSync(join(fx.FIX_DIR, "k1-wait.mjs")));
  if (def.subagent) writeIn(sb, "agents.json", readFileSync(join(fx.FIX_DIR, "agents.json")));
  return sb;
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
  const result = { version: null, versionOk: null, shells: null };
  const parents = checkParents();
  if (!parents.base) throw new Error("「git の外」を作れません");
  const sb = createSandbox("layer0", { base: BASE ?? parents.base });
  try {
    if (mode === "fake") writeIn(sb, ".fake-mode", "[]");
    const v = await runDirect({ cwd: sb.project, mode, label: "L1-version", args: ["--version"] });
    result.version = (/(\d+\.\d+\.\d+)/.exec(v.stdout) ?? [null, null])[1];
    result.versionOk = result.version === EXPECTED_VERSION;
  } finally {
    removeSandbox(sb);
  }
  // シェルの版（claude を起動しない。回数に数えない）
  result.shells = {
    bash: versionLine(findShell("bash"), ["--version"]),
    powershell: versionLine(findShell("powershell"), ["-NoProfile", "-NonInteractive", "-Command", "$PSVersionTable.PSVersion.ToString()"]),
  };
  // 版が違っても止めない（企画書 5.4 の 5。PM 指示）。記録して続行し、PM に報告する
  if (mode !== "dry-run") writeNote({ kind: "layer0", ...result });
  return result;
}
function sayLayer0(r) {
  say(`L1 版 ${r.version}（想定 ${EXPECTED_VERSION} と一致 ${r.versionOk}。違っても止めない。記録して続行し、PM に報告する。題名の版を差し替える）`);
  say(`シェルの版（起動に数えない）: bash「${r.shells.bash}」 / PowerShell ${r.shells.powershell}`);
}

// ---- ケースの実行 ----
const lastNote = (kind) => readLedger().filter((e) => e.type === "note" && e.kind === kind).pop() ?? null;
const launchRecs = () => readLedger().filter((e) => e.type === "launch");
// あるケースの「有効な記録」: 予備 L8 のやり直し（label が L8-redo-<ケース>）があればそれ、なければ最初の記録
const effective = (id) => {
  const recs = launchRecs().filter((e) => e.caseId === id);
  return recs.filter((e) => e.label.startsWith("L8")).pop() ?? recs[0] ?? null;
};
const clsOf = (id) => effective(id)?.outcome?.cls ?? null;

// 起動の前の確認（本物のときだけ）。分岐は 5.3 節。自動では進まない前提で、ここは「してはいけない順序」だけを拒否する
function gate(caseId, l8) {
  const l0 = lastNote("layer0");
  if (!(l0 && l0.version)) throw new Error("先に --layer0 で版を記録してください（L1）");
  const recs = launchRecs();
  if (caseId === "L8") {
    if (recs.some((e) => e.label.startsWith("L8"))) throw new Error("L8（予備）はすでに使っています（1 回だけ）");
    if (l8 === "alt130") {
      if (clsOf("C1") !== "R-D") throw new Error("alt130 は、C1 が R-D（背景に移らなかった）のときだけです（企画書 5.2 の 2）");
      return;
    }
    const m = /^redo:(C0|C1|C2|C3|C1p|C5)$/.exec(l8 ?? "");
    if (!m) throw new Error("L8 は --l8 alt130 か --l8 redo:<ケース> を指定してください");
    const t = effective(m[1]);
    if (!t) throw new Error(`${m[1]} をまだ実行していません`);
    if (t.outcome?.cls !== "invalid") throw new Error(`${m[1]} は無効ではありません（${t.outcome?.cls}）。やり直しは「無効」だけです`);
    return;
  }
  if (!CASE_ORDER.includes(caseId)) throw new Error(`--case は ${CASE_ORDER.join("・")}・L8 のどれかです`);
  if (recs.some((e) => e.caseId === caseId && !e.label.startsWith("L8"))) throw new Error(`${caseId} はすでに実行しています。やり直しは L8 の redo だけです（PM に報告）`);
  if (caseId === "C0") return;
  if (clsOf("C0") === null || clsOf("C0") === "invalid") throw new Error("C0 が有効に終わっていません（許可の仕組みの確認を兼ねる）。先に C0（無効なら L8 の redo）");
  if (caseId === "C1") return;
  const c1 = clsOf("C1");
  if (c1 === null) throw new Error("先に C1 を実行してください（分岐は C1 の結果で決まる）");
  if (c1 === "invalid") throw new Error("C1 が無効です。L8 の redo:C1 を先に（PM に報告）");
  if (caseId === "C2" || caseId === "C3") {
    if (c1 !== "R-B" && c1 !== "R-C") throw new Error(`${caseId} は C1 が R-B か R-C のときだけです（C1 は ${c1}。企画書 5.3 節。PM に報告）`);
  }
  // C1p・C5 は、C1 が有効ならどの分類でも実行できる（R-D のときの C5 は PM が決める）
}

// 1 回だけ実行する。mode: "real" | "fake" | "dry-run"
export async function runCase(caseId, { mode, l8 = null, alt = false, label = null, fakeModes = [], shellOverride = null, windowMs = null }) {
  let def;
  let lab = label ?? caseId;
  if (caseId === "L8") {
    if (l8 === "alt130") def = CASES.ALT130;
    else if (/^redo:(C0|C1|C2|C3|C1p|C5)$/.test(l8 ?? "")) def = CASES[l8.slice(5)];
    else throw new Error("--l8 は alt130 か redo:<ケース> です");
    lab = label ?? `L8-${l8.replace(":", "-")}`;
  } else def = CASES[caseId];
  if (!def) throw new Error(`ケース ${caseId} は ${CASE_ORDER.join("・")}・ALT130・L8 のどれかにしてください`);
  if (mode === "real") gate(caseId, l8);
  const shell = shellOverride ?? def.shell;
  const command = buildCommand(def, { shell });
  const prompt = alt ? def.alt() : def.prompt();
  const sb = buildSandbox(def, { tag: lab.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 30) || "run", prompt });
  const isFake = mode !== "real";
  // 偽物の「1 秒」の長さ（ミリ秒）。130 秒のケースだけ、さらに縮める
  const userUnit = fakeModes.find((m) => m.startsWith("unit:"));
  const unit = userUnit ? Number(userUnit.slice(5)) : def.id === "ALT130" ? 20 : FAKE.unit;
  const modes = isFake ? [`unit:${unit}`, ...fakeModes.filter((m) => !m.startsWith("unit:"))] : [];
  const scale = isFake ? unit / 1000 : 1;
  let r;
  try {
    r = await runShellCase({
      label: lab, def, shell, command, cwd: sb.project, mode, fakeModes: modes,
      ...(isFake ? { windowMs: windowMs ?? FAKE.windowMs, intervalMs: FAKE.intervalMs, timeScale: scale } : {}),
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
  if (mode === "real") afterCase(r);
  return r;
}

function afterCase(r) {
  const l0 = lastNote("layer0");
  // 版が変わっても止めない（PM 指示）。記録して、報告のために印を残す
  if (r.initVersion !== null && l0 && r.initVersion !== l0.version) writeNote({ kind: "version-changed", from: l0.version, to: r.initVersion });
}

const yn = (v) => (v === true ? "あり" : v === false ? "なし" : "不明");
export function fmt(r) {
  const s = r.summary;
  const o = r.outcome;
  const ob = r.observation;
  const parts = [`${r.label}（${r.caseId}、${r.shell}、${r.mode}）`, `分類 ${o ? `${o.cls}${CLASS_NAMES[o.cls] ? `（${CLASS_NAMES[o.cls]}）` : ""}` : "不明"}`];
  if (o?.cls === "invalid") parts.push(`無効の理由 [${o.reasons.join(",")}]`);
  parts.push(`終了コード ${r.exitCode}`, s?.result ? `result ${s.result.subtype}/is_error ${s.result.isError}/${s.resultCount} 個` : "result なし");
  if (r.stoppedBeforeModel) parts.push("モデルを呼ぶ前に停止");
  if (o?.details) {
    const d = o.details;
    parts.push(`Bash の tool_result まで ${d.bashDeltaMs ?? "不明"}ms（背景に移った旨 ${yn(d.movedByText)}、報告された秒 ${d.reportedTimeoutSecs ?? "不明"}）`);
    parts.push(`終了 ${d.exitMs}ms、完了マーカー ${d.doneAtMs ?? "なし"}ms（終了との差 ${d.doneMinusExitMs ?? "-"}）`);
  }
  if (ob) parts.push(`観察窓 ${ob.windowMs}ms（node の最大 ${ob.procMax ?? "不明"}、窓の終わりに ${ob.procAtEnd ?? "不明"}）`);
  if (s) {
    parts.push(`Agent ${s.agentCalls.length}（run_in_background ${s.agentCalls.map((a) => a.runInBackground).join(",") || "-"}）`, `Bash ${s.bashCalls.length}、Read ${s.reads.count}`);
    parts.push(`stderr の待機表示 ${yn(s.stderr.waitingForBackground)}`);
    if (s.result?.permissionDenials) parts.push(`拒否 ${s.result.permissionDenials.count} 件`);
  }
  if (r.stopReasons?.length) parts.push(`止める条件 [${r.stopReasons.join(" / ")}]`);
  parts.push(`費用 ${r.costUsd ?? "不明"} USD`, `終了まで ${((r.exitMs ?? 0) / 1000).toFixed(1)} 秒`);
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

// 偽の通しの期待（偽物の決めごと）
export function fakeExpectations(by) {
  const c = (id) => by[id]?.outcome;
  return {
    "C0: R-A（前景で完了。背景に移らない）": c("C0")?.cls === "R-A" && c("C0").details.movedByText === false,
    "C1: R-B（背景に移り、親が先に終わり、完了マーカーなし）": c("C1")?.cls === "R-B" && c("C1").details.movedByText === true && c("C1").details.doneAtMs === null,
    "C2: R-A（タイムアウトを長くして前景で完了）": c("C2")?.cls === "R-A" && c("C2").details.movedByText === false,
    "C3: R-A（背景に移り、Read で待って、親が待った）": c("C3")?.cls === "R-A" && c("C3").details.movedByText === true && by["C3"].summary.reads.doneFile >= 1,
    "C1p（PowerShell）: R-C（背景に移り、親が先に終わり、孤児があとで完了）": c("C1p")?.cls === "R-C" && c("C1p").details.doneMinusExitMs > 0,
    "C5: R-A（メインの Bash。親が待った）": c("C5")?.cls === "R-A" && by["C5"].summary.bashCalls[0].parent === "main" && by["C5"].summary.agentCalls.length === 0,
    "ALT130: R-D（前景の既定 2 分でも背景に移らない偽物）": c("ALT130")?.cls === "R-D",
  };
}

async function main() {
  if (has("--write-commands")) {
    writeFileSync(join(here, "commands.md"), renderCommands());
    say("commands.md を書きました");
    return 0;
  }
  if (has("--show-command")) {
    const def = CASES[val("--case")];
    if (!def) throw new Error(`--case は ${[...CASE_ORDER, "ALT130"].join("・")} のどれかです`);
    say(buildCommand(def, { shell: val("--shell") ?? def.shell }));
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
    for (const n of readLedger().filter((e) => e.type === "note" && e.kind === "version-changed")) say(`版の変化: ${n.from} → ${n.to}（止めない。PM に報告）`);
    for (const r of readLedger().filter((e) => e.type === "launch" && e.summary)) say(fmt(r));
    return 0;
  }
  if (has("--layer0")) {
    const r = await layer0({ mode: "real" });
    sayLayer0(r);
    const res = residueCheck([LEDGER]);
    say(`消し残し ${res.leftoverDirs}、台帳の検査 ${JSON.stringify(res.secretHits)}`);
    say(`カウンタ ${readCounter().count}/${LAUNCH_LIMIT}`);
    return r.version && res.clean ? 0 : 1;
  }
  if (has("--run")) {
    const r = await runCase(val("--case"), { mode: "real", l8: val("--l8") ?? null, alt: has("--alt-prompt") });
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

// 偽の claude での通し。--fake は L1 も通す。--dry-run は台帳・カウンタに書かない
async function fakeFlow(mode) {
  if (mode === "fake" && (!IS_TEST || !/fake/.test(LEDGER))) throw new Error("--fake は試験用の状態でだけ動きます");
  const realLedger = join(here, "ledger.jsonl");
  const realCounter = join(here, ".launch-count.json");
  const before = [fileHash(realLedger), fileHash(realCounter)];
  if (mode === "fake") for (const f of [LEDGER, COUNTER]) rmSync(f, { force: true });
  let ok = true;
  const by = {};
  // 偽物のシナリオ。C1 は「親が先に終わり、完了しない」、C1p は「親が先に終わり、孤児があとで完了」（PowerShell 経由）、ALT130 は背景に移らない
  const plan = [
    ["C0", {}], ["C1", { fakeModes: ["rb"] }], ["C2", {}], ["C3", {}], ["C1p", { fakeModes: ["rc"] }], ["C5", {}], ["ALT130", { fakeModes: ["rd"], l8: "alt130" }],
  ];
  try {
    sayLayer0(await layer0({ mode: mode === "fake" ? "fake" : "dry-run" }));
    for (const [id, o] of plan) {
      const r = await runCase(id === "ALT130" ? "L8" : id, { mode, label: id, ...o, ...(id === "ALT130" ? { l8: "alt130", label: "L8-alt130" } : {}) });
      by[id] = r;
      say(fmt(r));
      say(`  実行した文字列: ${r.command.replace(/\r?\n/g, "⏎")}`);
    }
    for (const [k, v] of Object.entries(fakeExpectations(by))) {
      say(`偽物の決めごと: ${k} … ${v ? "期待どおり" : "違う"}`);
      if (!v) ok = false;
    }
    if (mode === "fake") {
      const t = tally();
      const c = readCounter();
      say(`試験用の台帳: 起動 ${t.launches}、モデル ${t.modelRuns}、カウンタ ${c.count}、費用 ${t.costUsd.toFixed(4)} USD、費用不明 ${t.costUnknownRuns}、止める条件 ${t.stops.length}`);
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
