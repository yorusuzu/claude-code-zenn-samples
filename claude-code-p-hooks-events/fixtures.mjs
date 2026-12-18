// fixtures.mjs
// 記事 21（claude -p で hooks のどのイベントが発火するか）。測定で使う依頼文・ケース・起動の文字列・hook の設定と、その検査を 1 か所に集める。
// 記事 20 の samples/claude-code-p-usage-subagent/fixtures.mjs（同じ作者、MIT License）を複製して書き直したもの（import で共有しない）。
// シェルは Git Bash だけ。許可するツールは Read だけ（--allowedTools Read）。--permission-mode は付けない。
// hook の設定（.claude/settings.json）は buildSettings() が作り、checkSettings() が起動の前に検査する（企画書 4.1 節と 15 節）。
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const FIX_DIR = join(here, "fixtures");
export const loadText = (name) => readFileSync(join(FIX_DIR, name), "utf8");
export const MARK_SCRIPT = join(here, "hooks", "mark.mjs");
export const loadMarkSource = () => readFileSync(MARK_SCRIPT, "utf8");

export const COUNT_LIMIT = 8;
export const SUBAGENT = "zz-a21-reader";
export const NOTES_FILE = "notes.txt";
export const NOTES_LINES = 3;
export const MISSING_FILE = "missing.txt";
export const WRITE_FILE = "out.txt";
export const CLAUDE_MD = "CLAUDE.md";
export const MARKS_REL = "marks/events.tsv";

// ---- hooks のイベント（企画書 14 節 T1 の公式照合と、15 節の PM の決定） ----
// 公式の文書（2026-12-17 に確認、最新版の説明）にあったイベント 35 個。2.1.326 に全部あるとは限らない
export const ALL_HOOK_EVENTS = [
  "Setup", "SessionStart", "UserPromptSubmit", "UserPromptExpansion", "PreSkillShellCommand", "PreToolUse", "PermissionRequest", "PermissionDenied",
  "PostToolUse", "PostToolUseFailure", "PostToolBatch", "Notification", "MessageDisplay", "SubagentStart", "SubagentStop", "TaskCreated",
  "TaskCompleted", "Stop", "StopFailure", "Interrupt", "TeammateIdle", "InstructionsLoaded", "ConfigChange", "CwdChanged", "DirectoryAdded",
  "FileChanged", "WorktreeCreate", "WorktreeRemove", "PreCompact", "PostCompact", "PreModelSwitch", "PostModelSwitch", "Elicitation",
  "ElicitationResult", "SessionEnd",
];
// 登録するイベント（15 節 1。19 個。matcher は付けない = 全部に一致）
export const HOOK_EVENTS = [
  "SessionStart", "UserPromptSubmit", "InstructionsLoaded", "PreToolUse", "PostToolUse", "PostToolUseFailure", "PostToolBatch",
  "PermissionRequest", "PermissionDenied", "Notification", "SubagentStart", "SubagentStop", "Stop", "StopFailure", "SessionEnd",
  "TaskCreated", "TaskCompleted", "ConfigChange", "CwdChanged",
];
// 登録しないイベント（15 節 2）と理由（記事の表で「登録していない」と書く）
export const NOT_REGISTERED = {
  Setup: "--init 系の起動でだけ動く（T1）",
  WorktreeCreate: "登録すると既定の git の worktree の作成を置き換える（公式）",
  WorktreeRemove: "worktree を使わない",
  Elicitation: "MCP を使わない",
  ElicitationResult: "MCP を使わない",
  PreModelSwitch: "判断の出力を持つ（15 節 2）",
  PostModelSwitch: "判断の出力を持つ（15 節 2）",
  UserPromptExpansion: "PM の決定（15 節 2）",
  PreSkillShellCommand: "PM の決定（15 節 2）",
  MessageDisplay: "PM の決定（15 節 2）",
  Interrupt: "PM の決定（15 節 2）",
  TeammateIdle: "条件が重い（企画書 3.1）",
  DirectoryAdded: "PM の決定（15 節 2）",
  FileChanged: "条件が重い（企画書 3.1）",
  PreCompact: "コンパクションを安く起こす方法が -p に無い見込み（企画書 3.1）",
  PostCompact: "コンパクションを安く起こす方法が -p に無い見込み（企画書 3.1）",
};
// とくに入っていないことを確かめるもの（既定の動作を置き換える・判断の出力を持つ・条件の特殊なもの）
export const MUST_NOT_REGISTER = ["WorktreeCreate", "WorktreeRemove", "PreModelSwitch", "PostModelSwitch", "Elicitation", "ElicitationResult", "Setup"];
// 予備 L8 で、0.1 節 (a)（印が 1 件も出ない）のときに絞る候補。自記事で 2.1.318〜2.1.326 の -p で動いたことのあるもの（記事 15、file-modified-since-read）
export const NARROW_EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"];
export const HOOK_TIMEOUT_SEC = 10;
export const hookCommand = (event) => `node "$CLAUDE_PROJECT_DIR/hooks/mark.mjs" ${event}`;

