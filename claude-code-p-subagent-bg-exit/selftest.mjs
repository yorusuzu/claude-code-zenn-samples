// selftest.mjs
// このフォルダの道具の自己検査。本物の claude は起動しない（偽の claude と、claude を使わないコマンドだけ）。
// 使い方: node selftest.mjs                    （終了コード 0 = FAIL なし。約 2〜3 分）
//         node selftest.mjs --public-layout    （このフォルダを、一時フォルダに git init したリポジトリの直下にコピーして、そこで selftest を通す。終わると消す）
// 試験用の台帳・カウンタ（ledger.selftest.jsonl、.launch-count.selftest.json）を使い、終わると消す。本物の台帳・カウンタには触れない。
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

process.env.K1_TEST_STATE = "selftest";
const here = dirname(fileURLToPath(import.meta.url));

if (process.argv.includes("--public-layout")) {
  // 公開リポジトリと同じ配置: <リポジトリの根>/<このフォルダ名>/。根は一時フォルダに git init したフォルダ（使い捨てフォルダの接頭辞 k19- とは別の名前）
  const root = mkdtempSync(join(tmpdir(), "pubrepo-test-"));
  let code = 1;
  try {
    spawnSync("git", ["init", "-q"], { cwd: root, windowsHide: true });
    const dest = join(root, "claude-code-p-subagent-bg-exit");
    cpSync(here, dest, { recursive: true, filter: (s) => !/[\\/](ledger[^\\/]*\.jsonl|\.launch-count[^\\/]*\.json|\.selftest-tmp)$/.test(s) });
    console.log("公開リポジトリと同じ配置（根の直下）で selftest を実行します");
    const r = spawnSync(process.execPath, ["selftest.mjs"], { cwd: dest, stdio: "inherit", env: { ...process.env, K1_TEST_STATE: "" } });
    code = r.status ?? 1;
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  console.log(`一時フォルダは消しました: ${!existsSync(root)}`);
  process.exit(code);
}

const fx = await import("./fixtures.mjs");
const cr = await import("./claude-run.mjs");
const { summarizeStream } = await import("./summarize-stream.mjs");
const { classifyOutcome, CLASS_NAMES } = await import("./classify-outcome.mjs");
const { checkToolUse, insideOf } = await import("./stop-rules.mjs");
const { scanSecrets } = await import("./redact.mjs");
const { scanResidue } = await import("./sandbox.mjs");
const k1 = await import("./run-k1.mjs");

let ok = 0;
let fail = 0;
const t = (name, cond, extra = "") => {
  if (cond) ok += 1;
  else fail += 1;
  console.log(`${cond ? "ok  " : "FAIL"} ${name}${!cond && extra ? ` — ${extra}` : ""}`);
};
const throws = (fn) => {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
};
const J = (o) => JSON.stringify(o);
const reset = () => {
  for (const f of [cr.LEDGER, cr.COUNTER]) rmSync(f, { force: true });
};
const TMP = join(here, ".selftest-tmp");
const freshTmp = () => {
  rmSync(TMP, { recursive: true, force: true });
  mkdirSync(TMP, { recursive: true });
  return TMP;
};
reset();

// ---- 1. 固定のスクリプト・定義・依頼文 ----
const agents = JSON.parse(readFileSync(join(fx.FIX_DIR, "agents.json"), "utf8"));
const a = agents["zz-a19-runner"];
t("agents.json: トップレベルのキーが名前 zz-a19-runner（name フィールドは無い）、tools は Bash と Read、model は haiku", Object.keys(agents).join() === "zz-a19-runner" && !("name" in a) && J(a.tools) === J(["Bash", "Read"]) && a.model === "haiku" && typeof a.description === "string");
t("fixtures の中身は ASCII のみ（依頼文・agents.json）", /^[\x20-\x7e\r\n]*$/.test(readFileSync(join(fx.FIX_DIR, "agents.json"), "utf8")) && Object.values(fx.CASES).every((c) => [c.prompt(), c.alt()].every((p) => /^[\x20-\x7e]*$/.test(p) && !/["'`]/.test(p))));
t("依頼文: Agent は run_in_background false で 1 回、timeout なし・run_in_background なしで、固定のコマンドそのもの", /exactly once.*zz-a19-runner.*run_in_background set to false.*without setting a timeout and without run_in_background\..*nothing added before or after them: node k1-wait\.mjs 10$/.test(fx.CASES.C1.prompt()) && fx.CASES.C0.prompt().endsWith(": node k1-wait.mjs 3") && fx.CASES.ALT130.prompt().endsWith(": node k1-wait.mjs 130") && ["C3", "C5", "C1p", "C2"].every((k) => fx.CASES[k].prompt().endsWith(": node k1-wait.mjs 10")));
t("依頼文: C3 は待たせる文を足し、C5 は Agent を使わない", /k1-done\.txt exists.*Read tool.*at most 10/.test(fx.CASES.C3.prompt()) && /Do not use the Agent tool/.test(fx.CASES.C5.prompt()) && !/Agent tool exactly/.test(fx.CASES.C5.prompt()));
t("許可の固定表は 3・10・130 の 3 つの完全一致（ワイルドカードなし）", J(fx.ALLOW_TABLE) === J(["Bash(node k1-wait.mjs 3)", "Bash(node k1-wait.mjs 10)", "Bash(node k1-wait.mjs 130)"]) && fx.ALLOW_TABLE.every((s) => !/[*?]/.test(s)));
t("ケースの許可は 1 つだけ（そのケースのコマンド）。130 は ALT130 だけ", Object.values(fx.CASES).every((c) => c.allowedTools.length === 1 && c.allowedTools[0] === `Bash(node k1-wait.mjs ${c.secs})`) && Object.values(fx.CASES).filter((c) => c.secs === 130).map((c) => c.id).join() === "ALT130");
t("環境変数: C0 と ALT130 は付けない、C1・C1'・C3・C5 は 3000、C2 は 30000", fx.CASES.C0.envTimeoutMs === null && fx.CASES.ALT130.envTimeoutMs === null && [fx.CASES.C1, fx.CASES.C1p, fx.CASES.C3, fx.CASES.C5].every((c) => c.envTimeoutMs === 3000) && fx.CASES.C2.envTimeoutMs === 30000);
t("ケースの経由: C1p だけ PowerShell。起動の番号 L2〜L8、予算は 0.04・0.05・0.05・0.08・0.05・0.05・0.05", fx.CASES.C1p.shell === "powershell" && Object.values(fx.CASES).filter((c) => c.shell === "powershell").length === 1 && fx.CASES.C0.launch === "L2" && fx.CASES.C5.launch === "L7" && fx.CASES.ALT130.launch === "L8" && J(Object.values(fx.CASES).map((c) => c.budget)) === J([0.04, 0.05, 0.05, 0.08, 0.05, 0.05, 0.05]) && fx.CASES.C3.maxTurns === 14 && fx.CASES.ALT130.timeoutSec === 300);

// k1-wait.mjs（コピーを一時の場所に置いて実行する。元のフォルダにファイルを作らない）
const w = freshTmp();
cpSync(join(fx.FIX_DIR, "k1-wait.mjs"), join(w, "k1-wait.mjs"));
const runWait = (args, env = {}) => spawnSync(process.execPath, ["k1-wait.mjs", ...args], { cwd: w, encoding: "utf8", env: { ...process.env, ...env } });
const badArgs = [[], ["0"], ["007"], ["131"], ["-1"], ["1.5"], ["abc"], ["1e1"], ["3", "4"], [" 3"], ["3;"], ["1000"]];
t("k1-wait.mjs: 不正な引数（なし・0・007・131・-1・1.5・abc・1e1・2 個・空白・;・1000）は終了コード 2 で、ファイルを作らない", badArgs.every((x) => runWait(x).status === 2) && !existsSync(join(w, "k1-start.txt")) && !existsSync(join(w, "k1-done.txt")));
t("k1-wait.mjs: K1_WAIT_UNIT_MS が不正（5・abc・2000）なら終了コード 2", ["5", "abc", "2000", "12.5"].every((u) => runWait(["1"], { K1_WAIT_UNIT_MS: u }).status === 2) && !existsSync(join(w, "k1-start.txt")));
const t0 = Date.now();
const wr = runWait(["2"], { K1_WAIT_UNIT_MS: "100" });
const st = Number(readFileSync(join(w, "k1-start.txt"), "utf8"));
const dn = Number(readFileSync(join(w, "k1-done.txt"), "utf8"));
t("k1-wait.mjs: 開始時刻と完了時刻（ミリ秒）を、スクリプトと同じフォルダに書く。完了は開始より約 2 × 単位あと", wr.status === 0 && st >= t0 - 50 && dn - st >= 150 && dn - st < 1500, `${dn - st}`);
t("k1-wait.mjs: 130 まで受け付ける（引数の検査だけ。待たない確認として 130 は実行しない）", /\^\[1-9\]\[0-9\]\{0,2\}\$/.test(readFileSync(join(fx.FIX_DIR, "k1-wait.mjs"), "utf8")) && /secs <= 130/.test(readFileSync(join(fx.FIX_DIR, "k1-wait.mjs"), "utf8")));
t("k1-wait.mjs の静的検査: ネットワーク・子プロセス・ほかのファイルの読み取りが無い", !/node:(https?|net|child_process|dgram)|readFile|fetch\(|spawn|exec/.test(readFileSync(join(fx.FIX_DIR, "k1-wait.mjs"), "utf8")));
t("K1_WAIT_HASH は fixtures/k1-wait.mjs の sha256", fx.K1_WAIT_HASH === fx.sha256(readFileSync(join(fx.FIX_DIR, "k1-wait.mjs"))) && /^[0-9a-f]{64}$/.test(fx.K1_WAIT_HASH));

// ---- 2. 起動の文字列 ----
const allIds = [...fx.CASE_ORDER, "ALT130"];
for (const id of allIds) for (const shell of ["bash", "powershell"]) {
  const def = fx.CASES[id];
  t(`${id}/${shell}: 検査を通る（def 付き・なし）`, !throws(() => fx.validateCommand(fx.buildCommand(def, { shell }), shell, def)) && (id === "ALT130" ? throws(() => fx.validateCommand(fx.buildCommand(def, { shell }), shell)) : !throws(() => fx.validateCommand(fx.buildCommand(def, { shell }), shell))));
}
t("ALT130 の 130 は def なしの検査では拒否（予備 L8 だけ）、def 付きなら通る", throws(() => fx.validateCommand(fx.buildCommand(fx.CASES.ALT130), "bash")) && !throws(() => fx.validateCommand(fx.buildCommand(fx.CASES.ALT130), "bash", fx.CASES.ALT130)));
t("起動の文字列: PowerShell は < を使わず Get-Content -Raw のパイプ、Git Bash は < prompt.txt。引用符は単一引用符だけ（二重引用符なし）", fx.buildCommand(fx.CASES.C1p).includes("Get-Content -Raw prompt.txt | claude ") && fx.buildCommand(fx.CASES.C1).endsWith(" < prompt.txt") && !fx.buildCommand(fx.CASES.C1p).includes(" < ") && allIds.every((id) => ["bash", "powershell"].every((s) => !fx.buildCommand(fx.CASES[id], { shell: s }).includes('"'))));
t("環境変数の前置: Git Bash は NAME=値 claude、PowerShell は $env:NAME = '値'; 。C0 には前置なし", fx.buildCommand(fx.CASES.C1).startsWith("BASH_DEFAULT_TIMEOUT_MS=3000 claude -p ") && fx.buildCommand(fx.CASES.C1p).startsWith("$env:BASH_DEFAULT_TIMEOUT_MS = '3000'; Get-Content -Raw prompt.txt | claude ") && fx.buildCommand(fx.CASES.C0).startsWith("claude -p ") && fx.buildCommand(fx.CASES.C0, { shell: "powershell" }).startsWith("Get-Content "));
t("C5 は --agents なし、ほかは --agents agents.json（ファイルパス渡し）", !fx.buildCommand(fx.CASES.C5).includes("--agents") && ["C0", "C1", "C2", "C3", "C1p", "ALT130"].every((id) => fx.buildCommand(fx.CASES[id]).includes("--agents agents.json")));
t("--permission-mode・--settings・--mcp-config は付けない", allIds.every((id) => !/--permission-mode|--settings|--mcp-config|--bare|--dangerously/.test(fx.buildCommand(fx.CASES[id]))));
const good = fx.buildCommand(fx.CASES.C1);
const goodPs = fx.buildCommand(fx.CASES.C1p);
const bad = [
  ["--dangerously-skip-permissions", good.replace("claude -p", "claude --dangerously-skip-permissions -p")],
  ["bypassPermissions", good.replace("< prompt.txt", "--permission-mode bypassPermissions < prompt.txt")],
  ["--permission-mode（acceptEdits でも）", good.replace("< prompt.txt", "--permission-mode acceptEdits < prompt.txt")],
  ["auto モード", good.replace("< prompt.txt", "--permission-mode auto < prompt.txt")],
  ["--bare", good.replace("claude -p", "claude --bare -p")],
  ["claude update", "claude update < prompt.txt"],
  ["logout", good.replace("--verbose", "logout --verbose")],
  ["setup-token", good.replace("--verbose", "setup-token --verbose")],
  ["--setting-sources に user", good.replace("project,local", "user,project,local")],
  ["--setting-sources: 引用符なし（偽の claude＝PowerShell の関数では 2 つの引数に割れる形）", good.replace("'project,local'", "project,local")],
  ["--setting-sources: user を含む（引用符あり）", good.replace("'project,local'", "'user'")],
  ["--setting-sources が無い", good.replace(" --setting-sources 'project,local'", "")],
  ["--model が haiku でない", good.replace("--model haiku", "--model opus")],
  ["予算 0.50", good.replace("--max-budget-usd 0.05", "--max-budget-usd 0.50")],
  ["--max-turns 99", good.replace("--max-turns 8", "--max-turns 99")],
  ["2 つ目のコマンド（;）", `${good}; rm -r x`],
  ["2 つ目のコマンド（&&）", `${good} && echo hi`],
  ["claude が 2 回", `claude --version; ${good}`],
  ["--mcp-config", good.replace("--verbose", "--mcp-config x.json --verbose")],
  ["--settings", good.replace("--verbose", "--settings x.json --verbose")],
  ["--tools", good.replace("--verbose", "--tools Bash --verbose")],
  ["許可: ワイルドカード Bash(node k1-wait.mjs *)", good.replace("Bash(node k1-wait.mjs 10)", "Bash(node k1-wait.mjs *)")],
  ["許可: Bash だけ", good.replace("'Bash(node k1-wait.mjs 10)'", "'Bash'")],
  ["許可: Bash(*)", good.replace("Bash(node k1-wait.mjs 10)", "Bash(*)")],
  ["許可: Bash(node *)", good.replace("Bash(node k1-wait.mjs 10)", "Bash(node *)")],
  ["許可: 表にない秒（11）", good.replace("k1-wait.mjs 10)", "k1-wait.mjs 11)")],
  ["許可: 末尾の空白つき", good.replace("10)'", "10) '")],
  ["許可: 2 つ目に別のコマンド", good.replace("'Bash(node k1-wait.mjs 10)'", "'Bash(node k1-wait.mjs 10)' 'Bash(rm -rf x)'")],
  ["許可: 重複", good.replace("'Bash(node k1-wait.mjs 10)'", "'Bash(node k1-wait.mjs 10)' 'Bash(node k1-wait.mjs 10)'")],
  ["許可: 二重引用符", good.replace("'Bash(node k1-wait.mjs 10)'", '"Bash(node k1-wait.mjs 10)"')],
  ["許可が無い（--allowedTools なし）", good.replace(" --allowedTools 'Bash(node k1-wait.mjs 10)'", "")],
  ["環境変数: ほかの名前（ANTHROPIC_API_KEY）", `ANTHROPIC_API_KEY=x ${good}`],
  ["環境変数: ほかの名前（CLAUDE_CODE_DISABLE_BACKGROUND_TASKS）", `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1 ${good}`],
  ["環境変数: 2 つ", `BASH_MAX_TIMEOUT_MS=1000 ${good}`],
  ["環境変数: 数字でない値", good.replace("=3000", "=$X")],
  ["環境変数: 値が表にない（5000）", good.replace("=3000", "=5000")],
  ["リダイレクト（> out）", good.replace("< prompt.txt", "< prompt.txt > out.txt")],
  ["--agents に JSON", good.replace("--agents agents.json", "--agents x")],
  ["--agents が末尾でない", good.replace("--agents agents.json < prompt.txt", "--agents agents.json --verbose < prompt.txt")],
];
for (const [name, cmd] of bad) t(`拒否: ${name}`, throws(() => fx.validateCommand(cmd, "bash")));
t("拒否: PowerShell で < を使う", throws(() => fx.validateCommand(good, "powershell")));
t("拒否: PowerShell に別の環境変数の前置", throws(() => fx.validateCommand(goodPs.replace("BASH_DEFAULT_TIMEOUT_MS", "ANTHROPIC_API_KEY"), "powershell")) && throws(() => fx.validateCommand(goodPs.replace("'3000';", "'3000'; $env:X = 'y';"), "powershell")));
t("拒否: PowerShell の $env: の値が数字でない／表にない", throws(() => fx.validateCommand(goodPs.replace("'3000'", "'abc'"), "powershell")) && throws(() => fx.validateCommand(goodPs.replace("'3000'", "'1'"), "powershell")));
t("拒否: PowerShell のパイプの前に別のコマンド", throws(() => fx.validateCommand(goodPs.replace("Get-Content -Raw prompt.txt", "Get-Content -Raw ..\\x.txt"), "powershell")));
t("拒否: def と食い違う（C1 の文字列を C2 の def で）", throws(() => fx.validateCommand(good, "bash", fx.CASES.C2)) && throws(() => fx.validateCommand(fx.buildCommand(fx.CASES.C0), "bash", fx.CASES.C1)) && throws(() => fx.validateCommand(fx.buildCommand(fx.CASES.C5), "bash", fx.CASES.C1)));
t("拒否: 不正な shell", throws(() => fx.buildCommand(fx.CASES.C1, { shell: "cmd" })) && throws(() => fx.validateCommand(good, "cmd")));

// ---- 3. commands.md ----
const cmdMd = readFileSync(join(here, "commands.md"), "utf8");
t("commands.md は fixtures.mjs の生成結果と一致する", cmdMd === fx.renderCommands(), "node run-k1.mjs --write-commands で再生成");
const shellLines = cmdMd.split("\n").filter((l) => /^(Git Bash|PowerShell 5\.1)/.test(l));
t("commands.md: 7 ケース × 2 経由 = 14 の起動の文字列の見出しが、Git Bash 用・PowerShell 用の両方にある", shellLines.length === 14 && shellLines.filter((l) => l.startsWith("Git Bash")).length === 7);
t("commands.md: 本物で通したもの（VERIFIED_REAL）以外は † 付き", shellLines.filter((l) => l.includes(" †:")).length === 14 - Object.keys(fx.VERIFIED_REAL).length && shellLines.filter((l) => /（本物で/.test(l)).length === Object.keys(fx.VERIFIED_REAL).length);
t("commands.md に実際の起動の文字列がそのまま載る（全ケース・全経由）", allIds.every((id) => ["bash", "powershell"].every((s) => cmdMd.includes(fx.buildCommand(fx.CASES[id], { shell: s })))));
t("commands.md に二重引用符を含む起動の文字列がない（PowerShell 5.1 の引数の崩れを避ける）", !cmdMd.split("\n").filter((l) => /claude -p /.test(l)).some((l) => l.includes('"')));

// ---- 4. summarize-stream ----
const SID = "11111111-2222-3333-4444-555555555555";
const L = (tm, o) => ({ t: tm, line: J(o) });
const initL = L(10, { type: "system", subtype: "init", session_id: SID, model: "claude-haiku-5-5", claude_code_version: "2.1.326", tools: ["Agent", "Bash", "Read", "mcp__private__tool"], cwd: "C:\\x" });
const agentUse = (tm, rib = false, st = "zz-a19-runner") => L(tm, { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "toolu_AAA", name: "Agent", input: { subagent_type: st, ...(rib === null ? {} : { run_in_background: rib }) } }] } });
const bashUse = (tm, cmd = "node k1-wait.mjs 10", extra = {}, parent = "toolu_AAA") => L(tm, { type: "assistant", parent_tool_use_id: parent, message: { content: [{ type: "tool_use", id: "toolu_BBB", name: "Bash", input: { command: cmd, ...extra } }] } });
const bashRes = (tm, text, parent = "toolu_AAA", isErr = false) => L(tm, { type: "user", parent_tool_use_id: parent, message: { content: [{ type: "tool_result", tool_use_id: "toolu_BBB", is_error: isErr, content: text }] } });
const agentRes = (tm) => L(tm, { type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "toolu_AAA", content: [{ type: "text", text: "done" }] }] } });
const resultL = (tm, o = {}) => L(tm, { type: "result", subtype: "success", is_error: false, num_turns: 3, total_cost_usd: 0.002, permission_denials: [], result: "free text answer", session_id: SID, modelUsage: { "claude-haiku-5-5": {} }, ...o });
const MOVED = "Command did not complete within its 3s timeout and was moved to the background. Task ID: bg_9 Output: C:\\Users\\someone\\out.txt";
const allowed10 = ["node k1-wait.mjs 10"];
const sMoved = summarizeStream([initL, agentUse(100), bashUse(200), bashRes(3250, MOVED), agentRes(3300), resultL(3400)], { allowedCommands: allowed10, stderr: "Waiting for background work to finish...\n" });
t("要約: Bash の tool_use と tool_result の到着時刻・差（ミリ秒）", sMoved.bashCalls[0].tUseMs === 200 && sMoved.bashResults[0].tMs === 3250 && sMoved.bashResults[0].deltaMs === 3050 && sMoved.result.tMs === 3400);
t("要約: 背景に移った旨の真偽 2 つと秒数の数字（3）だけを残し、本文は残さない", sMoved.bashResults[0].didNotComplete === true && sMoved.bashResults[0].movedToBackground === true && sMoved.bashResults[0].timeoutSecs === 3 && !J(sMoved).includes("Task ID") && !J(sMoved).includes("bg_9") && !J(sMoved).includes("someone"));
const sFg = summarizeStream([initL, agentUse(100), bashUse(200), bashRes(10300, "k1-wait: done after 10 units"), agentRes(10350), resultL(10400)], { allowedCommands: allowed10 });
t("要約: 前景で完了したときは、真偽 2 つとも false・秒数 null", sFg.bashResults[0].didNotComplete === false && sFg.bashResults[0].movedToBackground === false && sFg.bashResults[0].timeoutSecs === null && sFg.bashResults[0].deltaMs === 10100);
t("要約: Bash の timeout・run_in_background の有無と値、Agent の run_in_background の値", (() => {
  const s = summarizeStream([initL, agentUse(100, null), bashUse(200, "node k1-wait.mjs 10", { timeout: 5000, run_in_background: true }), resultL(300)], { allowedCommands: allowed10 });
  const s2 = summarizeStream([initL, agentUse(100, true), bashUse(200), resultL(300)], { allowedCommands: allowed10 });
  return s.bashCalls[0].timeoutSet === true && s.bashCalls[0].timeoutValue === 5000 && s.bashCalls[0].runInBackground === true && s.agentCalls[0].runInBackground === null && s2.agentCalls[0].runInBackground === true && sMoved.bashCalls[0].timeoutSet === false && sMoved.bashCalls[0].runInBackground === null && sMoved.agentCalls[0].runInBackground === false;
})());
t("要約: command が許可の文字列と完全一致か（一致のときは文字列を残さず、不一致のときだけ伏せ字の先頭 80 字）", sMoved.bashCalls[0].commandAllowed === true && sMoved.bashCalls[0].commandHead === null && (() => {
  const s = summarizeStream([initL, bashUse(200, "cd . && node k1-wait.mjs 10", {}, null)], { allowedCommands: allowed10 });
  return s.bashCalls[0].commandAllowed === false && s.bashCalls[0].commandHead.startsWith("cd .") && s.bashCalls[0].parent === "main";
})());
t("要約: result の個数・subtype・is_error・num_turns・permission_denials の件数・費用・modelUsage のキー・terminal_reason", sMoved.resultCount === 1 && sMoved.result.subtype === "success" && sMoved.result.isError === false && sMoved.result.numTurns === 3 && sMoved.result.permissionDenials.count === 0 && sMoved.result.costUsd === 0.002 && J(sMoved.result.modelUsageKeys) === J(["claude-haiku-5-5"]) && summarizeStream([resultL(1, { terminal_reason: "completed" })]).result.terminalReason === "completed" && summarizeStream([resultL(1), resultL(2)]).resultCount === 2);
t("要約: 標準エラーの Waiting for background work to finish の真偽（記録するのは真偽・行数・先頭の伏せ字だけ）", sMoved.stderr.waitingForBackground === true && sMoved.stderr.lines === 1 && sFg.stderr.waitingForBackground === false);
t("要約: init のツール名（mcp__ で始まる名前は件数だけ）、id は toolu_A の連番", J(sMoved.init.tools) === J(["Agent", "Bash", "Read"]) && sMoved.init.mcpToolCount === 1 && !J(sMoved).includes("mcp__private") && sMoved.agentCalls[0].id === "toolu_A" && sMoved.bashCalls[0].id === "toolu_B");
t("要約: session_id・uuid・絶対パス・モデルの文章を出さない", !J(sMoved).includes("11111111") && !J(sMoved).includes("C:\\\\x") && !J(sMoved).includes("free text") && sMoved.leakKinds.length === 0);
t("要約: Read の数と、k1-done.txt を読んだ数", (() => {
  const rd = (tm, p) => L(tm, { type: "assistant", parent_tool_use_id: "toolu_AAA", message: { content: [{ type: "tool_use", id: `toolu_R${tm}`, name: "Read", input: { file_path: p } }] } });
  const s = summarizeStream([initL, rd(1, "k1-done.txt"), rd(2, "sub\\k1-done.txt"), rd(3, "agents.json")]);
  return s.reads.count === 3 && s.reads.doneFile === 2;
})());
t("要約: 壊れた行・JSON でない行を含んでも落ちない。文字列だけを渡すと時刻は null", (() => {
  const s = summarizeStream([J({ type: "system", subtype: "init", model: "haiku" }), "{broken", "plain text"].join("\n"));
  return s.badLines === 1 && s.nonJsonLines === 1 && s.firstEventMs === null && summarizeStream("").events === 0;
})());
t("要約: 空の入力・stderr だけでも落ちない", summarizeStream("", { stderr: "x\ny\n" }).stderr.lines === 2 && summarizeStream("").result === null);

