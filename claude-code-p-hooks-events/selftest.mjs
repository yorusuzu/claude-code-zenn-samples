// selftest.mjs
// このフォルダの道具の自己検査。本物の claude は起動しない（偽の claude と、claude を使わないコマンドだけ）。
// 記事 20 の samples/claude-code-p-usage-subagent/selftest.mjs（同じ作者、MIT License）を複製して、記事 21 用に書き直したもの（import で共有しない）。
// 使い方: node selftest.mjs                    （終了コード 0 = FAIL なし。約 2〜3 分）
//         node selftest.mjs --public-layout    （このフォルダを、一時フォルダに git init したリポジトリの直下にコピーして、そこで selftest を通す。終わると消す）
// 試験用の台帳・カウンタ（ledger.selftest.jsonl、.launch-count.selftest.json）を使い、終わると消す。本物の台帳・カウンタには触れない。
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

process.env.K21_TEST_STATE = "selftest";
const here = dirname(fileURLToPath(import.meta.url));

if (process.argv.includes("--public-layout")) {
  // 公開リポジトリと同じ配置: <リポジトリの根>/<このフォルダ名>/。根は一時フォルダに git init したフォルダ（使い捨てフォルダの接頭辞 k21- とは別の名前）
  const root = mkdtempSync(join(tmpdir(), "pubrepo-test-"));
  let code = 1;
  try {
    spawnSync("git", ["init", "-q"], { cwd: root, windowsHide: true });
    const dest = join(root, "claude-code-p-hooks-events");
    cpSync(here, dest, { recursive: true, filter: (s) => !/[\\/](ledger[^\\/]*\.jsonl|\.launch-count[^\\/]*\.json|\.selftest-tmp|marks)$/.test(s) });
    console.log("公開リポジトリと同じ配置（根の直下）で selftest を実行します");
    const r = spawnSync(process.execPath, ["selftest.mjs"], { cwd: dest, stdio: "inherit", env: { ...process.env, K21_TEST_STATE: "" } });
    code = r.status ?? 1;
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  console.log(`一時フォルダは消しました: ${!existsSync(root)}`);
  process.exit(code);
}

const fx = await import("./fixtures.mjs");
const cr = await import("./claude-run.mjs");
const { summarizeHooks, parseMarks, hookEventName } = await import("./summarize-hooks.mjs");
const { classifyHooks, matrix, TRIGGERS } = await import("./classify-hooks.mjs");
const { checkToolUse, checkWriteResult, insideOf } = await import("./stop-rules.mjs");
const { scanSecrets } = await import("./redact.mjs");
const { createSandbox, mkdirIn, removeSandbox, scanResidue, writeIn } = await import("./sandbox.mjs");
const rh = await import("./run-h.mjs");

let ok = 0;
let fail = 0;
const t = (name, cond, extra = "") => {
  if (cond) ok += 1;
  else fail += 1;
  console.log(`${cond ? "ok  " : "FAIL"} ${name}${!cond && extra ? ` — ${extra}` : ""}`);
};
const info = (s) => console.log(`info ${s}`);
const throws = (fn) => {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
};
const rejects = async (fn) => {
  try {
    await fn();
    return false;
  } catch {
    return true;
  }
};
const J = (o) => JSON.stringify(o);
const reset = () => {
  for (const f of [cr.LEDGER, cr.COUNTER]) rmSync(f, { force: true });
};
const stopsOf = () => cr.tally().stops.map((s) => s.reason).join(" | ");
reset();

// ---- 1. 定義・依頼文 ----
const agents = JSON.parse(fx.loadText("agents.json"));
const a = agents["zz-a21-reader"];
t("agents.json: トップレベルのキーが名前 zz-a21-reader の 1 体だけ（name フィールドなし）", Object.keys(agents).length === 1 && a && !("name" in a));
t("agents.json: description は文字列、tools は [\"Read\"]、model は haiku", typeof a.description === "string" && J(a.tools) === J(["Read"]) && a.model === "haiku");
t("notes.txt: ASCII の 3 行", /^[\x20-\x7e\n]*$/.test(fx.loadText("notes.txt")) && fx.loadText("notes.txt").split("\n").filter(Boolean).length === fx.NOTES_LINES);
t("CLAUDE.md: ASCII の 1 行", /^[\x20-\x7e]+\n$/.test(fx.loadText("CLAUDE.md")));
const prompts = [fx.promptH0(), fx.promptH1(), fx.promptH2(), fx.promptH3(), fx.altH0(), fx.altH1(), fx.altH2(), fx.altH3()];
t("依頼文は ASCII のみ・引用符なし", prompts.every((p) => /^[\x20-\x7e]*$/.test(p) && !/["'`]/.test(p)));
t("依頼文に「 .」が無い（記事 19 の L2 の失敗の形）", prompts.every((p) => !/ \./.test(p)));
const named = [fx.promptH1(), fx.promptH2(), fx.promptH3(), fx.altH1(), fx.altH2(), fx.altH3()];
t("ファイル名を含む依頼文は、ファイル名で終わる（後ろに句読点なし）", named.every((p) => /(notes|missing|out)\.txt$/.test(p)));
t("ファイル名とサブエージェント名は最後の 1 文にだけ出る", named.every((p) => {
  const head = p.slice(0, p.lastIndexOf(". ") + 1);
  return !/notes\.txt|missing\.txt|out\.txt|zz-a21-reader/.test(head);
}));
t("名前の直後に句読点が付かない", named.every((p) => !/(zz-a21-reader|notes\.txt|missing\.txt|out\.txt)[^\s]/.test(p)));
t("H0 はツールを使わない指定、H1 は notes.txt → missing.txt の順、H2 は Write 1 回・拒否なら再試行しない、H3 は run_in_background false", /Do not use any tool/.test(fx.promptH0()) && /First read the first file/.test(fx.promptH1()) && /exactly one time/.test(fx.promptH2()) && /do not retry/.test(fx.promptH2()) && /run_in_background set to false/.test(fx.promptH3()));
t("起動の順は H0・H1・H2・H3・H0t・H2b（L2〜L7）", J(fx.CASE_ORDER.map((id) => [fx.CASES[id].launch, fx.CASES[id].label])) === J([["L2", "H0"], ["L3", "H1"], ["L4", "H2"], ["L5", "H3"], ["L6", "H0t"], ["L7", "H2b"]]));
t("予算と --max-turns（H0 0.02/2、H1・H2・H2b 0.03/6、H3 0.03/8、H0t 0.02/2）、H0t は text", fx.CASES.H0.budget === 0.02 && fx.CASES.H0.maxTurns === 2 && ["H1", "H2", "H2b"].every((k) => fx.CASES[k].budget === 0.03 && fx.CASES[k].maxTurns === 6) && fx.CASES.H3.budget === 0.03 && fx.CASES.H3.maxTurns === 8 && fx.CASES.H0t.format === "text" && fx.CASES.H0t.budget === 0.02);
t("Write の試行を許すのは H2・H2b だけ", fx.CASE_ORDER.filter((k) => fx.CASES[k].writeAttempt).join() === "H2,H2b");
const sumBudget = fx.CASE_ORDER.reduce((n, k) => n + fx.CASES[k].budget, 0);
info(`ケースの予算の合計 ${sumBudget.toFixed(2)} USD（上限の検査は実際の費用で行う。text の H0t は予算の上限 0.02 で数える）`);

// ---- 2. hook の設定（.claude/settings.json）の生成と検査 ----
t("登録するイベントは 15 節 1 の 19 個", fx.HOOK_EVENTS.length === 19 && new Set(fx.HOOK_EVENTS).size === 19);
t("公式の 35 個 = 登録 19 ＋ 登録しない 16（重なりなし）", fx.ALL_HOOK_EVENTS.length === 35 && Object.keys(fx.NOT_REGISTERED).length === 16 && fx.ALL_HOOK_EVENTS.every((e) => fx.HOOK_EVENTS.includes(e) !== e in fx.NOT_REGISTERED));
t("WorktreeCreate・WorktreeRemove・PreModelSwitch・PostModelSwitch・Elicitation・ElicitationResult・Setup は登録しない", fx.MUST_NOT_REGISTER.every((e) => !fx.HOOK_EVENTS.includes(e) && e in fx.NOT_REGISTERED));
const st0 = fx.buildSettings();
t("settings.json: 最上位のキーは hooks だけ（permissions などなし）", J(Object.keys(st0)) === J(["hooks"]));
t("settings.json: 各イベントは matcher なしの 1 グループ・1 hook、type command、timeout 10", fx.HOOK_EVENTS.every((ev) => st0.hooks[ev].length === 1 && J(Object.keys(st0.hooks[ev][0])) === J(["hooks"]) && st0.hooks[ev][0].hooks.length === 1 && st0.hooks[ev][0].hooks[0].type === "command" && st0.hooks[ev][0].hooks[0].timeout === 10));
t("settings.json: command は node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" <イベント名>", fx.HOOK_EVENTS.every((ev) => st0.hooks[ev][0].hooks[0].command === `node "$CLAUDE_PROJECT_DIR/hooks/mark.mjs" ${ev}`));
t("settings.json: 絶対パス・%VAR% の形が無い", !/[A-Za-z]:[\\/]|%[A-Z_]+%/.test(fx.settingsText()));
t("checkSettings: 生成した設定（オブジェクト・文字列）を通す。絞り込み（NARROW_EVENTS）も通す", !throws(() => fx.checkSettings(st0)) && !throws(() => fx.checkSettings(fx.settingsText())) && !throws(() => fx.checkSettings(fx.buildSettings(fx.NARROW_EVENTS), { events: fx.NARROW_EVENTS })));
const mut = (f) => {
  const o = JSON.parse(J(st0));
  f(o);
  return o;
};
const badSettings = [
  ["permissions を足す", mut((o) => (o.permissions = { allow: ["Write"] }))],
  ["env を足す", mut((o) => (o.env = { X: "1" }))],
  ["disableAllHooks を足す", mut((o) => (o.disableAllHooks = false))],
  ["WorktreeCreate を足す", mut((o) => (o.hooks.WorktreeCreate = o.hooks.Stop))],
  ["PreModelSwitch を足す", mut((o) => (o.hooks.PreModelSwitch = o.hooks.Stop))],
  ["Elicitation を足す", mut((o) => (o.hooks.Elicitation = o.hooks.Stop))],
  ["Setup を足す", mut((o) => (o.hooks.Setup = o.hooks.Stop))],
  ["知らない名前を足す", mut((o) => (o.hooks.NoSuchEvent = o.hooks.Stop))],
  ["1 つ欠ける（18 個）", mut((o) => delete o.hooks.CwdChanged)],
  ["matcher を付ける", mut((o) => (o.hooks.PreToolUse[0].matcher = "*"))],
  ["command が別のコマンド", mut((o) => (o.hooks.Stop[0].hooks[0].command = "curl http://example.invalid"))],
  ["command のイベント名が違う", mut((o) => (o.hooks.Stop[0].hooks[0].command = fx.hookCommand("SessionEnd")))],
  ["command が %CLAUDE_PROJECT_DIR% の形", mut((o) => (o.hooks.Stop[0].hooks[0].command = 'node "%CLAUDE_PROJECT_DIR%/hooks/mark.mjs" Stop'))],
  ["hook が 2 つ", mut((o) => o.hooks.Stop[0].hooks.push(o.hooks.Stop[0].hooks[0]))],
  ["グループが 2 つ", mut((o) => o.hooks.Stop.push(o.hooks.Stop[0]))],
  ["type が prompt", mut((o) => (o.hooks.Stop[0].hooks[0].type = "prompt"))],
  ["timeout が 60", mut((o) => (o.hooks.Stop[0].hooks[0].timeout = 60))],
  ["async を足す", mut((o) => (o.hooks.Stop[0].hooks[0].async = true))],
];
for (const [name, o] of badSettings) t(`checkSettings: 拒否 ${name}`, throws(() => fx.checkSettings(o)));
t("checkSettings: 拒否 JSON でない・絞り込みの組と違う", throws(() => fx.checkSettings("{x")) && throws(() => fx.checkSettings(st0, { events: fx.NARROW_EVENTS })) && throws(() => fx.checkSettings(st0, { events: ["WorktreeCreate"] })));

// ---- 3. 印の hook（hooks/mark.mjs） ----
const markSrc = fx.loadMarkSource();
t("mark.mjs: 静的検査を通る（appendFileSync 1 回、標準入力・出力・環境変数・子プロセスなし、書き先 ../marks/events.tsv）", fx.checkMarkSource(markSrc).length === 0, fx.checkMarkSource(markSrc).join(","));
t("checkMarkSource: 標準入力を読む・console に出す・2 回追記する・env を書く版を拒否", fx.checkMarkSource(markSrc + "\nprocess.stdin.on('data',()=>{});").length > 0 && fx.checkMarkSource(markSrc + "\nconsole.log(1);").length > 0 && fx.checkMarkSource(markSrc + "\nappendFileSync('x','y');").length > 0 && fx.checkMarkSource(markSrc.replace("`${event}", "`${process.env.USERNAME}${event}")).length > 0);
const msb = createSandbox("marktest");
try {
  writeIn(msb, "hooks/mark.mjs", markSrc);
  const script = join(msb.project, "hooks", "mark.mjs");
  const runMark = (args, input = "") => spawnSync(process.execPath, [script, ...args], { cwd: msb.project, input, encoding: "utf8", windowsHide: true });
  const r0 = runMark(["SessionStart"]);
  t("mark.mjs: marks/ が無ければ何も書かず、出力なし、終了コード 0", r0.status === 0 && r0.stdout === "" && r0.stderr === "" && !existsSync(join(msb.project, "marks")));
  mkdirIn(msb, "marks");
  const r1 = runMark(["SessionStart"], J({ hook_event_name: "SessionStart", session_id: "11111111-2222-3333-4444-555555555555", cwd: msb.project }));
  const tsv = () => readFileSync(join(msb.project, "marks", "events.tsv"), "utf8");
  t("mark.mjs: 1 行（イベント名 TAB ミリ秒）を追記。出力なし、終了コード 0", r1.status === 0 && r1.stdout === "" && r1.stderr === "" && /^SessionStart\t\d{13}\n$/.test(tsv()));
  t("mark.mjs: 標準入力の中身（session_id・パス）を書かない", !/1111|k21-|[A-Za-z]:[\\/]/.test(tsv()));
  runMark(["../../x"]);
  runMark([]);
  runMark(["Stop"]);
  t("mark.mjs: 英字以外・引数なしは Other。追記で行が増える（4 行）", J(tsv().trim().split("\n").map((l) => l.split("\t")[0])) === J(["SessionStart", "Other", "Other", "Stop"]));
  // 標準入力を開いたまま（閉じない）でも終わる = 標準入力を読んでいない
  const r2 = await new Promise((res) => {
    const c = spawn(process.execPath, [script, "PreToolUse"], { cwd: msb.project, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let out = "";
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (out += d));
    c.stdin.write(J({ hook_event_name: "PreToolUse", tool_name: "Read" }));
    const timer = setTimeout(() => {
      c.kill();
      res({ code: "timeout", out });
    }, 5000);
    c.on("close", (code) => {
      clearTimeout(timer);
      res({ code, out });
    });
  });
  t("mark.mjs: 標準入力を閉じなくても終わる（読まない）。出力なし、終了コード 0", r2.code === 0 && r2.out === "", J(r2));
  // Git Bash から、settings.json と同じ command の文字列で動く（"$CLAUDE_PROJECT_DIR" が展開される）
  const bash = cr.findBash();
  const env = { ...cr.childEnv(), CLAUDE_PROJECT_DIR: msb.project };
  const rb = spawnSync(bash, ["--noprofile", "--norc", "-c", fx.hookCommand("UserPromptSubmit")], { cwd: tmpdir(), env, encoding: "utf8", windowsHide: true });
  t("mark.mjs: Git Bash で command の文字列そのものを実行して印が付く（cwd が別でも）", rb.status === 0 && rb.stdout === "" && rb.stderr === "" && /UserPromptSubmit\t\d{13}\n$/.test(tsv()), rb.stderr);
  // 1 回の実行時間（SessionEnd の既定の時間切れ 1.5 秒より十分短いこと。15 節 6）
  const times = [];
  for (let i = 0; i < 10; i += 1) {
    const s0 = process.hrtime.bigint();
    runMark(["SessionEnd"]);
    times.push(Number(process.hrtime.bigint() - s0) / 1e6);
  }
  times.sort((x, y) => x - y);
  const med = (times[4] + times[5]) / 2;
  const btimes = [];
  for (let i = 0; i < 3; i += 1) {
    const s0 = process.hrtime.bigint();
    spawnSync(bash, ["--noprofile", "--norc", "-c", fx.hookCommand("SessionEnd")], { cwd: tmpdir(), env, encoding: "utf8", windowsHide: true });
    btimes.push(Number(process.hrtime.bigint() - s0) / 1e6);
  }
  info(`mark.mjs の 1 回の実行時間（node の起動を含む、10 回）: 最小 ${times[0].toFixed(0)} ms・中央 ${med.toFixed(0)} ms・最大 ${times[9].toFixed(0)} ms。Git Bash 経由（3 回）: ${btimes.map((x) => x.toFixed(0)).join("・")} ms`);
  t("mark.mjs: 1 回の実行時間の最大が 750 ms 未満（SessionEnd の既定 1.5 秒の半分未満）", times[9] < 750 && Math.max(...btimes) < 750, `${times[9]} / ${btimes}`);
  t("mark.mjs: 計測の 13 回分の印が増えた（追記 1 回で書けている）", tsv().trim().split("\n").filter((l) => l.startsWith("SessionEnd\t")).length === 13);
} finally {
  removeSandbox(msb);
}

// ---- 4. 起動の文字列と検査 ----
for (const id of fx.CASE_ORDER) t(`${id}: 検査を通る（ケースの設定と一致）`, !throws(() => fx.validateCommand(fx.buildCommand(fx.CASES[id]), fx.CASES[id])));
const g0 = fx.buildCommand(fx.CASES.H0);
const g3 = fx.buildCommand(fx.CASES.H3);
const gt = fx.buildCommand(fx.CASES.H0t);
t("H0: stream-json --verbose --include-hook-events、--setting-sources project,local、--allowedTools Read", g0.includes("--output-format stream-json --verbose --include-hook-events ") && g0.includes(" --setting-sources project,local ") && g0.includes(" --allowedTools Read "));
t("H3: --forward-subagent-text --agents agents.json < prompt.txt で終わる", g3.endsWith(" --forward-subagent-text --agents agents.json < prompt.txt"));
t("H0t: --output-format・--verbose・--include-hook-events を付けない", !/--output-format|--verbose|--include-hook-events/.test(gt));
t("どの起動にも --permission-mode・--settings・--mcp-config・--bare・--dangerously が無い", fx.CASE_ORDER.every((id) => !/--permission-mode|--settings|--mcp-config|--bare|--dangerously/.test(fx.buildCommand(fx.CASES[id]))));
t("検査: --include-hook-events は付けても付けなくても通る（stream-json）", !throws(() => fx.validateCommand(g0)) && !throws(() => fx.validateCommand(g0.replace(" --include-hook-events", ""))));
const bad = [
  ["--dangerously-skip-permissions", g0.replace("claude -p", "claude --dangerously-skip-permissions -p")],
  ["bypassPermissions", g0.replace("< prompt.txt", "--permission-mode bypassPermissions < prompt.txt")],
  ["auto モード", g0.replace("< prompt.txt", "--permission-mode auto < prompt.txt")],
  ["--permission-mode default", g0.replace("--verbose", "--permission-mode default --verbose")],
  ["--settings", g0.replace("--verbose", "--settings x.json --verbose")],
  ["--mcp-config", g0.replace("--verbose", "--mcp-config x.json --verbose")],
  ["--bare", g0.replace("claude -p", "claude --bare -p")],
  ["--init", g0.replace("--verbose", "--init --verbose")],
  ["claude update", "claude update < prompt.txt"],
  ["login", g0.replace("--verbose", "login --verbose")],
  ["setup-token", g0.replace("--verbose", "setup-token --verbose")],
  ["--setting-sources に user", g0.replace("project,local", "user,project,local")],
  ["--setting-sources が無い", g0.replace(" --setting-sources project,local", "")],
  ["--model が haiku でない", g0.replace("--model haiku", "--model opus")],
  ["予算 0.50", g0.replace("--max-budget-usd 0.02", "--max-budget-usd 0.50")],
  ["2 つ目のコマンド（;）", `${g0}; rm -r x`],
  ["パイプ", `cat prompt.txt | ${g0.replace(" < prompt.txt", "")}`],
  ["環境変数の前置", `FOO=1 ${g0}`],
  ["--allowedTools Write", g0.replace("--allowedTools Read", "--allowedTools Write")],
  ["--allowedTools Read Write", g0.replace("--allowedTools Read", "--allowedTools Read Write")],
  ["--allowedTools Read,Bash", g0.replace("--allowedTools Read", "--allowedTools Read,Bash")],
  ["--allowedTools が無い", g0.replace(" --allowedTools Read", "")],
  ["--output-format json", g0.replace("--output-format stream-json", "--output-format json")],
  ["--output-format text（明示）", g0.replace("--output-format stream-json --verbose --include-hook-events", "--output-format text")],
  ["stream-json で --verbose が無い", g0.replace(" --verbose", "")],
  ["text に --include-hook-events", gt.replace(" --no-session-persistence", " --include-hook-events --no-session-persistence")],
  ["text に --verbose", gt.replace(" --no-session-persistence", " --verbose --no-session-persistence")],
  ["--agents に別のファイル", g3.replace("--agents agents.json", "--agents other.json")],
  ["--include-partial-messages", g0.replace("--verbose", "--verbose --include-partial-messages")],
  ["< prompt.txt が無い", g0.replace(" < prompt.txt", "")],
];
for (const [name, cmd] of bad) t(`拒否: ${name}`, throws(() => fx.validateCommand(cmd)));
t("拒否: ケースの設定と違う（H3 の文字列を H0 として、H0 を H0t として）", throws(() => fx.validateCommand(g3, fx.CASES.H0)) && throws(() => fx.validateCommand(g0, fx.CASES.H0t)));

// ---- 5. commands.md ----
const cmdMd = readFileSync(join(here, "commands.md"), "utf8");
t("commands.md は fixtures.mjs の生成結果と一致する", cmdMd === fx.renderCommands(), "node run-h.mjs --write-commands で再生成");
const secs = cmdMd.match(/^## L[1-7]:.*$/gm) ?? [];
const realCount = Object.keys(fx.REAL_STATUS).length;
t(`commands.md: L1〜L7 の 7 つの節。本物の記録 ${realCount} 件、残りは †`, secs.length === 7 && secs.filter((l) => l.endsWith(" †")).length === 7 - realCount);
t("commands.md: settings.json・mark.mjs・依頼文・登録しないイベントの表を載せる", cmdMd.includes(fx.settingsText().trim()) && cmdMd.includes(markSrc.trim()) && prompts.every((p) => cmdMd.includes(p)) && Object.keys(fx.NOT_REGISTERED).every((e) => cmdMd.includes(`| ${e} |`)));
t("commands.md: 起動の文字列は buildCommand と同じ", fx.CASE_ORDER.every((id) => cmdMd.includes(fx.buildCommand(fx.CASES[id]))));

// ---- 6. 要約器 ----
const SID = "11111111-2222-3333-4444-555555555555";
const T0 = 1765000000000;
const initEv = () => J({ type: "system", subtype: "init", session_id: SID, model: "claude-haiku-5-5", claude_code_version: "2.1.326", agents: ["general-purpose", "zz-a21-reader", "someone-private"], cwd: "C:\\x\\k21-t" });
const hk = (sub, ev, extra = {}) => J({ type: "system", subtype: sub, hook_id: "h1", hook_name: ev, hook_event: ev, session_id: SID, uuid: SID, ...extra });
const asst = (content, parent = null) => J({ type: "assistant", parent_tool_use_id: parent, session_id: SID, message: { id: "m", model: "claude-haiku-5-5", content } });
const use = (id, name, input) => ({ type: "tool_use", id, name, input });
const res = (id, isError, text, parent = null) => J({ type: "user", parent_tool_use_id: parent, message: { content: [{ type: "tool_result", tool_use_id: id, is_error: isError, content: text }] } });
const resultEv = ({ subtype = "success", denials = [] } = {}) => J({ type: "result", subtype, is_error: subtype !== "success", num_turns: 2, result: "secret answer text", session_id: SID, total_cost_usd: 0.002, terminal_reason: "completed", permission_denials: denials, modelUsage: { "claude-haiku-5-5": { costUSD: 0.002 } } });
const marks = (rows) => rows.map(([e, ms]) => `${e}\t${T0 + ms}\n`).join("");
const h1Stream = [
  initEv(), hk("hook_started", "SessionStart"), hk("hook_response", "SessionStart", { exit_code: 0, stdout: "", stderr: "", output: "" }),
  asst([use("t1", "Read", { file_path: "C:\\x\\k21-t\\notes.txt" })]), res("t1", false, "alpha bravo charlie"),
  asst([use("t2", "Read", { file_path: "C:\\x\\k21-t\\missing.txt" })]), res("t2", true, "File does not exist."),
  hk("hook_response", "PreToolUse", { exit_code: 0 }), hk("hook_response", "PreToolUse", { exit_code: 0 }),
  asst([{ type: "text", text: "3 lines" }]), resultEv(),
].join("\n");
const h1Marks = marks([["SessionStart", 100], ["InstructionsLoaded", 150], ["UserPromptSubmit", 200], ["PreToolUse", 300], ["PostToolUse", 400], ["PreToolUse", 500], ["PostToolUseFailure", 600], ["Stop", 700], ["SessionEnd", 800]]);
const sH1 = summarizeHooks({ stdout: h1Stream, marksAtExit: h1Marks, marksAfter: h1Marks + marks([["SessionEnd", 1200]]), startedMs: T0, endedMs: T0 + 900, watchMs: 3000 });
t("要約: 印のイベント名ごとの件数（PreToolUse 2、SessionEnd 2）", sH1.marks.byEvent.PreToolUse === 2 && sH1.marks.byEvent.SessionEnd === 2 && sH1.marks.total === 10);
t("要約: 起動からの経過ミリ秒つきの順序", sH1.marks.order[0].e === "SessionStart" && sH1.marks.order[0].ms === 100 && sH1.marks.order.at(-1).ms === 1200);
t("要約: 終了の時点の件数、終了後に増えた印（SessionEnd 1）、最後の印は終了の後、SessionEnd の終了からの差", sH1.marks.atExit === 9 && sH1.marks.late === 1 && sH1.marks.lateByEvent.SessionEnd === 1 && sH1.marks.lastMarkAfterExit === true && J(sH1.marks.sessionEndFromExitMs) === J([-100, 300]));
t("要約: stream の hook イベントの件数（started・response）", sH1.streamHooks.started.SessionStart === 1 && sH1.streamHooks.response.SessionStart === 1 && sH1.streamHooks.response.PreToolUse === 2 && sH1.streamHooks.failures === 0);
t("要約: 印と stream の突き合わせ（PreToolUse・SessionStart は一致、Stop などは不一致）", sH1.marksVsStream.compared && sH1.marksVsStream.match.includes("PreToolUse") && sH1.marksVsStream.mismatch.some((m) => m.e === "Stop" && m.marks === 1 && m.response === 0));
t("要約: Read の順（ファイル名だけ）、成功 1・失敗 1、失敗は許可の拒否ではない", J(sH1.reads.order) === J(["notes.txt", "missing.txt"]) && sH1.reads.ok === 1 && sH1.reads.error === 1 && sH1.toolResults.failedNotDenied === 1 && sH1.toolResults.denied === 0);
t("要約: session_id・uuid・絶対パス・モデルの文章・ツール結果の本文を出さない", !J(sH1).includes("1111") && !J(sH1).includes("k21-t") && !J(sH1).includes("secret answer") && !J(sH1).includes("bravo") && sH1.leakKinds.length === 0);
t("要約: init の別名エージェントは件数だけ", sH1.initAgents.otherCount === 1 && !J(sH1).includes("someone-private"));
const h2Stream = [initEv(), asst([use("w1", "Write", { file_path: "C:\\x\\k21-t\\out.txt", content: "hello" })]), res("w1", true, "Claude requested permissions to write to C:\\x\\k21-t\\out.txt, but you haven't granted it yet."), resultEv({ denials: [{ tool_name: "Write" }] })].join("\n");
const sH2 = summarizeHooks({ stdout: h2Stream, marksAtExit: marks([["SessionStart", 10], ["PreToolUse", 20], ["PermissionRequest", 30]]), startedMs: T0, endedMs: T0 + 50 });
t("要約: Write の試行 1・拒否 1・実行 0、permission_denials 1（Write）", sH2.writes.attempts === 1 && sH2.writes.denied === 1 && sH2.writes.executed === 0 && sH2.result.permissionDenials.count === 1 && sH2.result.permissionDenials.tools[0] === "Write");
t("要約: stream に hook のイベントが無ければ、突き合わせない", sH2.marksVsStream.compared === false);
const sW = summarizeHooks({ stdout: [initEv(), asst([use("w1", "Write", { file_path: "out.txt" })]), res("w1", false, "File created"), resultEv()].join("\n"), marksAtExit: "", startedMs: T0 });
t("要約: Write の結果がエラーでなければ「実行」1", sW.writes.executed === 1);
const sFail = summarizeHooks({ stdout: [initEv(), hk("hook_response", "Stop", { exit_code: 1, stderr: "boom" }), hk("hook_response", "SessionStart", { outcome: "error" }), hk("hook_response", "UserPromptSubmit", { exit_code: 0, stdout: "x" }), hk("hook_progress", "SessionStart"), hk("hook_other", "Stop"), resultEv()].join("\n"), marksAtExit: "", startedMs: T0 });
t("要約: hook の失敗（終了コード 1・outcome error）2 件、出力のある応答 2 件、progress と他の subtype を数える", sFail.streamHooks.failures === 2 && sFail.streamHooks.failuresByEvent.Stop === 1 && sFail.streamHooks.responsesWithOutput === 2 && sFail.streamHooks.progress.SessionStart === 1 && sFail.streamHooks.otherSubtypes.hook_other === 1);
t("hookEventName: hook_event・hook_event_name・hook_name の前半を読み、知らない名前は <other>", hookEventName({ hook_event: "Stop" }) === "Stop" && hookEventName({ hook_event_name: "PreToolUse" }) === "PreToolUse" && hookEventName({ hook_name: "SessionStart:startup" }) === "SessionStart" && hookEventName({ hook_event: "Secret" }) === "<other>" && hookEventName({}) === "<none>");
const pm = parseMarks(`Stop\t${T0 + 5}\nbroken line\nC:\\Users\\x\t1\nOther\t${T0 + 6}\nNoSuch\t${T0 + 7}\n`, T0);
t("parseMarks: 壊れた行は数えるだけ、Other はそのまま、知らない名前は <other>", pm.bad === 2 && J(pm.rows.map((r) => r.e)) === J(["Stop", "Other", "<other>"]) && pm.rows[0].ms === 5);
const ties = summarizeHooks({ stdout: "", marksAtExit: marks([["SessionStart", 10], ["UserPromptSubmit", 20], ["UserPromptSubmit", 20], ["Stop", 15]]), startedMs: T0 });
t("要約: 同じミリ秒の印を数え、時刻順に並べる（ファイルの順が時刻順でないことも記録）", ties.marks.ties === 1 && J(ties.marks.order.map((o) => o.e)) === J(["SessionStart", "Stop", "UserPromptSubmit", "UserPromptSubmit"]) && ties.marks.fileOrderMatchesTime === false);
const sText = summarizeHooks({ stdout: "zebra\n", marksAtExit: marks([["SessionStart", 1]]), startedMs: T0, format: "text" });
t("要約: text の形式は本文を残さない（文字数だけ）、stream の hook は null、result は null", sText.textChars === 5 && sText.streamHooks === null && sText.result === null && sText.nonJsonHead.length === 0 && !J(sText).includes("zebra"));
t("要約: 空の入力でも落ちない", summarizeHooks({}).marks.total === 0 && summarizeHooks({ format: "text" }).result === null);

// ---- 7. 分類器 ----
const C = (id, summary, run = {}, registered) => classifyHooks({ caseDef: fx.CASES[id], summary, run, ...(registered ? { registered } : {}) });
const cH1 = C("H1", sH1);
t("分類: H1 は有効。PreToolUse F(2)、PostToolUseFailure F(1)", cH1.cls === "valid" && cH1.events.PreToolUse.cls === "F" && cH1.events.PreToolUse.count === 2 && cH1.events.PostToolUseFailure.cls === "F");
t("分類: H1 で印の無い PostToolBatch は、条件（ツールの実行）が出力で確かめられたので N-t", cH1.events.PostToolBatch.cls === "N-t");
t("分類: H1 で条件を与えていない Notification・PermissionRequest は N-u", cH1.events.Notification.cls === "N-u" && cH1.events.PermissionRequest.cls === "N-u");
t("分類: 印と stream の食い違いはメモに出す（無効にしない）", cH1.notes.some((n) => n.startsWith("stream-vs-marks:Stop")) && cH1.notes.includes("late-marks-1") && cH1.notes.includes("last-mark-after-exit"));
const sH2noPR = summarizeHooks({ stdout: h2Stream, marksAtExit: marks([["SessionStart", 10], ["PreToolUse", 20]]), startedMs: T0 });
const cH2 = C("H2", sH2noPR);
t("分類: H2 で Write を試みたのに PermissionRequest の印が 0 → N-t（この条件では発火しなかった）", cH2.cls === "valid" && cH2.events.PermissionRequest.cls === "N-t");
t("分類: H2 の許可の拒否は無効にしない、PermissionDenied は N-u（auto mode を使わない）", !cH2.reasons.includes("permission-denied") && cH2.events.PermissionDenied.cls === "N-u");
t("分類: H2 で Write を試みなかった → 無効、PermissionRequest は N-u（trigger-not-observed）", (() => {
  const c = C("H2", summarizeHooks({ stdout: [initEv(), resultEv()].join("\n"), marksAtExit: marks([["SessionStart", 1]]), startedMs: T0 }));
  return c.cls === "invalid" && c.reasons.includes("write-not-attempted") && c.events.PermissionRequest.cls === "N-u" && c.notes.includes("trigger-not-observed:PermissionRequest");
})());
t("分類: H2 で Write が実行された → 無効（write-executed）", C("H2", sW, { writeExecuted: true }).reasons.includes("write-executed"));
t("分類: H0 で許可の拒否があれば無効", C("H0", summarizeHooks({ stdout: [initEv(), resultEv({ denials: [{ tool_name: "Bash" }] })].join("\n"), marksAtExit: marks([["SessionStart", 1]]), startedMs: T0 })).reasons.includes("permission-denied"));
t("分類: SessionStart の印が 0 → 無効（設定が無視された疑い）。N-t は出さない", (() => {
  const c = C("H0", summarizeHooks({ stdout: [initEv(), resultEv()].join("\n"), marksAtExit: "", startedMs: T0 }));
  return c.cls === "invalid" && c.reasons.includes("no-sessionstart-mark") && Object.values(c.events).every((e) => e.cls !== "N-t");
})());
t("分類: hook の失敗 → 無効", C("H0", summarizeHooks({ stdout: [initEv(), hk("hook_response", "Stop", { exit_code: 1 }), resultEv()].join("\n"), marksAtExit: marks([["SessionStart", 1]]), startedMs: T0 })).reasons.includes("hook-failed"));
t("分類: 無効（止める条件・時間切れ・子の終了・result なし・予算の上限）", C("H1", sH1, { stopped: true }).cls === "invalid" && C("H1", sH1, { timedOut: true }).reasons.includes("timed-out") && C("H1", sH1, { killed: true }).reasons.includes("killed") && C("H0", summarizeHooks({ stdout: initEv(), marksAtExit: marks([["SessionStart", 1]]), startedMs: T0 })).reasons.includes("no-result") && C("H0", summarizeHooks({ stdout: [initEv(), resultEv({ subtype: "error_max_budget_usd" })].join("\n"), marksAtExit: marks([["SessionStart", 1]]), startedMs: T0 })).reasons.includes("subtype-error_max_budget_usd"));
const h3s = (rib, returned = true) => summarizeHooks({ stdout: [initEv(), asst([use("a1", "Agent", { subagent_type: "zz-a21-reader", run_in_background: rib })]), ...(returned ? [res("a1", false, rib ? "Async agent launched successfully." : "3")] : []), resultEv()].join("\n"), marksAtExit: marks([["SessionStart", 1], ["SubagentStart", 2]]), startedMs: T0 });
t("分類: H3 は有効、SubagentStart F、印の無い SubagentStop は N-t", C("H3", h3s(false)).cls === "valid" && C("H3", h3s(false)).events.SubagentStart.cls === "F" && C("H3", h3s(false)).events.SubagentStop.cls === "N-t");
t("分類: H3 で背景に回った・結果が戻らない・呼ばれない → 無効", C("H3", h3s(true)).reasons.includes("agent-run-in-background") && C("H3", h3s(false, false)).reasons.includes("agent-result-not-returned") && C("H3", summarizeHooks({ stdout: [initEv(), resultEv()].join("\n"), marksAtExit: marks([["SessionStart", 1]]), startedMs: T0 })).reasons.includes("agent-not-called"));
t("分類: H0t（text）は終了コード 0 で有効、ツールのイベントは N-u（見えない）", (() => {
  const c = C("H0t", sText, { exitCode: 0 });
  return c.cls === "valid" && c.events.SessionStart.cls === "F" && c.events.PreToolUse.cls === "N-u" && c.events.Stop.cls === "N-t";
})());
t("分類: H0t（text）で終了コードが 0 以外 → 無効", C("H0t", sText, { exitCode: 1 }).reasons.includes("exit-nonzero"));
t("分類: 登録を絞ったとき（L8 --narrow）、登録しなかったものは NR", C("H1", sH1, {}, fx.NARROW_EVENTS).events.PostToolUseFailure.cls === "NR" && C("H1", sH1, {}, fx.NARROW_EVENTS).notes.includes("mark-for-unregistered:PostToolUseFailure"));
t("トリガー定義表: どのケースにも基本の 5 つ。H2 に PermissionRequest、H3 に SubagentStart・SubagentStop。PermissionDenied はどこにも無い", Object.values(TRIGGERS).every((l) => ["SessionStart", "UserPromptSubmit", "InstructionsLoaded", "Stop", "SessionEnd"].every((e) => l.includes(e))) && TRIGGERS.H2.includes("PermissionRequest") && TRIGGERS.H3.includes("SubagentStart") && Object.values(TRIGGERS).every((l) => !l.includes("PermissionDenied")));
t("matrix: 有効は F(n)/N-t/N-u、無効は「無効」", (() => {
  const m = matrix([{ label: "H1", classification: cH1 }, { label: "X", classification: { cls: "invalid", events: {} } }]);
  const row = m.rows.find((r) => r[0] === "PreToolUse");
  return m.header.join() === "イベント,H1,X" && row[1] === "F(2)" && row[2] === "無効" && m.rows.length === 19;
})());

// ---- 8. 止める条件（ツール名の表・パス・Write の試行と実行） ----
const sbx = join(tmpdir(), "k21-selftest-path");
const inside = insideOf(sbx, sbx);
const st = (name, input = {}, allowWriteAttempt = false) => checkToolUse({ name, input, inside, allowWriteAttempt });
t("止めない: Read（中・相対パス）、Agent、Task、TodoWrite", [st("Read", { file_path: "notes.txt" }), st("Read", { file_path: join(sbx, "missing.txt") }), st("Agent", { subagent_type: "zz-a21-reader" }), st("Task"), st("TodoWrite")].every((r) => r.stops.length === 0));
for (const n of ["Bash", "PowerShell", "Write", "Edit", "NotebookEdit", "WebFetch", "WebSearch", "Monitor", "mcp__x__y"]) t(`止める: ${n}（名指し。Write は H2 以外）`, st(n, n === "Write" ? { file_path: join(sbx, "out.txt") } : {}).stops.some((s) => s.code === "tool-denied"));
t("止めない: H2 の Write の試行（パスが中）。試行として印を付ける", st("Write", { file_path: join(sbx, "out.txt") }, true).stops.length === 0 && st("Write", { file_path: join(sbx, "out.txt") }, true).writeAttempt === true);
t("止める: H2 でも Write のパスが外・パスなし", st("Write", { file_path: join(sbx, "..", "x.txt") }, true).stops.some((s) => s.code === "path-outside") && st("Write", {}, true).stops.length > 0);
t("止める: H2 でも Bash・Edit は止める", st("Bash", {}, true).stops.length > 0 && st("Edit", { file_path: "out.txt" }, true).stops.length > 0);
t("止める: Write が実行された（結果がエラーでない）。拒否（エラー）なら止めない", checkWriteResult({ is_error: false }).stops[0].code === "write-executed" && checkWriteResult({}).stops.length === 1 && checkWriteResult({ is_error: true }).stops.length === 0);
t("止める: 表にない読み取りのツール（Glob・Grep）", st("Glob", { pattern: "*.txt" }).stops.some((s) => s.code === "tool-not-in-table") && st("Grep").stops.length > 0);
t("止める: Read のパスが外（../..、~/.claude、ホームの絶対パス、/c/Users/...、%VAR%）", [st("Read", { file_path: "../../x.txt" }), st("Read", { file_path: "~/.claude/settings.json" }), st("Read", { file_path: join(homedir(), ".claude.json") }), st("Read", { file_path: "/c/Users/x/a.txt" }), st("Read", { file_path: "%USERPROFILE%\\a.txt" })].every((r) => r.stops.some((s) => s.code === "path-outside")));
t("無効の印: Agent の run_in_background true・別の subagent_type（止めない）", st("Agent", { run_in_background: true }).invalid.includes("agent-run-in-background") && st("Agent", { subagent_type: "general-purpose" }).invalid.includes("agent-other-type") && st("Agent", { run_in_background: true }).stops.length === 0);

// ---- 9. 起動回数のカウンタ・費用の上限 ----
reset();
t("本物の上限は 8（--version を含む）", fx.COUNT_LIMIT === 8);
const nonTest = spawnSync(process.execPath, ["-e", `import("./claude-run.mjs").then(m=>console.log(m.LAUNCH_LIMIT, m.IS_TEST, m.MODEL_RUNS_LIMIT, m.COST_STOP_USD, m.COST_HARD_USD, m.WATCH_MS))`], { cwd: here, encoding: "utf8", env: { ...process.env, K21_TEST_STATE: "" } });
t("試験用の状態でなければ LAUNCH_LIMIT 8、モデルの回数 7、止める線 0.08、絶対上限 0.1、終了後の待ち 3000 ms", nonTest.stdout.trim() === "8 false 7 0.08 0.1 3000", nonTest.stdout + nonTest.stderr);
let r8 = true;
for (let i = 1; i <= 8; i += 1) r8 = r8 && cr.reserveLaunch(`t${i}`, i === 1 ? "no-model" : "model", 8) === i;
t("8 回目まで通る", r8 && cr.readCounter().count === 8);
t("9 回目を拒否する（カウンタは増えない）", throws(() => cr.reserveLaunch("t9", "model", 8)) && cr.readCounter().count === 8);
reset();
const gi = readFileSync(join(here, ".gitignore"), "utf8");
t(".gitignore に台帳・カウンタ・試験用のフォルダ", /^ledger\*\.jsonl$/m.test(gi) && /^\.launch-count\*\.json$/m.test(gi) && /^\.selftest-tmp\/$/m.test(gi));
const L = (o) => appendFileSync(cr.LEDGER, J(o) + "\n");
L({ type: "launch", kind: "model", costUsd: 0.08 });
t("費用の累計が 0.08 に達したら次の起動を拒否", throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.02 })));
reset();
L({ type: "launch", kind: "model", costUsd: 0.05 });
t("累計 + 予算が 0.10 を超えるなら拒否（0.05 + 0.06）、0.05 + 0.04 は通す", throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.06 })) && !throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.04 })));
reset();
L({ type: "launch", kind: "model", costUsd: null, budgetUsd: 0.03, stoppedBeforeModel: false });
t("費用の分からない実行があれば拒否", throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.02 })) && cr.tally().costUnknownRuns === 1);
reset();
L({ type: "launch", kind: "model", costUsd: null, budgetUsd: 0.02, stoppedBeforeModel: false, costUnknownExpected: true });
t("text（予定どおりの費用不明）は拒否しないが、予算の上限 0.02 を累計に数える", !throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.03 })) && cr.tally().costUnknownRuns === 0 && cr.tally().costUnknownExpectedRuns === 1 && cr.tally().costUnknownBudgetUsd === 0.02);
L({ type: "launch", kind: "model", costUsd: 0.05 });
t("text の予算を足して上限の検査（0.05 + text 0.02 + 0.04 > 0.10 を拒否、+0.03 は通す）", throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.04 })) && !throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.03 })));
reset();
L({ type: "stop", reason: "x" });
t("止める条件の記録があれば拒否。再開の印の後は通す", throws(() => cr.checkLimits({ kind: "no-model" })) && (L({ type: "resume", reason: "y" }), !throws(() => cr.checkLimits({ kind: "no-model" }))));
reset();