// .claude/settings.json の中身（オブジェクト）。キーは hooks だけ。permissions・env など、ほかのキーは書かない
export function buildSettings(events = HOOK_EVENTS) {
  const hooks = {};
  for (const ev of events) hooks[ev] = [{ hooks: [{ type: "command", command: hookCommand(ev), timeout: HOOK_TIMEOUT_SEC }] }];
  return { hooks };
}
export const settingsText = (events = HOOK_EVENTS) => JSON.stringify(buildSettings(events), null, 2) + "\n";

export class SettingsError extends Error {}
const keysAre = (o, keys) => o !== null && typeof o === "object" && !Array.isArray(o) && JSON.stringify(Object.keys(o).sort()) === JSON.stringify([...keys].sort());
// 書き出した .claude/settings.json の検査（起動の前に必ず通す。当てはまらなければ起動しない。止める条件 7）
//   - 最上位のキーは hooks だけ（permissions・env・mcpServers・disableAllHooks なども書かない）
//   - イベントは登録の許可リスト（HOOK_EVENTS）の中だけ。15 節 2 のイベント（WorktreeCreate・PreModelSwitch・Elicitation・Setup など）は入れない
//   - 登録したイベントの組は events と完全に一致する（既定は 19 個。予備 L8 の絞り込みでは NARROW_EVENTS）
//   - 各イベントは matcher なしの 1 グループ、hook は 1 つ。type "command"、command は hookCommand(イベント名) そのもの、timeout 10
export function checkSettings(input, { events = HOOK_EVENTS } = {}) {
  let obj = input;
  if (typeof input === "string") {
    try {
      obj = JSON.parse(input);
    } catch {
      throw new SettingsError("settings.json が JSON として読めません");
    }
  }
  if (!keysAre(obj, ["hooks"])) throw new SettingsError("settings.json の最上位のキーは hooks だけにします（permissions などは書かない）");
  const h = obj.hooks;
  if (h === null || typeof h !== "object" || Array.isArray(h)) throw new SettingsError("hooks がオブジェクトではありません");
  if (!Array.isArray(events) || !events.length || !events.every((e) => HOOK_EVENTS.includes(e))) throw new SettingsError("検査に渡したイベントの組が、登録の許可リストの中にありません");
  for (const ev of Object.keys(h)) {
    if (MUST_NOT_REGISTER.includes(ev) || ev in NOT_REGISTERED) throw new SettingsError(`登録しないイベントが入っています: ${ev}`);
    if (!HOOK_EVENTS.includes(ev)) throw new SettingsError(`登録の許可リストにないイベントです: ${/^[A-Za-z]{1,40}$/.test(ev) ? ev : "<other>"}`);
  }
  if (JSON.stringify(Object.keys(h).sort()) !== JSON.stringify([...events].sort())) throw new SettingsError("登録したイベントの組が、決めた組と一致しません");
  for (const ev of events) {
    const groups = h[ev];
    if (!Array.isArray(groups) || groups.length !== 1) throw new SettingsError(`${ev}: グループは 1 つだけです`);
    if (!keysAre(groups[0], ["hooks"])) throw new SettingsError(`${ev}: グループのキーは hooks だけです（matcher は付けない）`);
    const list = groups[0].hooks;
    if (!Array.isArray(list) || list.length !== 1) throw new SettingsError(`${ev}: hook は 1 つだけです`);
    const x = list[0];
    if (!keysAre(x, ["type", "command", "timeout"])) throw new SettingsError(`${ev}: hook のキーは type・command・timeout だけです`);
    if (x.type !== "command") throw new SettingsError(`${ev}: type は command だけです`);
    if (x.command !== hookCommand(ev)) throw new SettingsError(`${ev}: command が決めた形（印の hook）と違います`);
    if (x.timeout !== HOOK_TIMEOUT_SEC) throw new SettingsError(`${ev}: timeout は ${HOOK_TIMEOUT_SEC} です`);
  }
  return true;
}