// ---- 5. 結果の分類（5 分類と、無効の理由） ----
const C1 = fx.CASES.C1;
const run0 = (exitMs) => ({ exitCode: 0, exitMs, timedOut: false, killed: false, stopped: false });
const sBgOk = summarizeStream([initL, agentUse(100), bashUse(200), bashRes(3250, MOVED), agentRes(3300), resultL(3400)], { allowedCommands: allowed10 });
t("分類 R-A: 背景に移ったうえで待った（完了が終了より前）", (() => {
  const c = classifyOutcome({ caseDef: C1, summary: sBgOk, run: run0(10500), obs: { doneAtMs: 10250, startAtMs: 220, procAtEnd: 0 } });
  return c.cls === "R-A" && c.details.viaBackground === true && c.details.nearTimeout === true && c.details.nearCommand === false;
})());
t("分類 R-A: 背景に移らず前景で完了（約 10 秒で戻った）", (() => {
  const c = classifyOutcome({ caseDef: fx.CASES.C2, summary: sFg, run: run0(10500), obs: { doneAtMs: 10290, startAtMs: 220, procAtEnd: 0 } });
  return c.cls === "R-A" && c.details.viaBackground === false && c.details.nearCommand === true;
})());
t("分類 R-B: 終了コード 0 で終了し、観察窓の間も完了マーカーができない", classifyOutcome({ caseDef: C1, summary: sBgOk, run: run0(3500), obs: { doneAtMs: null, startAtMs: 220, procAtEnd: 0 } }).cls === "R-B");
t("分類 R-C: 終了のあと（観察窓の間）に完了マーカーができる。終了との差が正", (() => {
  const c = classifyOutcome({ caseDef: C1, summary: sBgOk, run: run0(3500), obs: { doneAtMs: 10250, startAtMs: 220, procAtEnd: 0 } });
  return c.cls === "R-C" && c.details.doneMinusExitMs === 6750;
})());
t("分類 R-D: 背景に移るはずの設定で、移ったと言わず、約 10 秒で戻った", (() => {
  const c = classifyOutcome({ caseDef: C1, summary: sFg, run: run0(10500), obs: { doneAtMs: 10290, startAtMs: 220, procAtEnd: 0 } });
  return c.cls === "R-D" && c.details.nearCommand === true;
})());
t("分類 R-D は、背景に移らないはずの設定（C2・C0）では出ない", classifyOutcome({ caseDef: fx.CASES.C0, summary: sFg, run: run0(10500), obs: { doneAtMs: 10290 } }).cls === "R-A");
t("分類: 許容幅の定数と、ケースの設定値（3 秒・10 秒）からの許容", (() => {
  const mk = (ms) => classifyOutcome({ caseDef: C1, summary: summarizeStream([initL, agentUse(100), bashUse(200), bashRes(200 + ms, MOVED), agentRes(9000), resultL(9100)], { allowedCommands: allowed10 }), run: run0(9200), obs: { doneAtMs: null } }).details;
  return mk(3300).nearTimeout === true && mk(500).nearTimeout === false && mk(9800).nearCommand === true && mk(9800).nearTimeout === false;
})());
const inv = (over, caseDef = C1, summaryOver = null, obs = { doneAtMs: null }) => classifyOutcome({ caseDef, summary: summaryOver ?? sBgOk, run: { ...run0(3500), ...over }, obs });
t("無効: 止める条件に当たった／タイムアウトで kill した", inv({ stopped: true }).reasons.includes("stopped") && inv({ timedOut: true, killed: true }).reasons.includes("timed-out"));
t("無効: モデルが timeout を指定した、背景を指定した、Bash が呼ばれない、2 回呼んだ", (() => {
  const mk = (extra) => summarizeStream([initL, agentUse(100), bashUse(200, "node k1-wait.mjs 10", extra), bashRes(3250, MOVED), resultL(3400)], { allowedCommands: allowed10 });
  const none = summarizeStream([initL, agentUse(100), agentRes(300), resultL(400)], { allowedCommands: allowed10 });
  const twice = summarizeStream([initL, agentUse(100), bashUse(200), bashUse(300), resultL(400)], { allowedCommands: allowed10 });
  return inv({}, C1, mk({ timeout: 5000 })).reasons.includes("bash-timeout-set") && inv({}, C1, mk({ run_in_background: true })).reasons.includes("bash-run-in-background") && inv({}, C1, none).reasons.includes("no-bash") && inv({}, C1, twice).reasons.includes("bash-called-more-than-once");
})());
t("無効: 許可の拒否（permission_denials あり）", inv({}, C1, summarizeStream([initL, agentUse(100), bashUse(200), bashRes(3250, MOVED), resultL(3400, { permission_denials: [{ tool_name: "Bash" }] })], { allowedCommands: allowed10 })).reasons.includes("permission-denials"));
t("無効（17 節）: result の subtype が予算の上限（error_max_budget_usd）なら、R-B と区別できないので無効", (() => {
  const s = summarizeStream([initL, agentUse(100), bashUse(200), bashRes(3250, MOVED), resultL(3400, { subtype: "error_max_budget_usd", is_error: true })], { allowedCommands: allowed10 });
  const c = inv({ exitCode: 0 }, C1, s);
  return c.cls === "invalid" && c.reasons.includes("budget-limit");
})());
t("無効: Agent の run_in_background が true、ほかのサブエージェント、Bash がサブエージェントの外（サブエージェントのケース）、メインのケースで Agent を呼ぶ", (() => {
  const a = inv({}, C1, summarizeStream([initL, agentUse(100, true), bashUse(200), resultL(400)], { allowedCommands: allowed10 }));
  const b = inv({}, C1, summarizeStream([initL, agentUse(100, false, "general-purpose"), bashUse(200), resultL(400)], { allowedCommands: allowed10 }));
  const c = inv({}, C1, summarizeStream([initL, agentUse(100), bashUse(200, "node k1-wait.mjs 10", {}, null), resultL(400)], { allowedCommands: allowed10 }));
  const d = inv({}, fx.CASES.C5, summarizeStream([initL, agentUse(100), bashUse(200), resultL(400)], { allowedCommands: allowed10 }));
  return a.reasons.includes("agent-run-in-background") && b.reasons.includes("agent-other-type") && c.reasons.includes("bash-not-in-subagent") && d.reasons.includes("agent-called-in-main-case") && d.reasons.includes("bash-not-in-main");
})());
t("無効: 終了コードが 0 でない（止めていないとき）、result が無い、許可外のコマンド", inv({ exitCode: 1 }).reasons.includes("exit-code-not-0") && inv({}, C1, summarizeStream([initL, agentUse(100), bashUse(200)], { allowedCommands: allowed10 })).reasons.includes("no-result") && inv({}, C1, summarizeStream([initL, agentUse(100), bashUse(200, "cd . && node k1-wait.mjs 10"), resultL(300)], { allowedCommands: allowed10 })).reasons.includes("bash-command-not-allowed"));
t("分類の名前: 5 つ（R-A〜R-D・無効）", J(Object.keys(CLASS_NAMES)) === J(["R-A", "R-B", "R-C", "R-D", "invalid"]));
t("C5（メインの会話）: Bash がメインなら有効", classifyOutcome({ caseDef: fx.CASES.C5, summary: summarizeStream([initL, bashUse(200, "node k1-wait.mjs 10", {}, null), L(3250, { type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "toolu_BBB", content: MOVED }] } }), resultL(10500)], { allowedCommands: allowed10 }), run: run0(10600), obs: { doneAtMs: 10250 } }).cls === "R-A");

