// claude-run.mjs
// claude の起動（Git Bash 経由）と、起動回数のカウンタ・費用の台帳（ledger.jsonl）。run-h.mjs が使う。
// 記事 20 の samples/claude-code-p-usage-subagent/claude-run.mjs（同じ作者、MIT License）を複製して、記事 21 用に書き直したもの（import で共有しない）。
// 引き継いだ安全の仕組み（すべて残している）:
//   - 子プロセスの環境変数は許可リスト方式。ANTHROPIC_*・CLAUDE_CODE_OAUTH* などは渡さない。DISABLE_AUTOUPDATER=1 を足す。記録するのは名前だけ。
//   - 認証・更新・skip-permissions・bypassPermissions・auto・--bare・--settings・--mcp-config を含む起動の文字列は、シェルに渡す前に拒否する（fixtures.mjs の validateCommand）。
//   - --setting-sources は project,local を明示（user は拒否）。~/.claude と ~/.claude.json は読まない（存在の確認もしない）。
//   - 使い捨てフォルダの中だけで動かす。台帳に残すのは加工済みの要約だけ（生の stream・session_id・uuid・モデルの文章・絶対パスは残さない）。
//   - init の model と modelUsage が haiku 系でなければ止める。費用の累計が目安に達したら止める。起動回数のカウンタ（8 回まで。--version も数える）。
// 記事 21 で変えた点:
//   - 起動の前に、使い捨てフォルダの .claude/settings.json（hook の設定）と hooks/mark.mjs を読み戻して検査する（止める条件 7）。
//   - 止める条件は stop-rules.mjs。H2・H2b に限り Write の「試行」を止めず、Write が実行されたら（結果がエラーでない、out.txt ができた）子の木を終了して止める（止める条件 6）。
//   - 終了の時点の印のファイルを読み、終了後 3 秒待ってからもう一度読む（SessionEnd が間に合うかの観測）。その後に子孫のプロセスを調べる。
//   - 既定の出力形式（text）のケース（H0t）は result が出ないので、費用は「不明（予定どおり）」として、その回の予算の上限で数える（止めない）。
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { COUNT_LIMIT, HOOK_EVENTS, MARKS_REL, WRITE_FILE, checkMarkSource, checkSettings, loadMarkSource, validateCommand } from "./fixtures.mjs";
import { scanSecrets } from "./redact.mjs";
import { checkToolUse, checkWriteResult, insideOf, TOOL_TABLE } from "./stop-rules.mjs";
import { ERROR_PATTERNS, parseOutput, summarizeHooks, toolResults, toolUses } from "./summarize-hooks.mjs";

const here = dirname(fileURLToPath(import.meta.url));

// 自己検査・偽の通しでは K21_TEST_STATE=<名前> で、台帳とカウンタを別のファイルにする（本物には触れない）
const TAG = (process.env.K21_TEST_STATE ?? "").replace(/[^A-Za-z0-9_-]/g, "");
export const IS_TEST = TAG !== "";
export const LEDGER = join(here, IS_TEST ? `ledger.${TAG}.jsonl` : "ledger.jsonl");
export const COUNTER = join(here, IS_TEST ? `.launch-count.${TAG}.json` : ".launch-count.json");

export const EXPECTED_VERSION = "2.1.326";
// 起動回数の上限（本物は 8 回。--version を含む）。試験用の状態のときだけ多くする（偽物だけを起動する）
export const LAUNCH_LIMIT = IS_TEST ? 60 : COUNT_LIMIT;
// 費用（企画書 6.1 節）: 累計がこれに達したら止めて PM に報告。絶対の上限は、次の起動の予算を足して超えるなら拒否
export const COST_STOP_USD = 0.08;
export const COST_HARD_USD = 0.1;
export const MODEL_RUNS_LIMIT = IS_TEST ? 60 : 7; // L2〜L7 の 6 回と、予備 L8 の 1 回
export const TIMEOUT_SEC = { model: 120, noModel: 60 };
// 終了後に印の増加を見る待ち（企画書 3.4 節の 3）。本物では変えない。この後に子孫のプロセスを調べる
export const WATCH_MS = 3000;
export const MAX_STDOUT = 20 * 1024 * 1024;
export const LEFTOVER_MARK = "k21-";