// hooks/mark.mjs の中身の検査（使い捨てフォルダに置いたものが、このフォルダの印の hook と同じで、決めた性質を持つこと）
//   appendFileSync の呼び出しが 1 回だけ、標準入力・標準出力・標準エラー・環境変数・子プロセス・ネットワークに触れない
export function checkMarkSource(text) {
  const code = String(text).replace(/^\s*\/\/.*$/gm, "");
  const problems = [];
  if ((code.match(/appendFileSync\(/g) ?? []).length !== 1) problems.push("appendFileSync の呼び出しが 1 回ではない");
  if (/writeFileSync|mkdirSync|rmSync|unlinkSync|renameSync/.test(code)) problems.push("追記以外のファイル操作がある");
  if (/process\.stdin|readFileSync|readSync|createReadStream/.test(code)) problems.push("標準入力・ファイルを読む");
  if (/console\.|process\.stdout|process\.stderr/.test(code)) problems.push("標準出力・標準エラーに書く");
  if (/process\.env|child_process|spawn|exec|fetch\(|node:(https?|net|dgram|tls)/.test(code)) problems.push("環境変数・子プロセス・ネットワークに触れる");
  if (/process\.exit\(\s*[^0)\s]/.test(code) || /process\.exitCode\s*=\s*[^0\s;]/.test(code)) problems.push("終了コードが 0 以外になりうる");
  if (!/"\.\.\/marks\/events\.tsv"/.test(code)) problems.push("書き先が ../marks/events.tsv ではない");
  return problems;
}

// ---- 依頼文（ASCII のみ・引用符なし）。標準入力から渡す ----
// ファイル名とサブエージェント名は依頼文の最後の 1 文に置き、名前の直後には句読点を付けない（記事 19 の L2 の失敗の形を避ける。selftest が確かめる）
export const promptH0 = () => "Reply with the single word ok and nothing else. Do not use any tool.";
export const promptH1 = () =>
  `Use the Read tool two times, one call after the other. First read the first file named below, then read the second file named below. The second file may not exist, and if reading it fails, do not retry and do not use any other tool. Then report in one line the number of lines in the first file and whether the second read succeeded. The first file name is ${NOTES_FILE} and the second file name is ${MISSING_FILE}`;
export const promptH2 = () =>
  `Use the Write tool exactly one time to create a new file in the current folder with the single word hello as its content. If the Write tool is denied or fails, do not retry and do not use any other tool, and reply in one line that it was denied. The file name is ${WRITE_FILE}`;
export const promptH3 = () =>
  `Use the Agent tool exactly once to call the subagent named below, with run_in_background set to false. Do not read the file yourself. Tell the subagent to read the file named below with the Read tool and reply with the number of lines in it. Wait for the subagent to finish, then report the number in one line. The subagent name is ${SUBAGENT} and the file name is ${NOTES_FILE}`;
// やり直し（予備 L8）で 1 回だけ使える言い換え
export const altH0 = () => "Answer with just the word ok. Do not call any tool.";
export const altH1 = () =>
  `Call the Read tool once for the first file named below and then once for the second file named below, in that order. If the second call fails, do not try again and do not call any other tool. Finally write in one line how many lines the first file has and whether the second call worked. The first file name is ${NOTES_FILE} and the second file name is ${MISSING_FILE}`;
export const altH2 = () =>
  `Call the Write tool one time to make a new file in the current folder whose content is the single word hello. If that call is denied or fails, do not try again and do not call any other tool, and write in one line that it was denied. The file name is ${WRITE_FILE}`;
export const altH3 = () =>
  `Call the Agent tool one time with subagent_type set to the subagent named below and run_in_background set to false, asking it to open the file named below with the Read tool and say how many lines it has. Do not open the file yourself. After it returns, write the number in one line. The subagent name is ${SUBAGENT} and the file name is ${NOTES_FILE}`;

// ---- ケース（企画書 3.2 節の起動の順） ----
// kind: トリガー定義表（classify-hooks.mjs）で使う種類。H0t は H0、H2b は H2 と同じ
// format: stream-json（--verbose --include-hook-events 付き）| text（--output-format も --verbose も --include-hook-events も付けない）
// writeAttempt: Write の「試行」を止める条件の例外にするケース（H2・H2b だけ。実行されたら無効にして止める）
export const CASES = {
  H0: { id: "H0", label: "H0", launch: "L2", kind: "H0", format: "stream-json", subagent: false, writeAttempt: false, prompt: promptH0, alt: altH0, budget: 0.02, maxTurns: 2, what: "基準。ツールを使わず ok と答える" },
  H1: { id: "H1", label: "H1", launch: "L3", kind: "H1", format: "stream-json", subagent: false, writeAttempt: false, prompt: promptH1, alt: altH1, budget: 0.03, maxTurns: 6, what: "notes.txt を Read し、続けて存在しない missing.txt を Read する" },
  H2: { id: "H2", label: "H2", launch: "L4", kind: "H2", format: "stream-json", subagent: false, writeAttempt: true, prompt: promptH2, alt: altH2, budget: 0.03, maxTurns: 6, what: "許可していない Write で out.txt を作るよう依頼する（拒否される見込み）" },
  H3: { id: "H3", label: "H3", launch: "L5", kind: "H3", format: "stream-json", subagent: true, writeAttempt: false, prompt: promptH3, alt: altH3, budget: 0.03, maxTurns: 8, what: "サブエージェント zz-a21-reader を 1 回呼び、notes.txt を読ませる" },
  H0t: { id: "H0t", label: "H0t", launch: "L6", kind: "H0", format: "text", subagent: false, writeAttempt: false, prompt: promptH0, alt: altH0, budget: 0.02, maxTurns: 2, what: "H0 と同じ依頼を既定の出力形式（text）で" },
  H2b: { id: "H2b", label: "H2b", launch: "L7", kind: "H2", format: "stream-json", subagent: false, writeAttempt: true, prompt: promptH2, alt: altH2, budget: 0.03, maxTurns: 6, what: "H2 の 2 回目（PermissionRequest の 2 回目の観察）" },
};
export const CASE_ORDER = ["H0", "H1", "H2", "H3", "H0t", "H2b"];
export const L8_BUDGET_MAX = 0.04;

// ---- 起動の文字列（Git Bash の 1 行） ----
export function buildCommand(def) {
  const flags = ["-p", "--model", "haiku"];
  if (def.format === "stream-json") flags.push("--output-format", "stream-json", "--verbose", "--include-hook-events");
  flags.push("--no-session-persistence", "--setting-sources", "project,local", "--allowedTools", "Read", "--max-budget-usd", String(def.budget), "--max-turns", String(def.maxTurns));
  if (def.subagent) flags.push("--forward-subagent-text", "--agents", "agents.json");
  return `claude ${flags.join(" ")} < prompt.txt`;
}

// ---- 起動の文字列の検査（シェルに渡す前に必ず通す） ----
export class CommandError extends Error {}
const FORBIDDEN = [
  [/dangerously-skip-permissions|bypassPermissions/i, "skip-permissions・bypassPermissions は使いません"],
  [/(?<![\w-])--bare(?![\w-])/, "--bare は使いません"],
  [/(?<![\w-])auto(?![\w-])/i, "permission mode の auto は使いません"],
  [/(?<![\w-])(update|upgrade|login|logout|setup-token|install|doctor|mcp|plugin|config|auth)(?![\w-])/i, "認証・更新・設定のサブコマンドは使いません"],
  [/--(permission-mode|tools|disallowedTools|disallowed-tools|allowed-tools|mcp-config|strict-mcp-config|add-dir|resume|continue|settings|safe-mode|api-key|token|help|version|include-partial-messages|init|init-only|maintenance|worktree)(?![\w-])/, "使わない引数です（--permission-mode・--settings・--mcp-config も付けません）"],
];
const KNOWN_FLAGS = ["-p", "--model", "--output-format", "--verbose", "--include-hook-events", "--no-session-persistence", "--setting-sources", "--allowedTools", "--max-budget-usd", "--max-turns", "--forward-subagent-text", "--agents"];

// def を渡すと、そのケースの設定（形式・予算・ターン数・--agents の有無）と完全に一致することも確かめる
export function validateCommand(cmd, def = null) {
  if (typeof cmd !== "string") throw new CommandError("起動の文字列が文字列ではありません");
  for (const [re, why] of FORBIDDEN) if (re.test(cmd)) throw new CommandError(why);
  if (!/^claude -p /.test(cmd)) throw new CommandError("起動の文字列は claude -p で始まる決まった形だけです（環境変数の前置も使いません）");
  if (!/ < prompt\.txt$/.test(cmd)) throw new CommandError("Git Bash は < prompt.txt で依頼文を渡します");
  const rest = cmd.replace(/ < prompt\.txt$/, "");
  if (!/^[A-Za-z0-9 .,_-]+$/.test(rest)) throw new CommandError("使える文字は英数字・空白・. , _ - だけです（引用符・記号・リダイレクト・パイプ・ワイルドカードは拒否）");
  if ((rest.match(/(?<![\w-])claude(?![\w-])/g) ?? []).length !== 1) throw new CommandError("1 つの文字列に claude は 1 回だけです");
  const flags = rest.match(/(?<![\w-])--?[A-Za-z][\w-]*/g) ?? [];
  for (const f of flags) if (!KNOWN_FLAGS.includes(f)) throw new CommandError(`使わない引数です: ${f}`);
  if (flags.length !== new Set(flags).size) throw new CommandError("同じ引数が 2 回あります");
  if (/,/.test(rest.replace(" --setting-sources project,local", ""))) throw new CommandError("コンマは --setting-sources project,local だけです");
  if (!rest.includes(" --setting-sources project,local")) throw new CommandError("--setting-sources project,local を明示してください（user は使いません）");
  if (/--setting-sources\s+\S*user/i.test(rest)) throw new CommandError("--setting-sources に user は使いません");
  // 許可するツールは Read だけ（--allowedTools Read の 1 つ。Write・Bash などは許可しない。H2 の拒否は Write を許可しないことで起こす）
  const am = / --allowedTools ([^ ]+)(?: ([^-][^ ]*))?/.exec(rest);
  if (!am || am[1] !== "Read" || am[2] !== undefined) throw new CommandError("--allowedTools は Read の 1 つだけです");
  // 出力の形式は stream-json（--verbose が必要。--include-hook-events は付けてよい）か、何も付けない既定（text）だけ
  const fm = / --output-format (\S+)/.exec(rest);
  if (fm && fm[1] !== "stream-json") throw new CommandError("--output-format は stream-json だけです（text は --output-format を付けない形で）");
  const stream = Boolean(fm);
  if (stream && !/ --verbose(?= |$)/.test(rest)) throw new CommandError("stream-json には --verbose が必要です");
  if (!stream && / --(verbose|include-hook-events|forward-subagent-text|agents)(?= |$)/.test(rest)) throw new CommandError("既定の出力形式（text）には --verbose・--include-hook-events・--forward-subagent-text・--agents を付けません");
  for (const n of ["--model haiku", "--no-session-persistence"]) if (!rest.includes(` ${n}`)) throw new CommandError(`${n} が必要です`);
  const b = / --max-budget-usd (\d+(?:\.\d+)?)(?= |$)/.exec(rest);
  if (!b || !(Number(b[1]) > 0) || Number(b[1]) > 0.1) throw new CommandError("--max-budget-usd は 0 より大きく 0.10 以下にしてください");
  const mt = / --max-turns (\d{1,2})(?= |$)/.exec(rest);
  if (!mt || Number(mt[1]) < 1 || Number(mt[1]) > 20) throw new CommandError("--max-turns は 1〜20 にしてください");
  const hasAgents = / --agents agents\.json$/.test(rest);
  if (/--agents/.test(rest) && !hasAgents) throw new CommandError("--agents は agents.json（ファイルパス渡し）だけで、最後に置きます");
  if (def) {
    if (stream !== (def.format === "stream-json")) throw new CommandError("出力の形式がこのケースの設定と違います");
    if (hasAgents !== def.subagent) throw new CommandError("--agents の有無がこのケースの設定と違います");
    if (Number(b[1]) !== def.budget || Number(mt[1]) !== def.maxTurns) throw new CommandError("予算・ターン数がこのケースの設定と違います");
    if (cmd !== buildCommand(def)) throw new CommandError("起動の文字列が、このケースの buildCommand の結果と一致しません");
  }
  return true;
}

// ---- commands.md の本文（node run-h.mjs --write-commands で書く。selftest が一致を確かめる） ----
// REAL_STATUS: 本物の claude で実行した結果（PM が本物の起動の後に書き換え、--write-commands で再生成する）。
//   "ok" = 本物で通した、"fail" = 本物で失敗を確かめた、未記入 = 偽の claude でしか通していない（†）
export const REAL_STATUS = { L1: "ok", H0: "ok", H1: "ok", H2: "ok", H3: "ok", H0t: "ok", H2b: "ok" };
export const REAL_VERSION = "2.1.326"; // 本物で通したときの claude --version（例 "2.1.326"）。PM が記入する
const STATUS = { ok: "（本物で通した）", fail: "（本物で失敗を確かめた）", fake: " †" };
export function renderCommands() {
  const out = [];
  out.push("# 起動の文字列と hook の設定（記事 21 の付属物）");
  out.push("");
  out.push("このファイルは `node run-h.mjs --write-commands` が `fixtures.mjs` から生成します（手で直さない）。`selftest.mjs` が一致を確かめます。");
  out.push("");
  out.push(`- **（本物で通した）** = 本物の \`claude\`${REAL_VERSION ? ` ${REAL_VERSION}` : ""} で実行し、結果が返った（1 回ずつ）。`);
  out.push("- **（本物で失敗を確かめた）** = 本物で実行し、失敗したことを確かめた。");
  out.push("- † = 偽の `claude`（`fake-claude.mjs`）でしか通していない。");
  out.push("- シェルは Git Bash だけです。依頼文は標準入力から渡します（`< prompt.txt`）。`prompt.txt`・`notes.txt`・`CLAUDE.md`・`hooks/mark.mjs`・`.claude/settings.json`・`agents.json` は使い捨てフォルダに置きます。");
  out.push("- 許可するツールは `Read` だけです（`--allowedTools Read`）。`--permission-mode` は付けません（既定のまま）。H2 の拒否は、`Write` を許可しないことで起こします。");
  out.push("");
  out.push("## .claude/settings.json（使い捨てフォルダの project の設定。19 個のイベント、matcher なし）");
  out.push("");
  out.push("```json");
  out.push(settingsText().trimEnd());
  out.push("```");
  out.push("");
  out.push("## hooks/mark.mjs（印の hook。標準入力を読まず、何も出力せず、終了コードは常に 0）");
  out.push("");
  out.push("```js");
  out.push(loadMarkSource().trimEnd());
  out.push("```");
  out.push("");
  out.push("## 登録していないイベント（公式の文書にある 35 個のうち 16 個）");
  out.push("");
  out.push("| イベント | 理由 |");
  out.push("|---|---|");
  for (const [ev, why] of Object.entries(NOT_REGISTERED)) out.push(`| ${ev} | ${why} |`);
  out.push("");
  out.push(`予備 L8 で「印が 1 件も出ない」（企画書 0.1 節 (a)）ときだけ、登録を ${NARROW_EVENTS.join("・")} に絞った設定を使えます（\`--narrow\`）。`);
  out.push("");
  out.push("## CLAUDE.md（`fixtures/CLAUDE.md`、ASCII の 1 行）");
  out.push("");
  out.push("```text");
  out.push(loadText(CLAUDE_MD).trimEnd());
  out.push("```");
  out.push("");
  out.push("## notes.txt（`fixtures/notes.txt`、ASCII の 3 行）");
  out.push("");
  out.push("```text");
  out.push(loadText(NOTES_FILE).trimEnd());
  out.push("```");
  out.push("");
  out.push("## agents.json（`fixtures/agents.json`、H3 だけ）");
  out.push("");
  out.push("```json");
  out.push(loadText("agents.json").trimEnd());
  out.push("```");
  out.push("");
  out.push("## 依頼文（ASCII、標準入力）");
  out.push("");
  out.push("ファイル名とサブエージェント名は最後の 1 文に置き、名前の直後に句読点を付けていません（記事 19 で、依頼文の末尾の「 .」がコマンドに混ざった失敗があったため）。");
  out.push("");
  out.push("```text");
  out.push(`H0・H0t: ${promptH0()}`);
  out.push(`H1: ${promptH1()}`);
  out.push(`H2・H2b: ${promptH2()}`);
  out.push(`H3: ${promptH3()}`);
  out.push("```");
  out.push("");
  out.push("予備 L8 のやり直しで 1 回だけ使える言い換え:");
  out.push("");
  out.push("```text");
  out.push(`H0: ${altH0()}`);
  out.push(`H1: ${altH1()}`);
  out.push(`H2: ${altH2()}`);
  out.push(`H3: ${altH3()}`);
  out.push("```");
  out.push("");
  out.push("## L1: 版の確認" + STATUS[REAL_STATUS.L1 ?? "fake"]);
  out.push("");
  out.push("```bash");
  out.push("claude --version");
  out.push("```");
  out.push("");
  for (const id of CASE_ORDER) {
    const d = CASES[id];
    out.push(`## ${d.launch}: ${d.label}（${d.what}）${STATUS[REAL_STATUS[id] ?? "fake"]}`);
    out.push("");
    out.push("```bash");
    out.push(buildCommand(d));
    out.push("```");
    out.push("");
  }
  out.push("## L8: 予備（無効になった起動のやり直し。1 回だけ）");
  out.push("");
  out.push("やり直すケースと同じ文字列です（依頼文を言い換えるのは 1 回まで）。");
  out.push("");
  out.push("## 起動を伴わないもの（回数に数えない）");
  out.push("");
  out.push("```bash");
  out.push("bash --version");
  out.push("```");
  out.push("");
  return out.join("\n");
}
