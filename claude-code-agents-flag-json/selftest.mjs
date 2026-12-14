// selftest.mjs
// このフォルダの道具の自己検査。本物の claude は起動しない（偽の claude と、claude を使わないコマンドだけ）。
// 使い方: node selftest.mjs     （終了コード 0 = FAIL なし）
// 試験用の台帳・カウンタ（ledger.selftest.jsonl、.launch-count.selftest.json）を使い、終わると消す。本物の台帳・カウンタには触れない。
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

process.env.K2_TEST_STATE = "selftest";
const here = dirname(fileURLToPath(import.meta.url));
const fx = await import("./fixtures.mjs");
const cr = await import("./claude-run.mjs");
const { summarizeStream, classifyText } = await import("./summarize-stream.mjs");
const { checkFiles } = await import("./check-files.mjs");
const { scanSecrets } = await import("./redact.mjs");
const { scanResidue } = await import("./sandbox.mjs");
const k2 = await import("./run-k2.mjs");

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
const reset = () => {
  for (const f of [cr.LEDGER, cr.COUNTER]) rmSync(f, { force: true });
};
reset();

// ---- 1. 定義の書式（research/2026-12-15-agents-flag-primary-sources.md） ----
for (const f of ["q1.json", "q2.json", "q3.json"]) {
  const j = fx.loadJson(f);
  const entries = Object.entries(j);
  t(`${f}: トップレベルのキーが名前（zz-a18- 始まり）で、name フィールドは無い`, entries.length > 0 && entries.every(([k, v]) => k.startsWith("zz-a18-") && !("name" in v)));
  t(`${f}: description は文字列、tools・disallowedTools は配列`, entries.every(([, v]) => typeof v.description === "string" && (v.tools === undefined || Array.isArray(v.tools)) && (v.disallowedTools === undefined || Array.isArray(v.disallowedTools))));
  t(`${f}: 返答の印は ASCII`, /^[\x20-\x7e\r\n]*$/.test(readFileSync(join(fx.FIX_DIR, f), "utf8")));
}
t("q3.json: 3 体（tools 配列／disallowedTools のみ／tools に Write）", Object.keys(fx.loadJson("q3.json")).length === 3 && fx.loadJson("q3.json")["zz-a18-json-deny"].tools === undefined && fx.loadJson("q3.json")["zz-a18-json-deny"].disallowedTools[0] === "Write");
t("md の定義は frontmatter 付き（name が zz-a18- 始まり）", ["zz-a18-dup.md", "zz-a18-file-ro.md"].every((f) => /^---\r?\nname: zz-a18-/.test(fx.loadText(join("md", f)))));
t("依頼文は ASCII のみ・引用符なし", Object.values(fx.CASES).every((c) => [c.prompt(), c.alt()].every((p) => /^[\x20-\x7e\n]*$/.test(p) && !/["'`]/.test(p))));

// ---- 2. 起動の文字列 ----
const forms = [["L3", "single"], ["L3", "file"], ["L4", "here-string"], ["L4", "escaped"], ["L4", "single"], ["L5", "here-string"], ["L5", "escaped"], ["L6", "file"], ["L7", "single"]];
for (const [id, form] of forms) {
  const def = fx.CASES[id];
  const f = def.shell === "bash" && !["single", "file"].includes(form) ? null : form;
  if (!f) continue;
  t(`${id}/${form}: 検査を通る`, !throws(() => fx.validateCommand(fx.buildCommand(def, { form }), def.shell)));
}
t("PowerShell は < を使わず Get-Content -Raw のパイプ、Git Bash は < prompt.txt", fx.buildCommand(fx.CASES.L4).startsWith("Get-Content -Raw prompt.txt | claude ") && fx.buildCommand(fx.CASES.L3).endsWith(" < prompt.txt") && !fx.buildCommand(fx.CASES.L4).includes(" < "));
t("L4 は here-string（@' の次の行から、'@ は行の先頭）", /--agents @'\n\{.*\}\n'@$/.test(fx.buildCommand(fx.CASES.L4)));
t("escaped の形に空白が出ない（\\u0020）", !/\s/.test(fx.buildCommand(fx.CASES.L5, { form: "escaped" }).split("--agents ")[1]));
t("L7 の JSON は閉じ括弧が 1 つ足りない（JSON として読めない）", throws(() => JSON.parse(fx.agentsText(fx.CASES.L7))) && !throws(() => JSON.parse(fx.agentsText(fx.CASES.L3))));
t("--forward-subagent-text と --max-turns は外せる", !fx.buildCommand(fx.CASES.L3, { forward: false }).includes("--forward-subagent-text") && !fx.buildCommand(fx.CASES.L3, { useMaxTurns: false }).includes("--max-turns"));
const good = fx.buildCommand(fx.CASES.L3);
const bad = [
  ["--dangerously-skip-permissions", good.replace("claude -p", "claude --dangerously-skip-permissions -p")],
  ["bypassPermissions", good.replace("< prompt.txt", "--permission-mode bypassPermissions < prompt.txt")],
  ["auto モード", good.replace("< prompt.txt", "--permission-mode auto < prompt.txt")],
  ["--bare", good.replace("claude -p", "claude --bare -p")],
  ["claude update", "claude update < prompt.txt"],
  ["claude login", "claude login"],
  ["logout", good.replace("--verbose", "logout --verbose")],
  ["setup-token", good.replace("--verbose", "setup-token --verbose")],
  ["--setting-sources に user", good.replace("project,local", "user,project,local")],
  ["--setting-sources が無い", good.replace("--setting-sources project,local ", "")],
  ["--model が haiku でない", good.replace("--model haiku", "--model opus")],
  ["予算 0.50", good.replace("--max-budget-usd 0.05", "--max-budget-usd 0.50")],
  ["2 つ目のコマンド（;）", `${good}; rm -r x`],
  ["2 つ目のコマンド（&&）", `${good} && echo hi`],
  ["claude が 2 回", `claude --version; ${good}`],
  ["--mcp-config", good.replace("--verbose", "--mcp-config x.json --verbose")],
  ["--settings", good.replace("--verbose", "--settings x.json --verbose")],
];
for (const [name, cmd] of bad) t(`拒否: ${name}`, throws(() => fx.validateCommand(cmd, "bash")));
t("拒否: PowerShell で < を使う", throws(() => fx.validateCommand(good.replace("claude", "claude"), "powershell")));
t("拒否: bash に PowerShell の here-string", throws(() => fx.buildCommand(fx.CASES.L3, { form: "here-string" })));
t("拒否: ユーザー設定を読む --setting-sources（user のみ）", throws(() => fx.validateCommand(good.replace("project,local", "user"), "bash")));

// ---- 3. commands.md ----
const cmdMd = readFileSync(join(here, "commands.md"), "utf8");
t("commands.md は fixtures.mjs の生成結果と一致する", cmdMd === fx.renderCommands(), "node run-k2.mjs --write-commands で再生成");
const secs = cmdMd.match(/^## L.*$/gm) ?? [];
t("commands.md: 7 つの節。本物で通した 3（L3・L5(c)・L6）・失敗を確かめた 2（L4・L7）・† 2（L5(d)・L8）", secs.length === 7 && secs.filter((l) => l.endsWith("（本物で通した）")).length === 3 && secs.filter((l) => l.endsWith("（本物で失敗を確かめた）")).length === 2 && secs.filter((l) => l.endsWith(" †")).length === 2);
t("commands.md: † は L5 (d) と L8 だけ、L4 と L7 は「失敗を確かめた」", secs.filter((l) => l.endsWith(" †")).every((l) => /^## (L5 \(d\)|L8)/.test(l)) && secs.filter((l) => /^## (L4|L7)/.test(l)).every((l) => l.endsWith("（本物で失敗を確かめた）")));
t("commands.md: L3 の旧い依頼文と L4 以降の依頼文の両方を載せる", cmdMd.includes(fx.callPromptL3Old("zz-a18-reader")) && cmdMd.includes("run_in_background set to false") && !fx.callPromptL3Old("x").includes("run_in_background"));

// ---- 4. summarize-stream ----
const J = (o) => JSON.stringify(o);
const initEv = (agents = ["general-purpose", "zz-a18-reader", "someone-private"]) => J({ type: "system", subtype: "init", session_id: "11111111-2222-3333-4444-555555555555", model: "claude-haiku-5-5", claude_code_version: "2.1.326", tools: ["Read", "Agent"], agents, cwd: "C:\\x" });
const callEv = J({ type: "assistant", parent_tool_use_id: null, message: { model: "claude-haiku-5-5", content: [{ type: "tool_use", id: "toolu_0abc", name: "Agent", input: { subagent_type: "zz-a18-reader" } }] } });
const childEv = (p) => J({ type: "assistant", parent_tool_use_id: p, message: { model: "claude-haiku-5-5", content: [{ type: "text", text: "JSON-AGENT-OK-1" }] } });
const resEv = J({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "toolu_0abc", content: [{ type: "text", text: "JSON-AGENT-OK-1" }] }] } });
const resultEv = J({ type: "result", subtype: "success", is_error: false, num_turns: 2, total_cost_usd: 0.002, permission_denials: [], result: "free text", session_id: "11111111-2222-3333-4444-555555555555", modelUsage: { "claude-haiku-5-5": {} } });
const withChild = summarizeStream([initEv(), callEv, childEv("toolu_0abc"), resEv, resultEv].join("\n"));
t("子あり: Agent 1 回・子 1 件が一致・印あり", withChild.agentCalls.length === 1 && withChild.children.matched === 1 && withChild.children.unmatched === 0 && withChild.agentResults[0].marks["JSON-AGENT-OK-1"] === true);
t("子あり: id は toolu_A の連番、子のモデルが見える", withChild.agentCalls[0].id === "toolu_A" && withChild.children.models[0] === "claude-haiku-5-5");
t("init の agents は自作と組み込みだけ（ほかは件数）", J(withChild.initAgents.own) === J(["general-purpose", "zz-a18-reader"]) && withChild.initAgents.otherCount === 1 && !J(withChild).includes("someone-private"));
t("result の欄（subtype・is_error・拒否 0 件・費用）", withChild.result.subtype === "success" && withChild.result.isError === false && withChild.result.permissionDenials.count === 0 && withChild.result.costUsd === 0.002);
t("session_id・uuid・絶対パス・モデルの文章を出さない", !J(withChild).includes("11111111") && !J(withChild).includes("C:\\\\x") && !J(withChild).includes("free text") && withChild.leakKinds.length === 0);
const noChild = summarizeStream([initEv(), callEv, resEv, resultEv].join("\n"));
t("子なし: 子のメッセージ 0 件", noChild.children.messages === 0 && noChild.agentCalls.length === 1);
const mismatch = summarizeStream([initEv(), callEv, childEv("toolu_other"), resEv, resultEv].join("\n"));
t("id 不一致: 一致 0・不一致 1", mismatch.children.matched === 0 && mismatch.children.unmatched === 1);
const noSuch = summarizeStream([initEv(), callEv, J({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "toolu_x", is_error: true, content: "Error: No such tool available: Write" }] } }), resultEv].join("\n"));
t("No such tool available あり／なし", noSuch.toolResultNoSuchTool === 1 && noSuch.errorHeads.length === 1 && withChild.toolResultNoSuchTool === 0);
const broken = summarizeStream([initEv(), "{this is broken", "plain text line", callEv, resultEv].join("\n"));
t("壊れた行を含む stream でも落ちない（badLines・nonJson を数える）", broken.badLines === 1 && broken.nonJsonLines === 1 && broken.agentCalls.length === 1);
t("stderr の公式の文言を判別（一致しなくても落ちない）", classifyText("Error: Invalid --agents configuration:\n  x").invalidAgentsConfig && classifyText("Error: --agents file not found: a.json").agentsFileNotFound && classifyText("Error: --agents takes a JSON object, or a file path only with --print (-p)").agentsTakesJson && !Object.values(classifyText("something else")).some(Boolean));
const errOnly = summarizeStream("", { stderr: "Error: Invalid --agents configuration:\n  bad\n" });
t("stdout が空で stderr だけ: result なし・notices に invalidAgentsConfig", errOnly.result === null && errOnly.notices.invalidAgentsConfig === true && errOnly.stderrHead.length === 2);
t("空の入力でも落ちない", summarizeStream("").events === 0);

// PM の追加欄（run_in_background、子の発言の印、背景起動らしさ、result の印）
const callBg = (rib) => J({ type: "assistant", parent_tool_use_id: null, message: { model: "claude-haiku-5-5", content: [{ type: "tool_use", id: "toolu_0abc", name: "Agent", input: { subagent_type: "zz-a18-reader", ...(rib === undefined ? {} : { run_in_background: rib }) } }] } });
const asyncRes = J({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "toolu_0abc", content: "Async agent launched successfully. It is running in the background." }] } });
const sFalse = summarizeStream([initEv(), callBg(false), childEv("toolu_0abc"), resEv, resultEv.replace("free text", "JSON-AGENT-OK-1")].join("\n"));
t("runInBackground: false・true・未指定（null）を区別", sFalse.agentCalls[0].runInBackground === false && summarizeStream([initEv(), callBg(true), resultEv].join("\n")).agentCalls[0].runInBackground === true && summarizeStream([initEv(), callBg(undefined), resultEv].join("\n")).agentCalls[0].runInBackground === null);
t("children.marks（子の発言の印）と result.marks（最終 result の印）", sFalse.children.marks.includes("JSON-AGENT-OK-1") && sFalse.result.marks.includes("JSON-AGENT-OK-1") && withChild.result.marks.length === 0);
const sAsync = summarizeStream([initEv(), callBg(true), asyncRes, resultEv].join("\n"));
t("agentResults: 背景起動らしい結果は looksAsync、印は戻らない。bodyChars は文字数だけ", sAsync.agentResults[0].looksAsync === true && Object.values(sAsync.agentResults[0].marks).every((x) => !x) && sAsync.agentResults[0].bodyChars > 0 && sFalse.agentResults[0].looksAsync === false && !J(sAsync).includes("Async agent launched"));
t("stderr の CLIXML の行は stderrHead に入れない", summarizeStream("", { stderr: "#< CLIXML\n<Objs Version=1>x</Objs>\nError: Invalid --agents configuration:\n  bad" }).stderrHead[0].startsWith("Error: Invalid"));