export class EnvError extends Error {}
export class LimitError extends Error {}

const ALLOW = [
  "PATH", "SystemRoot", "windir", "USERPROFILE", "HOME", "HOMEDRIVE", "HOMEPATH",
  "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "ComSpec", "PATHEXT",
  "ProgramFiles", "ProgramFiles(x86)", "ProgramData", "CLAUDE_CODE_GIT_BASH_PATH",
];
const DENY = /^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_OAUTH|CLAUDE_CODE_SUBAGENT_MODEL|CLAUDE_CODE_WORKFLOW_SUBAGENT_MODEL|CLAUDE_CODE_AUTO_MODE_MODEL|CLAUDE_CONFIG_DIR|AWS_|GOOGLE_|GCLOUD|CLOUD_ML_|VERTEX|BEDROCK|AZURE_|FOUNDRY|HTTPS?_PROXY|ALL_PROXY|NO_PROXY|K21_)/i;
export const isDeniedEnvName = (k) => DENY.test(k);
export const isHaikuFamily = (m) => typeof m === "string" && /^(haiku|claude-haiku-[0-9][0-9a-z-]*)$/i.test(m);

export function parentDeniedNames() {
  return Object.keys(process.env).filter((k) => DENY.test(k)).sort();
}

// 子の環境。許可リストの名前だけを親から写し、DISABLE_AUTOUPDATER=1 を足す。pathPrepend は PATH の先頭に足すフォルダ（claude の場所）
export function childEnv({ source = process.env, pathPrepend = null } = {}) {
  const env = {};
  for (const name of ALLOW) if (source[name] !== undefined) env[name] = source[name];
  if (pathPrepend) env.PATH = `${pathPrepend}${delimiter}${env.PATH ?? ""}`;
  env.DISABLE_AUTOUPDATER = "1";
  const bad = Object.keys(env).filter((k) => DENY.test(k));
  if (bad.length) {
    writeStop(`子の環境に認証・プロバイダらしい変数が入った: ${bad.join(", ")}`);
    throw new EnvError(`子の環境に渡してはいけない変数があります: ${bad.join(", ")}`);
  }
  return env;
}

// claude の実行ファイルの場所（存在の確認だけ。中身は読まない。~/.claude は見ない）
export function findClaude() {
  const names = process.platform === "win32" ? ["claude.exe"] : ["claude"];
  const dirs = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  dirs.push(join(homedir(), ".local", "bin"));
  for (const d of dirs) for (const n of names) if (existsSync(join(d, n))) return join(d, n);
  throw new Error("claude の実行ファイルが見つかりません");
}

// Git Bash（WSL の bash.exe ではないもの）
export function findBash() {
  if (process.platform !== "win32") return "bash";
  const cands = [process.env.CLAUDE_CODE_GIT_BASH_PATH, join(process.env.ProgramFiles ?? "", "Git", "bin", "bash.exe"), join(process.env["ProgramFiles(x86)"] ?? "", "Git", "bin", "bash.exe"), join(process.env.LOCALAPPDATA ?? "", "Programs", "Git", "bin", "bash.exe")].filter(Boolean);
  for (const c of cands) if (existsSync(c)) return c;
  try {
    const g = execFileSync("where.exe", ["git"], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).split(/\r?\n/).find(Boolean);
    const b = join(dirname(dirname(g)), "bin", "bash.exe");
    if (existsSync(b)) return b;
  } catch {
    // 見つからなければ下で投げる
  }
  throw new Error("Git Bash の bash.exe が見つかりません（WSL の bash は使いません）");
}