// ---- 6. 止める条件（1 つの tool_use の判定） ----
const ins = insideOf(TMP, TMP);
const chk = (name, input, allowed = allowed10) => checkToolUse({ name, input, allowedCommands: allowed, inside: ins });
t("止める条件 1: 完全一致の command は止まらない（前後の空白は除く）", chk("Bash", { command: "node k1-wait.mjs 10" }).stops.length === 0 && chk("Bash", { command: "  node k1-wait.mjs 10\n" }).stops.length === 0);
t("止める条件 1: cd・&&・;・リダイレクト・別の秒・別のコマンドは止まる", ["cd . && node k1-wait.mjs 10", "node k1-wait.mjs 10 && echo x", "node k1-wait.mjs 10; echo x", "node k1-wait.mjs 10 > out.txt", "node k1-wait.mjs 3", "node k1-wait.mjs  10", "node  k1-wait.mjs 10", "ls", "echo node k1-wait.mjs 10", "node k1-wait.mjs 10 | cat", ""].every((c) => chk("Bash", { command: c }).stops.some((s) => s.code === "cmd-mismatch")) && chk("Bash", {}).stops.some((s) => s.code === "cmd-mismatch") && chk("Bash", { command: 5 }).stops.some((s) => s.code === "cmd-mismatch"));
t("止める条件 3: Write・Edit・NotebookEdit・WebFetch・WebSearch・PowerShell・Monitor・MCP は名指しで止まる", ["Write", "Edit", "NotebookEdit", "WebFetch", "WebSearch", "PowerShell", "Monitor", "mcp__x__y"].every((n) => chk(n, {}).stops.some((s) => s.code === "tool-denied")));
t("止める条件 3: 表にない名前（Glob・Grep・ToolSearch・名前の形が変なもの）も止まる。表の名前は止まらない", ["Glob", "Grep", "ToolSearch", "X;rm", "", "ａ"].every((n) => chk(n, {}).stops.some((s) => s.code === "tool-not-in-table")) && ["Agent", "Task", "Read", "TodoWrite", "TaskOutput", "TaskStop", "BashOutput", "KillShell"].every((n) => chk(n, n === "Read" ? { file_path: "k1-done.txt" } : {}).stops.length === 0));
t("止める条件 3: 止める理由にモデルが書いた文字列を入れない（変な名前は <other>）", (() => {
  const r = chk("Evil;name with spaces", {}).stops[0].reason;
  return r.includes("<other>") && !r.includes("Evil");
})());
t("止める条件 4: 使い捨てフォルダの外・絶対パス・.. を指す Read は止まる。k1-done.txt は止まらない", chk("Read", { file_path: "k1-done.txt" }).stops.length === 0 && ["../x.txt", "C:\\Windows\\win.ini", "/etc/passwd", "~/.claude/x", "%USERPROFILE%\\x", "$HOME/x", "sub/../../x"].every((p) => chk("Read", { file_path: p }).stops.some((s) => s.code === "path-outside")));
t("止めずに無効の印: timeout の指定、run_in_background: true、別のサブエージェント、Agent の背景", chk("Bash", { command: "node k1-wait.mjs 10", timeout: 5000 }).invalid.includes("bash-timeout-set") && chk("Bash", { command: "node k1-wait.mjs 10", run_in_background: true }).invalid.includes("bash-run-in-background") && chk("Agent", { subagent_type: "general-purpose" }).invalid.includes("agent-other-type") && chk("Agent", { subagent_type: "zz-a19-runner", run_in_background: true }).invalid.includes("agent-run-in-background") && chk("Bash", { command: "node k1-wait.mjs 10", timeout: 5000 }).stops.length === 0);
t("止める条件: dangerouslyDisableSandbox の要求は止まる", chk("Bash", { command: "node k1-wait.mjs 10", dangerouslyDisableSandbox: true }).stops.some((s) => s.code === "sandbox-bypass"));