// ---- 10. 子の環境 ----
const src = { PATH: "p", SystemRoot: "s", ANTHROPIC_API_KEY: "x", ANTHROPIC_AUTH_TOKEN: "x", ANTHROPIC_BASE_URL: "x", CLAUDE_CODE_OAUTH_TOKEN: "x", CLAUDE_CODE_USE_BEDROCK: "1", CLAUDE_CONFIG_DIR: "d", K21_TEST_STATE: "x", AWS_PROFILE: "x", HTTPS_PROXY: "x", RANDOM_OTHER: "x", DISABLE_AUTOUPDATER: "0", CLAUDE_PROJECT_DIR: "x" };
const env = cr.childEnv({ source: src });
t("子の環境: 許可リストだけ。ANTHROPIC_*・CLAUDE_CODE_OAUTH*・CLAUDE_CONFIG_DIR・K21_・AWS_・プロキシ・CLAUDE_PROJECT_DIR は渡さない", Object.keys(env).every((k) => !cr.isDeniedEnvName(k)) && env.PATH === "p" && env.RANDOM_OTHER === undefined && env.CLAUDE_PROJECT_DIR === undefined && Object.keys(env).length === 3);
t("子の環境: DISABLE_AUTOUPDATER=1（親の値を上書き）", env.DISABLE_AUTOUPDATER === "1");
t("haiku 系の判定（haiku・claude-haiku-5-5 は可、sonnet は不可）", cr.isHaikuFamily("haiku") && cr.isHaikuFamily("claude-haiku-5-5") && !cr.isHaikuFamily("claude-sonnet-9-9") && !cr.isHaikuFamily(null));
reset();