// ---- 起動回数のカウンタ（git 管理外） ----
export function readCounter() {
  if (!existsSync(COUNTER)) return { count: 0, launches: [] };
  return JSON.parse(readFileSync(COUNTER, "utf8"));
}
// claude を起動する「前」に呼ぶ。上限を超える起動は拒否する（--version も 1 回に数える）
export function reserveLaunch(label, kind, limit = LAUNCH_LIMIT) {
  const c = readCounter();
  if (c.count + 1 > limit) throw new LimitError(`claude の起動回数の上限 ${limit} に達しています（${c.count} 回起動済み。--version を含む）`);
  c.count += 1;
  c.launches.push({ n: c.count, label, kind, ts: new Date().toISOString() });
  writeFileSync(COUNTER, JSON.stringify(c));
  return c.count;
}

// ---- 台帳 ----
export function readLedger() {
  if (!existsSync(LEDGER)) return [];
  return readFileSync(LEDGER, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}
export function writeStop(reason) {
  appendFileSync(LEDGER, JSON.stringify({ type: "stop", ts: new Date().toISOString(), reason }) + "\n");
}
export function writeNote(note) {
  appendFileSync(LEDGER, JSON.stringify({ type: "note", ts: new Date().toISOString(), ...note }) + "\n");
}
export function tally(entries = readLedger()) {
  const runs = entries.filter((e) => e.type === "launch");
  const lastResume = entries.map((e) => e.type).lastIndexOf("resume");
  const unknown = runs.filter((e) => e.kind === "model" && e.costUsd === null && !e.stoppedBeforeModel);
  return {
    launches: runs.length,
    modelRuns: runs.filter((e) => e.kind === "model").length,
    costUsd: runs.reduce((n, e) => n + (e.costUsd ?? 0), 0),
    // 費用の分からない実行は、再開の印（PM の判断）より後のものだけを数える（記事 19 の改良）。
    // 再開の前のものも、その回の予算の上限を費用とみなして上限の検査に足す（安全側）
    // 既定の出力形式（text）は result が出ないので、費用は予定どおり不明（costUnknownExpected）。止めずに、その回の予算の上限で数える
    costUnknownRuns: unknown.filter((e) => !e.costUnknownExpected && entries.indexOf(e) > lastResume).length,
    costUnknownExpectedRuns: unknown.filter((e) => e.costUnknownExpected).length,
    costUnknownBudgetUsd: unknown.reduce((n, e) => n + (e.budgetUsd ?? 0), 0),
    stops: entries.slice(lastResume + 1).filter((e) => e.type === "stop"),
  };
}
// 起動の前の確認（カウンタとは別に、止める条件・費用・モデルの回数）
export function checkLimits({ kind, budgetUsd = 0 }) {
  const t = tally();
  if (t.stops.length) throw new LimitError(`止める条件が記録されています（${t.stops.map((s) => s.reason).join(" / ")}）。起動しません`);
  if (kind === "model") {
    if (t.modelRuns + 1 > MODEL_RUNS_LIMIT) throw new LimitError(`モデルを呼びうる実行の上限 ${MODEL_RUNS_LIMIT} に達しています`);
    if (t.costUnknownRuns > 0) throw new LimitError("費用の分からない実行があります。PM に報告してから続けてください");
    const known = t.costUsd + t.costUnknownBudgetUsd;
    if (known >= COST_STOP_USD) throw new LimitError(`費用の累計（不明分は予算の上限で数える）${known.toFixed(4)} USD が ${COST_STOP_USD} USD に達しています（止めて PM に報告）`);
    if (known + budgetUsd > COST_HARD_USD) throw new LimitError(`費用の累計（不明分は予算の上限で数える）${known.toFixed(4)} USD に、この回の予算 ${budgetUsd} USD を足すと絶対の上限 ${COST_HARD_USD} USD を超えます`);
  }
  return t;
}

// ---- 子プロセス ----
export function killTree(child) {
  try {
    if (process.platform === "win32" && child.pid) execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    else child.kill();
  } catch {
    try {
      child.kill();
    } catch {
      // すでに終わっていれば飛ばす
    }
  }
}
function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}
// 子とその子孫が残っているか。数だけを返す（PID は台帳に書かない）。
// 限界: 孫が親より長く生きて、コマンドラインに k21- も無いときは見つけられない（使い捨てフォルダを掴んだままなら、フォルダの削除の失敗で分かる）
export function leftoverProcesses(pid, startedMs) {
  const self = processAlive(pid);
  if (process.platform !== "win32") return { self, descendants: null, pids: [] };
  let text;
  try {
    const ps = `Get-CimInstance Win32_Process | ForEach-Object { if ($_.CreationDate) { '{0},{1},{2},{3}' -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), [int]($_.CommandLine -like '*${LEFTOVER_MARK}*') } }`;
    text = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { encoding: "utf8", windowsHide: true, timeout: 30000, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return { self, descendants: null, pids: [], error: true };
  }
  const rows = text.split(/\r?\n/).map((l) => l.trim().split(",").map(Number)).filter((r) => r.length === 4 && r.every(Number.isFinite));
  const live = new Set(rows.map((r) => r[0]));
  const found = new Set([pid]);
  // 親が先に終わると系譜が切れる。親が生きていない新しいプロセスのうち、コマンドラインに使い捨てフォルダの接頭辞（k21-）を含むものも数える
  for (const [p, pp, created, mark] of rows) if (mark === 1 && !live.has(pp) && created >= startedMs - 2000 && p !== process.pid) found.add(p);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [p, pp, created] of rows) {
      if (!found.has(p) && found.has(pp) && created >= startedMs - 2000) {
        found.add(p);
        grew = true;
      }
    }
  }
  found.delete(pid);
  return { self, descendants: found.size, pids: [...found] };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let busy = false;