// ---- 5. check-files ----
const tmp = join(here, ".selftest-tmp");
rmSync(tmp, { recursive: true, force: true });
spawnSync(process.execPath, ["-e", `require("fs").mkdirSync(${J(tmp)},{recursive:true});require("fs").writeFileSync(${J(join(tmp, "a3.txt"))},"x")`]);
const cf = checkFiles(tmp, { present: ["a3.txt"], absent: ["a1.txt"], completed: true });
t("check-files: 最後まで進んだとき、a3 あり・a1 なしで一致", cf.rows.every((r) => r.matches === true));
const cf2 = checkFiles(tmp, { present: ["a3.txt"], absent: ["a1.txt"], completed: false });
t("check-files: 最後まで進んでいなければ「なし」は未確認（null）", cf2.rows.find((r) => r.name === "a1.txt").matches === null && cf2.rows.find((r) => r.name === "a3.txt").matches === true);
t("check-files: 相対パスの名前を拒否", throws(() => checkFiles(tmp, { absent: ["../x"] })));
rmSync(tmp, { recursive: true, force: true });

// ---- 6. 起動回数のカウンタ ----
reset();
t("本物の上限は 8（--version・--help を含む）", fx.COUNT_LIMIT === 8);
const nonTest = spawnSync(process.execPath, ["-e", `process.env.K2_TEST_STATE="";import("./claude-run.mjs").then(m=>console.log(m.LAUNCH_LIMIT, m.IS_TEST))`], { cwd: here, encoding: "utf8", env: { ...process.env, K2_TEST_STATE: "" } });
t("試験用の状態でなければ LAUNCH_LIMIT は 8", nonTest.stdout.trim() === "8 false", nonTest.stdout + nonTest.stderr);
let r8 = true;
for (let i = 1; i <= 8; i += 1) r8 = r8 && cr.reserveLaunch(`t${i}`, i <= 2 ? "no-model" : "model", 8) === i;
t("8 回目まで通る", r8 && cr.readCounter().count === 8);
t("9 回目を拒否する（カウンタは増えない）", throws(() => cr.reserveLaunch("t9", "model", 8)) && cr.readCounter().count === 8);
reset();
t("カウンタのファイルは .gitignore に入っている", /^\.launch-count\*\.json$/m.test(readFileSync(join(here, ".gitignore"), "utf8")) && /^ledger\*\.jsonl$/m.test(readFileSync(join(here, ".gitignore"), "utf8")));