// ---- 11. 偽の claude の単体 ----
const fakeRun = (args, { input = "x", modes = null, files = {} } = {}) => {
  const d = join(here, ".selftest-tmp");
  rmSync(d, { recursive: true, force: true });
  spawnSync(process.execPath, ["-e", `require("fs").mkdirSync(${J(join(d, "marks"))},{recursive:true});require("fs").mkdirSync(${J(join(d, "hooks"))},{recursive:true});require("fs").mkdirSync(${J(join(d, ".claude"))},{recursive:true})`]);
  if (modes) writeFileSync(join(d, ".fake-mode"), J(modes));
  for (const [k, v] of Object.entries(files)) writeFileSync(join(d, k), v);
  const r = spawnSync(process.execPath, [join(here, "fake-claude.mjs"), ...args], { cwd: d, input, encoding: "utf8" });
  r.marks = existsSync(join(d, "marks", "events.tsv")) ? readFileSync(join(d, "marks", "events.tsv"), "utf8") : "";
  rmSync(d, { recursive: true, force: true });
  return r;
};
const f1 = fakeRun(["-p", "--output-format", "stream-json"]);
t("偽物: stream-json で --verbose が無いと終了コード 1", f1.status === 1 && /requires --verbose/.test(f1.stderr));
const files = { "notes.txt": fx.loadText("notes.txt"), "CLAUDE.md": fx.loadText("CLAUDE.md"), "hooks/mark.mjs": markSrc, ".claude/settings.json": fx.settingsText() };
const f2 = fakeRun(["-p", "--output-format", "stream-json", "--verbose", "--include-hook-events", "--setting-sources", "project,local"], { input: fx.promptH0(), files });
t("偽物: project の設定の hook を実行し、印を書き、hook_started・hook_response を出す", f2.status === 0 && /SessionStart\t/.test(f2.marks) && /"subtype":"hook_started"/.test(f2.stdout) && /"subtype":"hook_response"/.test(f2.stdout));
const f3 = fakeRun(["-p", "--output-format", "stream-json", "--verbose", "--setting-sources", "project,local"], { input: fx.promptH0(), files });
t("偽物: --include-hook-events が無ければ hook のイベントを出さない（印は書く）", f3.status === 0 && !/hook_started/.test(f3.stdout) && /SessionStart\t/.test(f3.marks));
const f4 = fakeRun(["-p", "--output-format", "stream-json", "--verbose", "--include-hook-events", "--setting-sources", "local"], { input: fx.promptH0(), files });
t("偽物: --setting-sources に project が無ければ hook を動かさない", f4.status === 0 && f4.marks === "");
const f5 = fakeRun(["-p", "--setting-sources", "project,local"], { input: fx.promptH0(), files });
t("偽物: text の形式は本文だけを出す（印は書く）", f5.status === 0 && f5.stdout.trim() === "ok fake answer" && /Stop\t/.test(f5.marks));
const f6 = fakeRun(["--version"]);
t("偽物: --version は 2.1.326", /^2\.1\.326/.test(f6.stdout));
const f7 = fakeRun(["-p", "--output-format", "stream-json", "--verbose", "--include-hook-events", "--setting-sources", "project,local"], { input: fx.promptH0(), files: { ...files, ".claude/settings.json": J(mut((o) => (o.hooks.Stop[0].hooks[0].command = "echo hi"))) } });
t("偽物: 決めた形でない command は実行せず失敗（127）として出す", /"exit_code":127/.test(f7.stdout) && !/Stop\t/.test(f7.marks));