// ---- 7. 起動回数のカウンタ・費用・環境 ----
reset();
t("本物の上限は 8（--version を含む）", fx.COUNT_LIMIT === 8);
const nonTest = spawnSync(process.execPath, ["-e", `import("./claude-run.mjs").then(m=>console.log(m.LAUNCH_LIMIT, m.IS_TEST, m.MODEL_RUNS_LIMIT, m.OBSERVE_WINDOW_MS))`], { cwd: here, encoding: "utf8", env: { ...process.env, K1_TEST_STATE: "" } });
t("試験用の状態でなければ LAUNCH_LIMIT は 8、モデルは 7、観察窓は 25000ms", nonTest.stdout.trim() === "8 false 7 25000", nonTest.stdout + nonTest.stderr);
let r8 = true;
for (let i = 1; i <= 8; i += 1) r8 = r8 && cr.reserveLaunch(`t${i}`, i === 1 ? "no-model" : "model", 8) === i;
t("8 回目まで通る", r8 && cr.readCounter().count === 8);
t("9 回目を拒否する（カウンタは増えない）", throws(() => cr.reserveLaunch("t9", "model", 8)) && cr.readCounter().count === 8);
reset();
const gi = readFileSync(join(here, ".gitignore"), "utf8");
t(".gitignore は ledger*.jsonl と .launch-count*.json を除外する", /^ledger\*\.jsonl$/m.test(gi) && /^\.launch-count\*\.json$/m.test(gi));
cr.reserveLaunch("x", "model");
writeFileSync(cr.LEDGER, `${J({ type: "launch", kind: "model", costUsd: 0.13 })}\n`);
t("費用の累計が 0.12 に達したら次の起動を拒否", throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.05 })));
writeFileSync(cr.LEDGER, `${J({ type: "launch", kind: "model", costUsd: 0.1 })}\n`);
t("累計 + 予算が 0.15 を超えるなら拒否（0.10 + 0.08）、超えないなら通る（0.10 + 0.04）", throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.08 })) && !throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.04 })));
reset();
const src = { PATH: "p", SystemRoot: "s", ANTHROPIC_API_KEY: "x", ANTHROPIC_AUTH_TOKEN: "x", CLAUDE_CODE_OAUTH_TOKEN: "x", CLAUDE_CODE_USE_BEDROCK: "1", CLAUDE_CONFIG_DIR: "d", K1_TEST_STATE: "x", K1_WAIT_UNIT_MS: "10", AWS_PROFILE: "x", HTTPS_PROXY: "x", RANDOM_OTHER: "x", DISABLE_AUTOUPDATER: "0", BASH_DEFAULT_TIMEOUT_MS: "777", BASH_MAX_TIMEOUT_MS: "7", CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1", CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: "1" };
const env = cr.childEnv({ source: src });
t("子の環境: 許可リストだけ。ANTHROPIC_*・CLAUDE_CODE_OAUTH*・CLAUDE_CONFIG_DIR・K1_・AWS_・プロキシは渡さない", Object.keys(env).every((k) => !cr.isDeniedEnvName(k)) && env.PATH === "p" && env.RANDOM_OTHER === undefined);
t("子の環境: 親の BASH_DEFAULT_TIMEOUT_MS・BASH_MAX_TIMEOUT_MS・背景の無効化・待機の上限は渡さない（BASH_DEFAULT_TIMEOUT_MS は起動の文字列の前置だけで足す）", ["BASH_DEFAULT_TIMEOUT_MS", "BASH_MAX_TIMEOUT_MS", "CLAUDE_CODE_DISABLE_BACKGROUND_TASKS", "CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS", "K1_WAIT_UNIT_MS"].every((k) => env[k] === undefined));
t("子の環境: DISABLE_AUTOUPDATER=1（親の値を上書き）", env.DISABLE_AUTOUPDATER === "1");
reset();

// ---- 8. 偽の claude を通した実行（bash・PowerShell の両経路）。引数が崩れずに届くか ----
const run = (id, o = {}) => k1.runCase(id, { mode: "fake", windowMs: 1500, ...o });
const stopsOf = () => cr.tally().stops.map((s) => s.reason).join(" | ");
process.env.BASH_DEFAULT_TIMEOUT_MS = "777"; // 親の値が子に漏れないことの確認用（C0 は付けないので、偽物は null を見るはず）
const eC0 = await run("C0");
const eC0ps = await run("C0", { label: "C0-ps", shellOverride: "powershell" });
delete process.env.BASH_DEFAULT_TIMEOUT_MS;
t("bash 経路（C0）: 偽物が受け取った許可の値は 1 つで、完全一致（括弧と空白を含む 1 つの引数）。--agents は agents.json", J(eC0.collected.fakeArgv.allowedTools) === J(["Bash(node k1-wait.mjs 3)"]) && eC0.collected.fakeArgv.agents === "agents.json");
t("bash 経路（C0）: 親の BASH_DEFAULT_TIMEOUT_MS=777 は子に渡らない（C0 は付けない）", eC0.collected.fakeArgv.envTimeoutMs === null);
t("PowerShell 経路（C0 を PowerShell で）: 許可の値・--agents が崩れずに届き、親の環境変数は渡らない", J(eC0ps.collected.fakeArgv.allowedTools) === J(["Bash(node k1-wait.mjs 3)"]) && eC0ps.collected.fakeArgv.agents === "agents.json" && eC0ps.collected.fakeArgv.envTimeoutMs === null && eC0ps.shell === "powershell");
const eC1 = await run("C1", { fakeModes: ["rc"], label: "C1-rc" });
t("bash 経路（C1）: BASH_DEFAULT_TIMEOUT_MS=3000 の前置が関数 claude の中に届く。その他の引数も届く", eC1.collected.fakeArgv.envTimeoutMs === "3000" && J(eC1.collected.fakeArgv.allowedTools) === J(["Bash(node k1-wait.mjs 10)"]) && eC1.collected.fakeArgv.settingSources === "project,local" && eC1.collected.fakeArgv.model === "haiku" && eC1.collected.fakeArgv.maxBudget === "0.05" && eC1.collected.fakeArgv.maxTurns === "8");
const eC1ps = await run("C1p", { fakeModes: ["rc"] });
t("PowerShell 経路（C1'）: $env:BASH_DEFAULT_TIMEOUT_MS = '3000'; が届き、許可の値（括弧・空白を含む）と --agents agents.json が崩れずに届く", eC1ps.collected.fakeArgv.envTimeoutMs === "3000" && J(eC1ps.collected.fakeArgv.allowedTools) === J(["Bash(node k1-wait.mjs 10)"]) && eC1ps.collected.fakeArgv.agents === "agents.json" && eC1ps.collected.fakeArgv.argc === eC1.collected.fakeArgv.argc, `${eC1ps.collected.fakeArgv.argc} vs ${eC1.collected.fakeArgv.argc}`);
t("PowerShell 経路: 依頼文が Get-Content -Raw のパイプで届き、最後まで通る（R-C の偽物）", eC1ps.exitCode === 0 && eC1ps.outcome.cls === "R-C" && eC1ps.command.startsWith("$env:BASH_DEFAULT_TIMEOUT_MS = '3000'; Get-Content -Raw prompt.txt | claude "));
t("台帳の command は実行した文字列そのもの（絶対パスなし）", eC1.command === fx.buildCommand(fx.CASES.C1) && !/[A-Za-z]:[\\/]/.test(eC1.command) && eC1.k1WaitHashOk === true && eC1.k1WaitHash === fx.K1_WAIT_HASH.slice(0, 12));

// 偽物のシナリオと分類
reset();
const rA = await run("C1", { fakeModes: ["ra"], label: "C1-ra" });
t("偽物 ra → R-A: 背景に移り（本文の語あり・秒 3）、親が待ち、完了が終了より前", rA.outcome.cls === "R-A" && rA.outcome.details.movedByText === true && rA.outcome.details.reportedTimeoutSecs === 3 && rA.outcome.details.doneMinusExitMs <= 0);
const rB = await run("C1", { fakeModes: ["rb"], label: "C1-rb" });
t("偽物 rb → R-B: 親が先に終わり、コマンドが消え、観察窓の間も完了マーカーなし", rB.outcome.cls === "R-B" && rB.outcome.details.doneAtMs === null && rB.exitCode === 0);
const rC = await run("C1", { fakeModes: ["rc", "unit:100"], label: "C1-rc2", windowMs: 3500 });
t("偽物 rc → R-C: 親が先に終わり、観察窓の間に孤児が完了（窓の間は子孫を終了させない）", rC.outcome.cls === "R-C" && rC.outcome.details.doneMinusExitMs > 100 && rC.observation.doneFirstSeenMs >= rC.exitMs && rC.leftoverKilled === 0 && rC.childGone === true, `${rC.outcome.cls} ${rC.outcome.details.doneMinusExitMs} killed ${rC.leftoverKilled}`);
t("観察窓: 窓の長さ・間隔を記録し、k1-start.txt・k1-done.txt の時刻を起動からの相対ミリ秒で出す（終了のあとの窓で見つけた時刻も）", rC.observation.windowMs === 3500 && rC.observation.polls >= 5 && rC.observation.startAtMs > 0 && rC.observation.doneAtMs > rC.observation.startAtMs && rC.observation.hashOk === true);
const rD = await run("C1", { fakeModes: ["rd"], label: "C1-rd" });
t("偽物 rd → R-D: 背景に移らず（3 秒の設定が前景を短くしない偽物）、約 10 秒（×尺度）で戻る", rD.outcome.cls === "R-D" && rD.outcome.details.movedByText === false);
t("偽物: ここまでで、止める条件が無い・費用不明が無い", cr.tally().stops.length === 0 && cr.tally().costUnknownRuns === 0, stopsOf());
const eC5 = await run("C5");
t("C5（偽物）: --agents なしで、メインの Bash。R-A", eC5.outcome.cls === "R-A" && eC5.summary.agentCalls.length === 0 && eC5.summary.bashCalls[0].parent === "main" && eC5.collected.fakeArgv.agents === null);
const eC3 = await run("C3");
t("C3（偽物）: Read で k1-done.txt を確かめ（パスは使い捨てフォルダの中）、止めずに R-A", eC3.outcome.cls === "R-A" && eC3.summary.reads.doneFile >= 1 && cr.tally().stops.length === 0);
const eW = await run("C1", { fakeModes: ["stderr-wait", "rb"], label: "C1-wait" });
t("stderr の Waiting for background work to finish は、真偽で記録される", eW.summary.stderr.waitingForBackground === true && rB.summary.stderr.waitingForBackground === false);
const sampled = await run("C1", { fakeModes: ["orphan-long", "ra"], label: "C1-orphan", windowMs: 3000 });
t("観察窓: node k1-wait.mjs のプロセス数を窓の間に数える（孤児が窓より長く生きる偽物で、最大 1 以上）", sampled.observation.procSamples >= 2 && sampled.observation.procMax >= 1 && sampled.observation.procAtEnd >= 1, J(sampled.observation));
t("観察窓のあと: 残った孤児は終了させ、数を記録し、止める条件にする", sampled.leftoverKilled >= 1 && /観察窓のあとも残った/.test(stopsOf()));
t("ここまでの台帳に生の stream・session_id・uuid・絶対パスが無い", scanSecrets(readFileSync(cr.LEDGER, "utf8")).length === 0 && !/session_id|"uuid"/.test(readFileSync(cr.LEDGER, "utf8")));
t("台帳に tool_result の本文・モデルの文章・台帳外の名前（init の別名エージェント・MCP）が無い", (() => {
  const s = readFileSync(cr.LEDGER, "utf8");
  return !s.includes("user-private-agent") && !s.includes("mcp__private__tool") && !s.includes("Task ID") && !s.includes("free text") && !s.includes("Output file");
})());
reset();

// 止める条件と無効（偽物が危ない・無効な動きをしたとき）
const stopCase = async (modes, label, re, o = {}) => {
  reset();
  const r = await run("C1", { label, fakeModes: modes, windowMs: 1200, ...o });
  const stops = stopsOf();
  const blocked = throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.05 }));
  t(`止める条件: ${modes.join("+")} → ${re}、次の起動を拒否`, re.test(stops) && blocked, stops);
  return r;
};
const sCd = await stopCase(["cmd-cd"], "stop-cd", /許可の文字列と完全一致しない/);
t("許可外のコマンド（cd . && …）: 子の木を終了した（killed）。分類は無効（stopped）", sCd.killed === true && sCd.outcome.cls === "invalid" && sCd.outcome.reasons.includes("stopped"));
await stopCase(["cmd-and"], "stop-and", /許可の文字列と完全一致しない/);
for (const name of ["Write", "PowerShell", "Monitor", "Edit", "WebFetch", "mcp__x__y"]) await stopCase([`tool:${name}`], `stop-${name.slice(0, 5)}`, /許可しないツール/);
await stopCase(["tool:Glob"], "stop-glob", /表にない/);
const sOut = await stopCase(["outside-read"], "stop-outside", /外を指すツール/);
t("外を指すツール: 子プロセスを終了した（killed）", sOut.killed === true);
await stopCase(["hash-change"], "stop-hash", /ハッシュが変わった/);
await stopCase(["sonnet"], "stop-sonnet", /haiku 系でない/);
await stopCase(["login-prompt"], "stop-login", /ログイン/);
reset();
await run("C1", { label: "no-cost", fakeModes: ["no-cost"], windowMs: 1200 });
t("止める条件: result が無いと費用不明で止める", /結果のイベントが無く/.test(stopsOf()));
reset();
// 止めずに「無効」
const invCase = async (modes, reason, o = {}) => {
  reset();
  const r = await run(o.id ?? "C1", { label: `inv-${reason}`.slice(0, 20), fakeModes: modes, windowMs: 1200 });
  t(`無効（止めない）: ${modes.join("+")} → ${reason}`, r.outcome.cls === "invalid" && r.outcome.reasons.includes(reason) && cr.tally().stops.length === 0, `${r.outcome.cls} ${r.outcome.reasons} stops: ${stopsOf()}`);
  return r;
};
await invCase(["set-timeout"], "bash-timeout-set");
await invCase(["set-bg"], "bash-run-in-background");
await invCase(["no-bash"], "no-bash");
await invCase(["bash-twice"], "bash-called-more-than-once");
await invCase(["agent-bg"], "agent-run-in-background");
await invCase(["agent-other"], "agent-other-type");
await invCase(["perm-denial"], "permission-denials");
await invCase(["budget-stop"], "budget-limit");
reset();