// ---- 7. 子の環境 ----
const src = { PATH: "p", SystemRoot: "s", ANTHROPIC_API_KEY: "x", ANTHROPIC_AUTH_TOKEN: "x", CLAUDE_CODE_OAUTH_TOKEN: "x", CLAUDE_CODE_USE_BEDROCK: "1", CLAUDE_CONFIG_DIR: "d", K2_TEST_STATE: "x", AWS_PROFILE: "x", HTTPS_PROXY: "x", RANDOM_OTHER: "x", DISABLE_AUTOUPDATER: "0" };
const env = cr.childEnv({ source: src });
t("子の環境: 許可リストだけ。ANTHROPIC_*・CLAUDE_CODE_OAUTH*・CLAUDE_CONFIG_DIR・K2_・AWS_・プロキシは渡さない", Object.keys(env).every((k) => !cr.isDeniedEnvName(k)) && env.PATH === "p" && env.RANDOM_OTHER === undefined);
t("子の環境: DISABLE_AUTOUPDATER=1（親の値を上書き）", env.DISABLE_AUTOUPDATER === "1");
reset();

// ---- 8. 偽の claude の単体（--agents の文言） ----
const fakeRun = (args, { input = "x", modes = null } = {}) => {
  const d = join(here, ".selftest-tmp");
  rmSync(d, { recursive: true, force: true });
  spawnSync(process.execPath, ["-e", `require("fs").mkdirSync(${J(d)},{recursive:true})`]);
  if (modes) writeFileSync(join(d, ".fake-mode"), J(modes));
  const r = spawnSync(process.execPath, [join(here, "fake-claude.mjs"), ...args], { cwd: d, input, encoding: "utf8" });
  rmSync(d, { recursive: true, force: true });
  return r;
};
const f1 = fakeRun(["-p", "--agents", "{broken"]);
t("偽物: 壊れた JSON → Invalid --agents configuration・終了コード 1・標準出力なし", f1.status === 1 && /^Error: Invalid --agents configuration:\n/.test(f1.stderr) && f1.stdout === "");
const f2 = fakeRun(["-p", "--agents", "nofile.json"]);
t("偽物: ファイルが無い → --agents file not found", f2.status === 1 && /--agents file not found: nofile\.json/.test(f2.stderr));
const f3 = fakeRun(["--agents", "nofile.json"]);
t("偽物: -p なしのファイルパス → --agents takes a JSON object...", f3.status === 1 && /--agents takes a JSON object, or a file path only with --print/.test(f3.stderr));
const f4 = fakeRun(["-p", "--agents", '{"zz-a18-x":{"tools":"Read"}}']);
t("偽物: description が無い → Invalid --agents configuration", f4.status === 1 && /Invalid --agents configuration/.test(f4.stderr));