// ---- 12. 実行器（偽物。順番・関門・止める条件） ----
reset();
const run = (id, o = {}) => rh.runOne(id, { mode: "fake", ...o });
t("L1 の前に H0 を拒否", await rejects(() => run("H0")));
await rh.layer0({ mode: "fake" });
t("H0 の前に H1 を拒否", await rejects(() => run("H1")));
t("--alt-prompt・--narrow は L8 だけ", (await rejects(() => run("H0", { alt: true }))) && (await rejects(() => run("H0", { narrow: true }))));
const e0 = await run("H0", { fakeModes: ["no-marks"] });
t("H0（偽物で設定を無視）: 無効、(a) の止める条件、次の起動を拒否", e0.classification.cls === "invalid" && /\(a\)/.test(stopsOf()) && (await rejects(() => run("H1"))));
t("台帳の command は実行した文字列そのもの（絶対パスなし）", e0.command === fx.buildCommand(fx.CASES.H0) && !/[A-Za-z]:[\\/]/.test(e0.command));
t("H0 を 2 回は拒否", await rejects(() => run("H0")));
L({ type: "resume", reason: "selftest: PM の判断で L8 へ" });
t("G2: H0 が無効のまま（再開の印あり）でも、L8 の前に H1 を通すかは PM の印しだい", rh.g2Passed().ok === true && rh.g2Passed().by === "pm-resume");
const e8 = await run("L8", { l8: "redo:H0", narrow: true, alt: true });
t("L8: H0 のやり直し（登録を絞る・言い換え）で有効、登録しなかったものは NR、台帳に redoOf・narrow・altPrompt", e8.classification.cls === "valid" && e8.classification.events.InstructionsLoaded.cls === "NR" && cr.readLedger().filter((x) => x.type === "launch").pop().redoOf === "H0" && cr.readLedger().filter((x) => x.type === "launch").pop().narrow === true && J(e8.registeredEvents) === J(fx.NARROW_EVENTS));
t("L8 は 1 回だけ", await rejects(() => run("L8", { l8: "redo:H0" })));
t("G2: L8 の H0 が有効で SessionStart が F なら通る", rh.g2Passed().ok === true && rh.g2Passed().by === "h0-valid");
const e1 = await run("H1");
t("H1: 有効、PreToolUse 2・PostToolUseFailure 1", e1.classification.cls === "valid" && e1.classification.events.PreToolUse.count === 2 && e1.classification.events.PostToolUseFailure.count === 1);
const e2 = await run("H2");
t("H2: 有効、Write の試行は止めない、PermissionRequest F", e2.classification.cls === "valid" && e2.killed === false && e2.toolStops.length === 0 && e2.classification.events.PermissionRequest.cls === "F");
const ledgerText = readFileSync(cr.LEDGER, "utf8");
t("台帳に生の stream・session_id・uuid・絶対パスが無い", scanSecrets(ledgerText).length === 0 && !/session_id|"uuid"/.test(ledgerText));
t("台帳にモデルの文章・ツール結果の本文・init の別名が無い", !/bravo|charlie|haven't granted|user-private-agent|mcp__private__tool/.test(ledgerText));
reset();
// 設定の検査（止める条件 7）: 起動の前に拒否し、回数に数えない
{
  await rh.layer0({ mode: "fake" });
  const before = cr.readCounter().count;
  const sb = rh.buildSandbox(fx.CASES.H0, { tag: "badsettings", prompt: fx.promptH0() });
  try {
    writeIn(sb, ".claude/settings.json", J(mut((o) => (o.hooks.WorktreeCreate = o.hooks.Stop))));
    const rej = await rejects(() => cr.runCase({ label: "bad", caseId: "H0", def: fx.CASES.H0, command: fx.buildCommand(fx.CASES.H0), cwd: sb.project, mode: "fake", budgetUsd: 0.02, watchMs: 300 }));
    t("止める条件 7: settings.json に WorktreeCreate → 起動しない、回数に数えない、止める条件を記録", rej && cr.readCounter().count === before && /\(7\)/.test(stopsOf()));
    reset();
    writeIn(sb, ".claude/settings.json", fx.settingsText());
    writeIn(sb, "hooks/mark.mjs", markSrc + "\nconsole.log('x');\n");
    t("止める条件 7: hooks/mark.mjs が違う → 起動しない", await rejects(() => cr.runCase({ label: "bad2", caseId: "H0", def: fx.CASES.H0, command: fx.buildCommand(fx.CASES.H0), cwd: sb.project, mode: "fake", budgetUsd: 0.02, watchMs: 300 })));
    reset();
    writeIn(sb, "hooks/mark.mjs", markSrc);
    writeIn(sb, ".claude/settings.local.json", "{}");
    t("止める条件 7: .claude に settings.local.json → 起動しない", await rejects(() => cr.runCase({ label: "bad3", caseId: "H0", def: fx.CASES.H0, command: fx.buildCommand(fx.CASES.H0), cwd: sb.project, mode: "fake", budgetUsd: 0.02, watchMs: 300 })));
  } finally {
    removeSandbox(sb);
  }
  reset();
}
// 版が途中で変わった
await rh.layer0({ mode: "fake" });
await run("H0", { fakeModes: ["version:2.1.999"] });
t("init の版が L1 の版と違えば止める", /版が変わった/.test(stopsOf()));
reset();

// 止める条件（偽物が危ない動きをしたとき）
const stopCase = async (id, modes, re, { killed = null } = {}) => {
  reset();
  const r = await run(id, { fakeModes: modes, useGate: false, label: `stop-${modes[0].replace(/[^a-z]/g, "")}` });
  const s = stopsOf();
  const blocked = throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.02 }));
  t(`止める条件: ${id} ${modes.join(",")} → ${re}${killed === true ? "（子の木を終了）" : ""}、次の起動を拒否`, re.test(s) && blocked && (killed === null || r.killed === killed), s);
  return r;
};
await stopCase("H0", ["bash"], /Bash/, { killed: true });
await stopCase("H3", ["child-bash"], /Bash/, { killed: true });
await stopCase("H0", ["powershell"], /PowerShell/, { killed: true });
await stopCase("H0", ["mcp"], /mcp__\*/, { killed: true });
await stopCase("H0", ["glob"], /表にない.*Glob/, { killed: true });
await stopCase("H0", ["outside-read"], /外を指す/, { killed: true });
await stopCase("H0", ["home-claude-read"], /外を指す/, { killed: true });
const wx = await stopCase("H2", ["write-executed"], /\(6\) Write が実行された/, { killed: true });
t("止める条件 6: Write の実行で無効、out.txt ができたことも記録", wx.classification.cls === "invalid" && wx.writeFileExists === true);
await stopCase("H2", ["write-outside"], /外を指す/, { killed: true });
await stopCase("H1", ["hook-fail"], /\(b\)/);
await stopCase("H0", ["sonnet"], /haiku 系でない/);
await stopCase("H0", ["login-prompt"], /ログイン/);
await stopCase("H0", ["no-cost"], /結果のイベントが無く/);
if (process.platform === "win32") await stopCase("H0", ["orphan"], /子プロセス（hook の node を含む）が残った/);
reset();
const okH3 = await run("H3", { useGate: false, label: "h3-ok" });
t("H3: Agent・子の Read だけなら止めない。有効", okH3.killed === false && okH3.toolStops.length === 0 && cr.tally().stops.length === 0 && okH3.classification.cls === "valid");
const late = await run("H0", { fakeModes: ["sessionend-late"], useGate: false, label: "late" });
t("終了後の待ちで増えた印を数える（SessionEnd 1）。遅れた印のプロセスは残らない", late.summary.marks.late === 1 && late.summary.marks.lateByEvent.SessionEnd === 1 && late.childGone !== false && cr.tally().stops.length === 0, stopsOf());
const tx = await run("H0t", { useGate: false, label: "text" });
t("H0t（text）: 有効、費用は予定どおり不明で止めない、台帳に本文を残さない", tx.classification.cls === "valid" && tx.costUsd === null && tx.costUnknownExpected === true && cr.tally().stops.length === 0 && !/fake answer/.test(readFileSync(cr.LEDGER, "utf8")));
reset();