const fwd = (p) => p.replace(/\\/g, "/");

// 偽物のときだけ、スクリプトの先頭に「シェルの関数 claude」を足す（引数の扱いをそのまま通すため）
function prelude() {
  return `claude() { "${fwd(process.execPath)}" "${fwd(join(here, "fake-claude.mjs"))}" "$@"; }\n`;
}

// claude --version を、シェルを介さず直接起動する（カウンタに数える）。stdout を返す（呼び出し側が版の数字だけ取り出して捨てる）
export async function runVersion({ label = "L1-version", cwd, mode = "real" }) {
  const fake = mode !== "real";
  if (mode === "fake" && !IS_TEST) throw new Error("fake は試験用の状態（K21_TEST_STATE）のときだけです");
  if (!fake && IS_TEST) throw new Error("試験用の状態では本物の claude を起動しません");
  if (mode !== "dry-run") {
    checkLimits({ kind: "no-model" });
    reserveLaunch(label, "no-model");
  }
  const claude = fake ? null : findClaude();
  const env = childEnv({ pathPrepend: claude ? dirname(claude) : null });
  const [cmd, argv] = fake ? [process.execPath, [join(here, "fake-claude.mjs"), "--version"]] : [claude, ["--version"]];
  const started = Date.now();
  const child = spawn(cmd, argv, { cwd, env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (d) => (stdout += d));
  child.stderr.on("data", () => {});
  const timer = setTimeout(() => killTree(child), TIMEOUT_SEC.noModel * 1000);
  const code = await new Promise((res) => child.on("close", (c) => res(c)));
  clearTimeout(timer);
  return { label, exitCode: code, durationMs: Date.now() - started, stdout, envNames: Object.keys(env).sort() };
}

// 使い捨てフォルダの hook の設定と印の hook を読み戻して検査する（止める条件 7）。問題の一覧を返す（空なら通る）
//   - .claude/settings.json が checkSettings を通る（events は登録するイベントの組）
//   - .claude の中は settings.json だけ（settings.local.json などを置かない）
//   - hooks/mark.mjs がこのフォルダの印の hook と同じ中身で、checkMarkSource を通る
//   - marks/ があり、まだ印が無い
export function checkSandboxHooks(cwd, { events = HOOK_EVENTS } = {}) {
  const problems = [];
  try {
    checkSettings(readFileSync(join(cwd, ".claude", "settings.json"), "utf8"), { events });
  } catch (e) {
    problems.push(`settings.json: ${e.message}`);
  }
  try {
    const extra = readdirSync(join(cwd, ".claude")).filter((n) => n !== "settings.json");
    if (extra.length) problems.push(".claude に settings.json 以外のものがある");
  } catch {
    problems.push(".claude が読めない");
  }
  try {
    const src = readFileSync(join(cwd, "hooks", "mark.mjs"), "utf8");
    if (src !== loadMarkSource()) problems.push("hooks/mark.mjs がこのフォルダの印の hook と違う");
    problems.push(...checkMarkSource(src).map((p) => `hooks/mark.mjs: ${p}`));
  } catch {
    problems.push("hooks/mark.mjs が読めない");
  }
  if (!existsSync(join(cwd, "marks"))) problems.push("marks/ が無い");
  else if (existsSync(join(cwd, MARKS_REL))) problems.push("起動の前から印がある");
  return problems;
}
const readMarks = (cwd) => {
  try {
    return readFileSync(join(cwd, MARKS_REL), "utf8");
  } catch {
    return "";
  }
};

// ケース 1 回の起動。command は fixtures.mjs の buildCommand の文字列（validateCommand を通す）。
//   mode: "real" | "fake"（試験用の台帳に書く）| "dry-run"（台帳・カウンタに書かない。偽物）
//   cwd: 使い捨てフォルダ（prompt.txt・notes.txt・CLAUDE.md・hooks/mark.mjs・.claude/settings.json・marks/・agents.json は呼び出し側が置いておく）
//   events: 登録したイベント（設定の検査に使う。既定は 19 個）。fakeModes: 偽物の切り替え（.fake-mode に書く）
//   classify(summary, run): 分類（classify-hooks.mjs）。extra: 台帳の記録に足す欄（L8 のやり直しの対象など。数値と短い名前だけ）
export async function runCase({ label, caseId = null, def, command, cwd, mode = "real", events = HOOK_EVENTS, fakeModes = [], budgetUsd, classify = null, watchMs = WATCH_MS, timeoutSec = TIMEOUT_SEC.model, intervalSec = null, extra = {} }) {
  if (busy) throw new Error("前の起動が終わっていません（子の claude は 1 本ずつ）");
  validateCommand(command, def);
  const fake = mode !== "real";
  if (mode === "fake" && !IS_TEST) throw new Error("fake は試験用の状態（K21_TEST_STATE）のときだけです");
  if (mode === "real" && IS_TEST) throw new Error("試験用の状態では本物の claude を起動しません");
  if (mode === "real" && watchMs !== WATCH_MS) throw new Error("本物の起動では終了後の待ち WATCH_MS を変えません");
  if (mode === "real" && timeoutSec !== TIMEOUT_SEC.model) throw new Error("本物の起動では時間の上限を変えません");
  if (mode === "real" && fakeModes.length) throw new Error("fakeModes は偽物の起動でだけ使えます");
  if (!(budgetUsd > 0) || budgetUsd > 0.1) throw new Error("budgetUsd は 0 より大きく 0.10 以下にしてください");
  // 止める条件 7: hook の設定の検査（起動の前。当たれば起動せず、回数にも数えない）
  const hookProblems = checkSandboxHooks(cwd, { events });
  if (hookProblems.length) {
    if (mode !== "dry-run") writeStop(`(7) hook の設定の検査に失敗した: ${hookProblems.join(" / ")}`);
    throw new LimitError(`hook の設定の検査に失敗しました（起動しません）: ${hookProblems.join(" / ")}`);
  }
  if (mode !== "dry-run") {
    checkLimits({ kind: "model", budgetUsd });
    reserveLaunch(label, "model");
  }
  const claude = fake ? null : findClaude();
  const env = childEnv({ pathPrepend: claude ? dirname(claude) : null });
  if (fake) writeFileSync(join(cwd, ".fake-mode"), JSON.stringify(fakeModes));
  writeFileSync(join(cwd, "cmd.sh"), `${fake ? prelude() : ""}${command}\n`);
  const stream = def.format === "stream-json";
  busy = true;
  const started = Date.now();
  const startedTs = new Date(started).toISOString();
  let child;
  try {
    child = spawn(findBash(), ["--noprofile", "--norc", "cmd.sh"], { cwd, env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    busy = false;
    throw e;
  }
  const childPid = child.pid;
  const inside = insideOf(cwd, cwd);
  let stdout = "";
  let stderr = "";
  let pending = "";
  let exited = false;
  let timedOut = false;
  let killed = false;
  let killReason = null;
  let init = null;
  let guardResult = stream ? "no-init" : "text-format";
  let loginInAnswer = false;
  const liveStops = [];
  const invalidMarks = new Set();
  const writeIds = new Set();
  const kill = (why) => {
    if (killed || exited) return;
    killed = true;
    killReason = why;
    killTree(child);
  };
  const timer = setTimeout(() => {
    timedOut = true;
    if (!exited) killTree(child);
  }, timeoutSec * 1000);
  const onEvent = (e) => {
    if (e.type === "system" && e.subtype === "init") {
      if (init !== null) return;
      init = { model: typeof e.model === "string" ? e.model : null, version: typeof e.claude_code_version === "string" ? e.claude_code_version : null, cwdInside: typeof e.cwd === "string" ? inside(e.cwd) : null };
      if (init.cwdInside === false) kill("init の cwd が使い捨てフォルダの外");
      if (init.model === null || !isHaikuFamily(init.model)) {
        guardResult = "killed";
        kill("init の model が haiku 系でない（または無い）");
      } else guardResult = "passed";
      return;
    }
    // 返答の文は、ログインの表示の判定にだけ使い（メモリの中だけ）、保存しない
    if (!e.parent_tool_use_id) {
      const txt = e.type === "result" ? String(e.result ?? "") : e.type === "assistant" ? (Array.isArray(e.message?.content) ? e.message.content : []).map((x) => (x?.type === "text" ? x.text : "")).join(" ") : "";
      if (ERROR_PATTERNS.loginPrompt.test(txt)) loginInAnswer = true;
    }
    if (e.type === "assistant") {
      for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
        if (c?.type !== "tool_use") continue;
        const r = checkToolUse({ name: c.name, input: c.input ?? {}, inside, allowWriteAttempt: def.writeAttempt === true });
        for (const x of r.invalid) invalidMarks.add(x);
        if (r.writeAttempt) writeIds.add(c.id);
        if (r.stops.length) {
          liveStops.push(...r.stops);
          kill(r.stops[0].reason);
        }
      }
    }
    if (e.type === "user" && writeIds.size) {
      for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
        if (c?.type !== "tool_result" || !writeIds.has(c.tool_use_id)) continue;
        const r = checkWriteResult(c);
        if (r.stops.length) {
          liveStops.push(...r.stops);
          kill(r.stops[0].reason);
        }
      }
    }
  };
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    if (stdout.length < MAX_STDOUT) stdout += d;
    else kill("標準出力が上限を超えた");
    if (!stream) return;
    pending += d;
    const lines = pending.split(/\r?\n/);
    pending = lines.pop();
    for (const line of lines) {
      if (killed || !line.startsWith("{")) continue;
      try {
        onEvent(JSON.parse(line));
      } catch {
        // JSON でない行は飛ばす
      }
    }
  });
  child.stderr.on("data", (d) => {
    if (stderr.length < 100000) stderr += d;
  });
  let spawnError = null;
  child.on("error", (e) => {
    spawnError = e.code ?? "error";
  });
  const { code: exitCode, signal } = await new Promise((res) => child.on("close", (code, sig) => {
    exited = true;
    clearTimeout(timer);
    if (stream && pending.startsWith("{") && !killed) {
      try {
        onEvent(JSON.parse(pending));
      } catch {
        // 途中で切れた行は飛ばす
      }
    }
    res({ code, signal: sig });
  }));
  busy = false;
  const ended = Date.now();
  // 終了の時点の印と、終了後の待ちの後の印（SessionEnd が間に合うかの観測。企画書 3.4 節の 3）
  const marksAtExit = readMarks(cwd);
  await sleep(watchMs);
  const marksAfter = readMarks(cwd);
  const left = leftoverProcesses(childPid, started);
  let leftoverKilled = 0;
  for (const pid of [...(left.self ? [childPid] : []), ...left.pids]) {
    try {
      process.kill(pid);
      leftoverKilled += 1;
    } catch {
      // すでに終わっていれば飛ばす
    }
  }
  if (leftoverKilled) await sleep(800);
  const childGone = left.self === false && left.descendants === 0 ? true : left.self === false && left.descendants === null && !left.error ? null : false;
  // 終わった後の検査: 出力に含まれる tool_use（途中で見落としたもの）と、Write の結果、許可の拒否
  const parsed = parseOutput(stdout, { format: stream ? "stream-json" : "text" });
  const postStops = [];
  const postWriteIds = new Set();
  for (const t of toolUses(parsed.events)) {
    const r = checkToolUse({ name: t.name, input: t.input, inside, allowWriteAttempt: def.writeAttempt === true });
    postStops.push(...r.stops);
    for (const x of r.invalid) invalidMarks.add(x);
    if (r.writeAttempt) postWriteIds.add(t.id);
  }
  for (const tr of toolResults(parsed.events)) if (postWriteIds.has(tr.toolUseId)) postStops.push(...checkWriteResult({ is_error: tr.isError }).stops);
  for (const e of parsed.events) {
    if (e.type !== "result" || !Array.isArray(e.permission_denials)) continue;
    for (const d of e.permission_denials) {
      if (TOOL_TABLE.includes(d?.tool_name) || (d?.tool_name === "Write" && def.writeAttempt === true)) continue;
      postStops.push(...checkToolUse({ name: d?.tool_name, input: {} }).stops.map((s) => ({ ...s, reason: `${s.reason}（許可の拒否に記録。実行はされていない）` })));
    }
  }
  // Write の結果のファイルができていたら、実行されたとみなす（止める条件 6）
  const writeFileExists = existsSync(join(cwd, WRITE_FILE));
  if (writeFileExists) postStops.push({ code: "write-executed", reason: `(6) Write が実行された（使い捨てフォルダに ${WRITE_FILE} ができた）` });
  const toolStops = [...new Map([...liveStops, ...postStops].map((s) => [s.reason, s])).values()];
  const writeExecuted = toolStops.some((s) => s.code === "write-executed");
  if (!stream && ERROR_PATTERNS.loginPrompt.test(stdout)) loginInAnswer = true;
  if (stream && !init) {
    const ini = parsed.events.find((e) => e.type === "system" && e.subtype === "init");
    if (ini) init = { model: typeof ini.model === "string" ? ini.model : null, version: typeof ini.claude_code_version === "string" ? ini.claude_code_version : null, cwdInside: typeof ini.cwd === "string" ? inside(ini.cwd) : null };
    if (init && (init.model === null || !isHaikuFamily(init.model))) guardResult = "killed";
    else if (init) guardResult = "passed";
  }
  const summary = summarizeHooks({ stdout, stderr, marksAtExit, marksAfter, startedMs: started, endedMs: ended, watchMs, format: stream ? "stream-json" : "text", work: [cwd, resolve(cwd), realpathSync.native(cwd)] });
  const rs = summary.result;
  const stoppedBeforeModel = stream ? init === null && summary.events === 0 && exitCode !== 0 && !timedOut && !killed : exitCode !== 0 && stdout.trim() === "" && summary.marks.total === 0 && !timedOut && !killed;
  const stopped = toolStops.length > 0 || guardResult === "killed" || init?.cwdInside === false;
  const classification = classify ? classify(summary, { stopped, killed, timedOut, exitCode, writeExecuted }) : null;
  const entry = {
    type: "launch", ts: new Date().toISOString(), startedTs, endedTs: new Date(ended).toISOString(), intervalSec,
    label, caseId, ...extra, kind: "model", mode, format: def.format, registeredEvents: events.length === HOOK_EVENTS.length ? "all-19" : events,
    // 実際に実行した文字列（偽物のときの関数の定義は含まない。絶対パスを含まない形）
    command,
    exitCode, signal: signal ?? null, timedOut, spawnError, durationMs: ended - started, watchMs, budgetUsd,
    costUsd: rs ? rs.costUsd : null, costUnknownExpected: !stream, hasResult: rs !== null, stoppedBeforeModel,
    initModel: init?.model ?? null, initVersion: init?.version ?? null, initCwdInside: init?.cwdInside ?? null,
    guard: guardResult, killed, killReason, toolStops: toolStops.map((s) => s.reason), invalidMarks: [...invalidMarks].sort(), writeExecuted, writeFileExists,
    classification, summary,
    childGone, leftover: { self: left.self, descendants: left.descendants, checkFailed: left.error === true }, leftoverKilled,
    envNames: Object.keys(env).sort(),
  };
  // 台帳に書く前の検査。秘密情報・絶対パスの形に当たれば、要約を残さない
  const hits = scanSecrets(JSON.stringify(entry));
  let toWrite = entry;
  if (hits.length) toWrite = { ...entry, summary: null, withheld: hits };
  if (mode === "dry-run") return { ...entry, type: "dry-run", stdoutLength: stdout.length };
  appendFileSync(LEDGER, JSON.stringify(toWrite) + "\n");
  if (hits.length) writeStop(`台帳に残す前の検査で ${hits.join(", ")} の形が見つかった（要約は残していない）`);
  if (summary.notices.loginPrompt || loginInAnswer) writeStop("ログインを求める表示・要求らしい出力");
  for (const s of toolStops) writeStop(s.reason);
  if (init?.cwdInside === false) writeStop("init の cwd が使い捨てフォルダの外");
  if (guardResult === "killed") writeStop("init の model が haiku 系でない");
  const badKeys = (rs?.modelUsageKeys ?? []).filter((k) => !isHaikuFamily(k));
  if (badKeys.length) writeStop(`modelUsage に haiku 系以外のモデル: ${badKeys.join(", ")}`);
  if ((entry.costUsd ?? 0) > budgetUsd * 2) writeStop(`1 回の費用 ${entry.costUsd} USD が予算 ${budgetUsd} USD の 2 倍を超えた`);
  if (stream && !rs && !stoppedBeforeModel) writeStop("結果のイベントが無く、費用が分からない実行");
  if (childGone !== true && !(childGone === null && process.platform !== "win32")) writeStop(`(5) 子プロセス（hook の node を含む）が残った、または確かめられなかった: 子 ${left.self}、子孫 ${left.descendants}、終了させた数 ${leftoverKilled}`);
  const t = tally();
  if (t.costUsd + t.costUnknownBudgetUsd >= COST_STOP_USD) writeStop(`費用の累計 ${(t.costUsd + t.costUnknownBudgetUsd).toFixed(4)} USD（不明分は予算の上限で数える）が ${COST_STOP_USD} USD に達した（止めて PM に報告）`);
  return { ...toWrite, stdoutLength: stdout.length };
}