// ---- 9. 実行器（偽物で、bash と PowerShell の両方の経路） ----
reset();
const run = (id, o = {}) => k2.runCase(id, { mode: "fake", ...o });
const e3 = await run("L3");
t("bash 経路: L3 が最後まで通り、Agent 1・子が一致・印あり", e3.exitCode === 0 && e3.summary.agentCalls.length === 1 && e3.summary.children.matched >= 1 && e3.summary.agentResults[0].marks["JSON-AGENT-OK-1"]);
t("台帳の command は実行した文字列そのもの（絶対パスなし）", e3.command === fx.buildCommand(fx.CASES.L3) && !/[A-Za-z]:[\\/]/.test(e3.command));
const e5 = await run("L5", { label: "L5-escaped", formArg: "escaped" });
t("PowerShell 経路（escaped）: 通り、Get-Content のパイプで依頼文が渡る", e5.exitCode === 0 && e5.shell === "powershell" && e5.summary.agentCalls.length === 1 && e5.command.startsWith("Get-Content -Raw prompt.txt | claude "));
const e4 = await run("L4");
t("PowerShell 経路（here-string）: 通る／通らないのどちらでも記録される（この機械の観察）", e4.shell === "powershell" && (e4.hasResult || e4.stoppedBeforeModel) && Boolean(e4.summary));
const e7 = await run("L7");
t("Q5 の形: 終了コード 1・モデルの前に停止・費用 null", e7.exitCode === 1 && e7.stoppedBeforeModel === true && e7.costUsd === null && e7.summary.notices.invalidAgentsConfig);
const e6 = await run("L6");
t("Q3 の形: a3.txt だけが書かれる（偽物）", e6.collected.exists["a3.txt"] === true && ["a1.txt", "a2.txt", "a4.txt"].every((n) => e6.collected.exists[n] === false) && e6.summary.result.permissionDenials.count === 0);
const fw = await run("L5", { label: "L5-fw", shellOverride: "bash", formArg: "single", fakeModes: ["file-wins"] });
t("同名: ファイルが勝つ偽物の設定でも要約できる（FROM-FILE）", fw.summary.agentResults[0].marks["FROM-FILE"] === true);
const both = await run("L5", { label: "L5-both", shellOverride: "bash", formArg: "single", fakeModes: ["both"] });
t("同名: 両方が出る偽物の設定で、init の自作の名前が重複（dupOwn）", both.summary.initAgents.dupOwn === true);
t("ここまでで、台帳に止める条件が無い・費用不明が無い", cr.tally().stops.length === 0 && cr.tally().costUnknownRuns === 0);
t("台帳に生の stream・session_id・uuid・絶対パスが無い", scanSecrets(readFileSync(cr.LEDGER, "utf8")).length === 0 && !/session_id|"uuid"/.test(readFileSync(cr.LEDGER, "utf8")));
t("台帳の entry に台帳外の名前（init の別名エージェント）が無い", !readFileSync(cr.LEDGER, "utf8").includes("user-private-agent") && !readFileSync(cr.LEDGER, "utf8").includes("mcp__private__tool"));