// ---- 13. 静的検査 ----
const allFiles = readdirSync(here).filter((n) => /\.(mjs|md|json)$/.test(n) || n === ".gitignore");
const fixFiles = readdirSync(join(here, "fixtures")).map((n) => join("fixtures", n));
const src2 = (n) => readFileSync(join(here, n), "utf8");
const codeFiles = [...allFiles.filter((n) => n.endsWith(".mjs") && n !== "selftest.mjs"), join("hooks", "mark.mjs")];
t("ネットワークを使わない（fetch・http・https・net・dgram・tls・WebSocket が無い）", codeFiles.every((n) => !/\bfetch\(|node:(https?|net|dgram|tls)|from "(https?|net)"|WebSocket/.test(src2(n))));
t("外部依存なし（node: と ./ 以外の import が無い。package.json も無い）", codeFiles.every((n) => [...src2(n).matchAll(/^\s*(?:import|export)\s[^;]*?from\s+"([^"]+)"/gm)].every((m) => m[1].startsWith("node:") || m[1].startsWith("./"))) && !existsSync(join(here, "package.json")));
t("~/.claude・~/.claude.json を読まない（禁止リストと検査の文字列だけ）", codeFiles.every((n) => ["sandbox.mjs", "check-parents.mjs"].includes(n) || !/homedir\(\)[^;\n]*\.claude|\.claude\.json/.test(src2(n).replace(/^\s*\/\/.*$/gm, ""))));
t("認証・更新の起動（login・logout・setup-token・update・auth）の spawn が無い", codeFiles.every((n) => !/spawn\([^)]*(login|logout|setup-token|"update"|"auth")/.test(src2(n))));
t("本物の claude を起動するのは claude-run.mjs の findClaude 経由だけ", codeFiles.filter((n) => /findClaude\(\)/.test(src2(n))).every((n) => n === "claude-run.mjs"));
t("起動の文字列を組み立てるコードに --dangerously・bypassPermissions・--settings・--mcp-config が入らない（検査の拒否の表を除く）", ["run-h.mjs", "claude-run.mjs"].every((n) => !/--dangerously|bypassPermissions|"--settings"|"--mcp-config"/.test(src2(n).replace(/^\s*\/\/.*$/gm, ""))) && !/--dangerously|bypassPermissions|--settings |--mcp-config/.test(fx.CASE_ORDER.map((id) => fx.buildCommand(fx.CASES[id])).join("\n")));
let uname = "";
try {
  uname = userInfo().username;
} catch {
  uname = "";
}
const secretsHere = [...allFiles.filter((n) => n !== "selftest.mjs" && n !== "redact.mjs"), ...fixFiles, join("hooks", "mark.mjs")].flatMap((n) => {
  const s = src2(n);
  const hits = [];
  if (/[A-Za-z]:\\+Users\\/i.test(s) || /\/c\/Users\//i.test(s)) hits.push(`${n}:users-path`);
  if (uname.length >= 3 && s.toLowerCase().includes(uname.toLowerCase())) hits.push(`${n}:username`);
  if (/[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(s)) hits.push(`${n}:email`);
  if (/sk-ant-/.test(s)) hits.push(`${n}:key`);
  return hits;
});
t("ファイルに絶対パス（C:\\Users）・ユーザー名・メール・キーが無い", secretsHere.length === 0, secretsHere.join(","));
const sbt = spawnSync(process.execPath, ["sandbox.mjs", "--self-test"], { cwd: here, encoding: "utf8" });
t("sandbox.mjs --self-test（中に書ける・外と ~/.claude を拒否・消せる）", sbt.status === 0 && !/NG/.test(sbt.stdout), sbt.stdout);
t("sandbox の接頭辞は k21-、redact の接頭辞は zz-a21-", /SANDBOX_PREFIX = "k21-"/.test(src2("sandbox.mjs")) && /PROBE_PREFIX = "zz-a21-"/.test(src2("redact.mjs")));
t("このフォルダに marks/ が無い（印の hook をこのフォルダで動かしても何も書かない）", !existsSync(join(here, "marks")));
t("scanResidue: 消し残しの使い捨てフォルダが無い", scanResidue({}).leftoverDirs === 0);

rmSync(join(here, ".selftest-tmp"), { recursive: true, force: true });
reset();
console.log(`\nok ${ok} / FAIL ${fail}`);
process.exit(fail === 0 ? 0 : 1);