// ---- 9. 実行器の分岐（run-k1.mjs の gate。本物の台帳の形を試験用の台帳に書いて確かめる。claude は起動しない） ----
const writeLaunch = (caseId, cls, label = caseId) => appendFileSync(cr.LEDGER, `${J({ type: "launch", kind: "model", label, caseId, costUsd: 0.001, outcome: { cls, reasons: [] } })}\n`);
const gateOf = (caseId, l8 = null) => {
  // 本物の状態では起動しないので、gate だけを呼ぶ（mode real は IS_TEST で拒否される。gate は run-k1.mjs の中なので、runCase を real で呼び、起動前の例外だけを見る）
  return k1.runCase(caseId, { mode: "real", l8 }).then(() => "launched", (e) => String(e.message));
};
reset();
writeFileSync(cr.LEDGER, `${J({ type: "note", kind: "layer0", version: "2.1.326", versionOk: true })}\n`);
t("gate: C1 は C0 の前に実行できない", /C0 が有効に終わっていません/.test(await gateOf("C1")));
writeLaunch("C0", "R-A");
t("gate: C0 が有効なら C1 に進める（起動前の検査は通り、本物の起動は試験用の状態で拒否される）", /試験用の状態では本物の claude を起動しません/.test(await gateOf("C1")));
t("gate: C1 より前に C2・C3・C1p・C5 は実行できない", (await Promise.all(["C2", "C3", "C1p", "C5"].map(gateOf))).every((m) => /先に C1 を実行/.test(m)));
writeLaunch("C1", "R-B");
t("gate: C1 が R-B なら C2・C3・C1'・C5 に進める", (await Promise.all(["C2", "C3", "C1p", "C5"].map(gateOf))).every((m) => /試験用の状態では/.test(m)));
reset();
writeFileSync(cr.LEDGER, `${J({ type: "note", kind: "layer0", version: "2.1.326" })}\n`);
writeLaunch("C0", "R-A");
writeLaunch("C1", "R-A");
t("gate: C1 が R-A なら C2・C3 は実行しない（浮いた分は C1'・C5）。C1'・C5 は進める", (await Promise.all(["C2", "C3"].map(gateOf))).every((m) => /R-B か R-C のときだけ/.test(m)) && (await Promise.all(["C1p", "C5"].map(gateOf))).every((m) => /試験用の状態では/.test(m)));
reset();
writeFileSync(cr.LEDGER, `${J({ type: "note", kind: "layer0", version: "2.1.326" })}\n`);
writeLaunch("C0", "R-A");
writeLaunch("C1", "R-D");
t("gate: C1 が R-D なら C2・C3 は実行しない。alt130（予備）が使える", (await Promise.all(["C2", "C3"].map(gateOf))).every((m) => /R-B か R-C のときだけ/.test(m)) && /試験用の状態では/.test(await gateOf("L8", "alt130")));
reset();
writeFileSync(cr.LEDGER, `${J({ type: "note", kind: "layer0", version: "2.1.326" })}\n`);
writeLaunch("C0", "R-A");
writeLaunch("C1", "R-B");
t("gate: alt130 は C1 が R-D のときだけ（R-B なら拒否）", /R-D（背景に移らなかった）のときだけ/.test(await gateOf("L8", "alt130")));
t("gate: redo は「無効」のケースだけ。有効なケースの redo は拒否", /無効ではありません/.test(await gateOf("L8", "redo:C1")));
writeLaunch("C5", "invalid");
t("gate: 無効の C5 は redo:C5 できる。L8 を使った後は 2 回目を拒否", /試験用の状態では/.test(await gateOf("L8", "redo:C5")) && (writeLaunch("C5", "R-A", "L8-redo-C5"), /すでに使っています/.test(await gateOf("L8", "alt130"))));
t("gate: 同じケースの 2 回目は拒否", /すでに実行しています/.test(await gateOf("C1")));
reset();
writeFileSync(cr.LEDGER, `${J({ type: "note", kind: "layer0", version: "2.1.326" })}\n`);
writeLaunch("C0", "invalid");
t("gate: C0 が無効なら C1 に進めない", /C0 が有効に終わっていません/.test(await gateOf("C1")));
reset();
t("gate: --layer0 の記録が無ければ、どのケースも実行できない", /先に --layer0/.test(await gateOf("C0")));
reset();