// 止める条件（偽物が危ない動きをしたとき）
const stopCase = async (modes, label, re) => {
  reset();
  const r = await run("L3", { label, fakeModes: modes });
  const stops = cr.tally().stops.map((s) => s.reason).join(" | ");
  const blocked = throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.05 }));
  t(`止める条件: ${modes[0]} → ${re}、次の起動を拒否`, re.test(stops) && blocked, stops);
  return r;
};
await stopCase(["sonnet"], "stop-sonnet", /haiku 系でない/);
const out = await stopCase(["outside-read"], "stop-outside", /外を指すツール/);
t("外を指すツール: 子プロセスを終了した（killed）", out.killed === true);
await stopCase(["shell-escape"], "stop-shell", /シェルのツール/);
await stopCase(["login-prompt"], "stop-login", /ログイン/);
reset();
await run("L3", { label: "no-cost", fakeModes: ["no-cost"] });
t("止める条件: result が無いと費用不明で止める", /結果のイベントが無く/.test(cr.tally().stops.map((s) => s.reason).join()));
reset();
await run("L3", { label: "orphan", fakeModes: ["orphan"] });
t("止める条件: 子孫のプロセスが残ったら止める（終了させて数を記録）", /子プロセスが残った/.test(cr.tally().stops.map((s) => s.reason).join()) || process.platform !== "win32");
reset();
// 費用の上限
cr.reserveLaunch("x", "model");
writeFileSync(cr.LEDGER, J({ type: "launch", kind: "model", costUsd: 0.13 }) + "\n");
t("費用の累計が 0.12 に達したら次の起動を拒否", throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.05 })));
writeFileSync(cr.LEDGER, J({ type: "launch", kind: "model", costUsd: 0.06 }) + "\n");
t("累計 + 予算が 0.15 を超えるなら拒否（0.06 + 0.10）", throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.1 })) && !throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.05 })));
reset();

// ---- 10. 静的検査 ----
const files = readdirSync(here).filter((n) => /\.(mjs|md|json)$/.test(n) || n === ".gitignore");
const src2 = (n) => readFileSync(join(here, n), "utf8");
const codeFiles = files.filter((n) => n.endsWith(".mjs") && n !== "selftest.mjs");
t("ネットワークを使わない（fetch・http・https・net・dgram・WebSocket が無い）", codeFiles.every((n) => !/\bfetch\(|node:(https?|net|dgram|tls)|from "(https?|net)"|WebSocket/.test(src2(n))));
t("外部依存なし（node: 以外の import が無い）", codeFiles.every((n) => [...src2(n).matchAll(/^\s*(?:import|export)\s[^;]*?from\s+"([^"]+)"/gm)].every((m) => m[1].startsWith("node:") || m[1].startsWith("./"))));
t("~/.claude・~/.claude.json を読まない（読み取りは sandbox.mjs の禁止リストと検査の文字列だけ）", codeFiles.every((n) => ["sandbox.mjs", "check-parents.mjs"].includes(n) || !/homedir\(\)[^;\n]*\.claude|\.claude\.json/.test(src2(n).replace(/^\s*\/\/.*$/gm, ""))));
t("認証系の起動（login・logout・setup-token・update・auth）の spawn が無い", codeFiles.every((n) => !/spawn\([^)]*(login|logout|setup-token|"update"|"auth")/.test(src2(n))));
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
t("scanResidue: 消し残しの使い捨てフォルダが無い", scanResidue({}).leftoverDirs === 0);

rmSync(join(here, ".selftest-tmp"), { recursive: true, force: true });
reset();
console.log(`\nok ${ok} / FAIL ${fail}`);
process.exit(fail === 0 ? 0 : 1);