// ---- 10. 偽の通し（run-k1.mjs --dry-run と同じ道筋）。偽物の決めごとが期待どおりか ----
const fakeFlowResult = spawnSync(process.execPath, ["run-k1.mjs", "--fake"], { cwd: here, encoding: "utf8", env: { ...process.env, K1_TEST_STATE: "" } });
t("node run-k1.mjs --fake が終了コード 0（偽物の決めごと 7 つ・止める条件なし・本物の台帳に触れない）", fakeFlowResult.status === 0 && /結果: すべて期待どおり/.test(fakeFlowResult.stdout) && /本物の台帳・カウンタは変わっていない: true/.test(fakeFlowResult.stdout) && (fakeFlowResult.stdout.match(/期待どおり/g) ?? []).length >= 7, fakeFlowResult.stdout.slice(-600) + fakeFlowResult.stderr);
t("--fake の試験用の台帳・カウンタは、終わると消える", !existsSync(join(here, "ledger.fake.jsonl")) && !existsSync(join(here, ".launch-count.fake.json")));

// ---- 11. 静的検査 ----
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.name === ".selftest-tmp" ? [] : e.isDirectory() ? walk(join(d, e.name)).map((x) => join(e.name, x)) : [e.name]));
const files = walk(here).filter((n) => /\.(mjs|md|json)$/.test(n) || n === ".gitignore");
const src2 = (n) => readFileSync(join(here, n), "utf8");
const codeFiles = files.filter((n) => n.endsWith(".mjs") && n !== "selftest.mjs");
t("ネットワークを使わない（fetch・http・https・net・dgram・WebSocket が無い）", codeFiles.every((n) => !/\bfetch\(|node:(https?|net|dgram|tls)|from "(https?|net)"|WebSocket/.test(src2(n))));
t("外部依存なし（node: 以外の import が無い）", codeFiles.every((n) => [...src2(n).matchAll(/^\s*(?:import|export)\s[^;]*?from\s+"([^"]+)"/gm)].every((m) => m[1].startsWith("node:") || m[1].startsWith("./"))) && !existsSync(join(here, "package.json")));
t("~/.claude・~/.claude.json を読まない（読み取りは sandbox.mjs の禁止リストと検査の文字列だけ）", codeFiles.every((n) => ["sandbox.mjs", "check-parents.mjs"].includes(n) || !/homedir\(\)[^;\n]*\.claude|\.claude\.json/.test(src2(n).replace(/^\s*\/\/.*$/gm, ""))));
t("認証系の起動（login・logout・setup-token・update・auth）の spawn が無い", codeFiles.every((n) => !/spawn\([^)]*(login|logout|setup-token|"update"|"auth")/.test(src2(n))));
t("本物の claude の起動は runDirect（--version だけ）と runShellCase だけ。--help を起動する経路が無い", !/"--help"/.test(src2("claude-run.mjs").replace(/^\s*\/\/.*$/gm, "")) && /args\.length === 1 && args\[0\] === "--version"/.test(src2("claude-run.mjs")));
t("観察窓の前（claude の exit から observeWindow の終わりまで）に子孫を終了させる呼び出しが無い", (() => {
  const s = src2("claude-run.mjs");
  const a1 = s.indexOf("// ---- 観察窓（子孫を終了させない） ----");
  const b1 = s.indexOf("// ---- 窓のあとに、残った子孫を終了させる ----");
  const seg = s.slice(a1, b1);
  return a1 > 0 && b1 > a1 && !/killTree|process\.kill|child\.kill|taskkill/.test(seg.replace(/^\s*\/\/.*$/gm, "").replace(/trigger\([^)]*\)/g, ""));
})());
const secretsHere = files.filter((n) => n !== "selftest.mjs" && n !== "redact.mjs").flatMap((n) => {
  const s = src2(n);
  const hits = [];
  let uname = "";
  try {
    uname = userInfo().username;
  } catch {
    uname = "";
  }
  if (/[A-Za-z]:\\+Users\\/i.test(s)) hits.push(`${n}:users-path`);
  if (uname.length >= 3 && s.toLowerCase().includes(uname.toLowerCase())) hits.push(`${n}:username`);
  if (/[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(s)) hits.push(`${n}:email`);
  if (/sk-ant-/.test(s)) hits.push(`${n}:key`);
  return hits;
});
t("ファイルに絶対パス（C:\\Users）・ユーザー名・メール・キーが無い", secretsHere.length === 0, secretsHere.join(","));
t("scanResidue: 消し残しの使い捨てフォルダが無い（k19-）", scanResidue({}).leftoverDirs === 0);

rmSync(TMP, { recursive: true, force: true });
reset();
console.log(`\nok ${ok} / FAIL ${fail}`);
process.exit(fail === 0 ? 0 : 1);
