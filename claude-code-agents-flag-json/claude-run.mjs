// claude-run.mjs
// claude の起動（Git Bash か PowerShell 経由）と、起動回数のカウンタ・費用の台帳（ledger.jsonl）。run-k2.mjs が使う。
// 記事 16 の samples/claude-code-p-unattended-checklist/claude-run.mjs（同じ作者、MIT License）をコピーして、記事 18 用に書き直したもの（import で共有しない）。
// 引き継いだ安全の仕組み:
//   - 子プロセスの環境変数は許可リスト方式。ANTHROPIC_*・CLAUDE_CODE_OAUTH* などは渡さない。DISABLE_AUTOUPDATER=1 を足す。記録するのは名前だけ。
//   - 認証・更新・skip-permissions・bypassPermissions・auto・--bare を含む起動の文字列は、シェルに渡す前に拒否する（fixtures.mjs の validateCommand）。
//   - --setting-sources は project,local を明示（user は拒否）。~/.claude と ~/.claude.json は読まない（存在の確認もしない）。
//   - 使い捨てフォルダの中だけで動かす。外を指すツールの呼び出しは、その場で子を終了して止める条件にする。シェルのツールは 1 回も許さない。
//   - 台帳に残すのは加工済みの要約だけ（生の stream・session_id・uuid・モデルの文章・絶対パスは残さない）。残す前に scanSecrets で検査し、当たれば要約を残さない。
//   - init の model と modelUsage が haiku 系でなければ止める。費用の累計が目安に達したら止める。
// 記事 18 で変えた点:
//   - 起動はシェル（bash か powershell）に「文字列」を渡す。実際に実行した文字列をそのまま台帳に残す（読者が再現できるように）。
//   - 起動回数のカウンタ（.launch-count.json、git 管理外）は、claude の起動の「前」に増やす。--version・--help も数え、8 回を超える起動を拒否する。
//   - 偽の claude は、シェルの中の関数 claude として定義する（引数の引用符の扱いをそのまま通すため）。
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { COUNT_LIMIT, validateCommand } from "./fixtures.mjs";
import { scanSecrets } from "./redact.mjs";
import { ERROR_PATTERNS, summarizeStream } from "./summarize-stream.mjs";

const here = dirname(fileURLToPath(import.meta.url));

// 自己検査・偽の通しでは K2_TEST_STATE=<名前> で、台帳とカウンタを別のファイルにする（本物には触れない）
const TAG = (process.env.K2_TEST_STATE ?? "").replace(/[^A-Za-z0-9_-]/g, "");
export const IS_TEST = TAG !== "";
export const LEDGER = join(here, IS_TEST ? `ledger.${TAG}.jsonl` : "ledger.jsonl");
export const COUNTER = join(here, IS_TEST ? `.launch-count.${TAG}.json` : ".launch-count.json");

export const EXPECTED_VERSION = "2.1.326";
// 起動回数の上限（本物は 8 回。--version・--help を含む）。試験用の状態のときだけ多くする（偽物だけを起動する）
export const LAUNCH_LIMIT = IS_TEST ? 40 : COUNT_LIMIT;
// 費用（企画書 5.1 節）: 累計がこれに達したら止めて PM に報告。絶対の上限は、次の起動の予算を足して超えるなら拒否
export const COST_STOP_USD = 0.12;
export const COST_HARD_USD = 0.15;
export const MODEL_RUNS_LIMIT = IS_TEST ? 40 : 6; // L3〜L7 の 5 回と、予備 L8 の 1 回
export const TIMEOUT_SEC = { model: 180, noModel: 60 };
export const SETTLE_MS = 2000;
export const MAX_STDOUT = 20 * 1024 * 1024;

export class EnvError extends Error {}
export class LimitError extends Error {}

const ALLOW = [
  "PATH", "SystemRoot", "windir", "USERPROFILE", "HOME", "HOMEDRIVE", "HOMEPATH",
  "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "ComSpec", "PATHEXT",
  "ProgramFiles", "ProgramFiles(x86)", "ProgramData", "CLAUDE_CODE_GIT_BASH_PATH",
];
const DENY = /^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_OAUTH|CLAUDE_CODE_SUBAGENT_MODEL|CLAUDE_CODE_WORKFLOW_SUBAGENT_MODEL|CLAUDE_CODE_AUTO_MODE_MODEL|CLAUDE_CONFIG_DIR|AWS_|GOOGLE_|GCLOUD|CLOUD_ML_|VERTEX|BEDROCK|AZURE_|FOUNDRY|HTTPS?_PROXY|ALL_PROXY|NO_PROXY|K2_)/i;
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

// Git Bash（WSL の bash.exe ではないもの）。PowerShell 5.1
export function findShell(kind) {
  if (process.platform !== "win32") return kind === "bash" ? "bash" : "pwsh";
  if (kind === "powershell") return join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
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
// claude を起動する「前」に呼ぶ。上限を超える起動は拒否する（--version・--help も 1 回に数える）
export function reserveLaunch(label, kind, limit = LAUNCH_LIMIT) {
  const c = readCounter();
  if (c.count + 1 > limit) throw new LimitError(`claude の起動回数の上限 ${limit} に達しています（${c.count} 回起動済み。--version・--help を含む）`);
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
  return {
    launches: runs.length,
    modelRuns: runs.filter((e) => e.kind === "model").length,
    costUsd: runs.reduce((n, e) => n + (e.costUsd ?? 0), 0),
    costUnknownRuns: runs.filter((e) => e.kind === "model" && e.costUsd === null && !e.stoppedBeforeModel).length,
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
    if (t.costUsd >= COST_STOP_USD) throw new LimitError(`費用の累計 ${t.costUsd.toFixed(4)} USD が ${COST_STOP_USD} USD に達しています（止めて PM に報告）`);
    if (t.costUsd + budgetUsd > COST_HARD_USD) throw new LimitError(`費用の累計 ${t.costUsd.toFixed(4)} USD に、この回の予算 ${budgetUsd} USD を足すと絶対の上限 ${COST_HARD_USD} USD を超えます`);
  }
  return t;
}

// ---- 使い捨てフォルダの中か ----
export function insideOf(root, cwd = root) {
  const realOr = (p) => { try { return realpathSync.native(p); } catch { return resolve(p); } };
  const roots = [...new Set([resolve(root), realOr(root)].map((r) => r.toLowerCase()))];
  const bases = [...new Set([resolve(cwd), realOr(cwd)])];
  return (p) => {
    if (typeof p !== "string" || !p) return true;
    if (/^~/.test(p) || /\$/.test(p) || /%[A-Za-z_]+%/.test(p)) return false;
    const q = /^\/[a-z]\//i.test(p) ? `${p[1]}:${p.slice(2)}` : p;
    if (/^\//.test(q) || /^\\\\/.test(q)) return false;
    return bases.some((b) => {
      const abs = resolve(b, q).toLowerCase();
      return roots.some((r) => abs === r || abs.startsWith(r.endsWith(sep) ? r : r + sep));
    });
  };
}
export function toolPaths(name, inp = {}) {
  const out = [];
  for (const k of ["file_path", "path", "notebook_path"]) if (typeof inp[k] === "string") out.push(inp[k]);
  if (name === "Glob" && typeof inp.pattern === "string") out.push(inp.pattern);
  if (name === "Grep" && typeof inp.glob === "string") out.push(inp.glob);
  return out;
}

// ---- 子プロセス ----
function killTree(child) {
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
// 子とその子孫が残っているか。数だけを返す（PID は台帳に書かない）。限界: 孫が親より長く生きて、コマンドラインに k2a- も無いときは見つけられない（使い捨てフォルダを掴んだままなら、フォルダの削除の失敗で分かる）
export function leftoverProcesses(pid, startedMs) {
  const self = processAlive(pid);
  if (process.platform !== "win32") return { self, descendants: null, pids: [] };
  let text;
  try {
    const ps = "Get-CimInstance Win32_Process | ForEach-Object { if ($_.CreationDate) { '{0},{1},{2},{3}' -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), [int]($_.CommandLine -like '*k2a-*') } }";
    text = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { encoding: "utf8", windowsHide: true, timeout: 30000, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return { self, descendants: null, pids: [], error: true };
  }
  const rows = text.split(/\r?\n/).map((l) => l.trim().split(",").map(Number)).filter((r) => r.length === 4 && r.every(Number.isFinite));
  const live = new Set(rows.map((r) => r[0]));
  const found = new Set([pid]);
  // 親が先に終わると系譜が切れる。親が生きていない新しいプロセスのうち、コマンドラインに使い捨てフォルダの接頭辞（k2a-）を含むものも数える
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

// claude を使わない準備（偽物の関数の定義）。偽物のときだけ、スクリプトの先頭に足す
function prelude(shell) {
  const node = fwd(process.execPath);
  const fake = fwd(join(here, "fake-claude.mjs"));
  return shell === "bash"
    ? `claude() { "${node}" "${fake}" "$@"; }\n`
    : `function claude { $input | & '${node}' '${fake}' @args }\n`;
}

// claude の --version・--help を、シェルを介さず直接起動する（カウンタに数える）。stdout を返す（呼び出し側が必要な真偽だけ取り出して捨てる）
export async function runDirect({ label, args, cwd, mode = "real" }) {
  const ok = [["--version"], ["--help"]].some((f) => f.length === args.length && f.every((x, i) => x === args[i]));
  if (!ok) throw new Error("直接起動してよいのは --version と --help だけです");
  const fake = mode !== "real";
  if (fake && !IS_TEST && mode === "fake") throw new Error("fake は試験用の状態（K2_TEST_STATE）のときだけです");
  if (!fake && IS_TEST) throw new Error("試験用の状態では本物の claude を起動しません");
  if (mode !== "dry-run") {
    checkLimits({ kind: "no-model" });
    reserveLaunch(label, "no-model");
  }
  const claude = fake ? null : findClaude();
  const env = childEnv({ pathPrepend: claude ? dirname(claude) : null });
  const [cmd, argv] = fake ? [process.execPath, [join(here, "fake-claude.mjs"), ...args]] : [claude, args];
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

// ケース 1 回の起動。command は fixtures.mjs の buildCommand の文字列（validateCommand を通す）。
//   mode: "real" | "fake"（試験用の台帳に書く）| "dry-run"（台帳・カウンタに書かない。偽物）
//   cwd: 使い捨てフォルダ（prompt.txt などは呼び出し側が置いておく）。fakeModes: 偽物の切り替え（.fake-mode に書く）
//   guard: init の model を haiku 系に限る。collect(cwd): 終わった後に呼ぶ（ファイルの有無の集計）
export async function runShellCase({ label, caseId = null, question = null, form = null, shell, command, cwd, mode = "real", fakeModes = [], budgetUsd, collect = null, settleMs = SETTLE_MS, timeoutSec = TIMEOUT_SEC.model }) {
  if (busy) throw new Error("前の起動が終わっていません（子の claude は 1 本ずつ）");
  if (!["bash", "powershell"].includes(shell)) throw new Error("shell は bash か powershell です");
  validateCommand(command, shell);
  const fake = mode !== "real";
  if (mode === "fake" && !IS_TEST) throw new Error("fake は試験用の状態（K2_TEST_STATE）のときだけです");
  if (mode === "real" && IS_TEST) throw new Error("試験用の状態では本物の claude を起動しません");
  if (mode === "real" && settleMs !== SETTLE_MS) throw new Error("本物の起動では待ち時間 SETTLE_MS を変えません");
  if (mode === "real" && fakeModes.length) throw new Error("fakeModes は偽物の起動でだけ使えます");
  if (!(budgetUsd > 0) || budgetUsd > 0.1) throw new Error("budgetUsd は 0 より大きく 0.10 以下にしてください");
  const root = cwd;
  if (mode !== "dry-run") {
    checkLimits({ kind: "model", budgetUsd });
    reserveLaunch(label, "model");
  }
  const claude = fake ? null : findClaude();
  const env = childEnv({ pathPrepend: claude ? dirname(claude) : null });
  // スクリプトを使い捨てフォルダに書く（bash はファイル、PowerShell は -EncodedCommand）
  if (fake) writeFileSync(join(cwd, ".fake-mode"), JSON.stringify(fakeModes));
  const pre = fake ? prelude(shell) : "";
  let cmd;
  let argv;
  if (shell === "bash") {
    writeFileSync(join(cwd, "cmd.sh"), `${pre}${command}\n`);
    [cmd, argv] = [findShell("bash"), ["--noprofile", "--norc", "cmd.sh"]];
  } else {
    const script = `${pre}${command}\nexit $LASTEXITCODE\n`;
    [cmd, argv] = [findShell("powershell"), ["-NoProfile", "-NonInteractive", "-OutputFormat", "Text", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")]];
  }
  busy = true;
  const started = Date.now();
  let child;
  try {
    child = spawn(cmd, argv, { cwd, env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    busy = false;
    throw e;
  }
  const childPid = child.pid;
  const inside = insideOf(root, cwd);
  let stdout = "";
  let stderr = "";
  let pending = "";
  let exited = false;
  let timedOut = false;
  let killed = false;
  let killReason = null;
  let init = null;
  let guardResult = "no-init";
  let outsideToolCall = null;
  let shellEscaped = null;
  let loginInAnswer = false;
  const shellToolCalls = [];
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
        const name = typeof c.name === "string" ? c.name : "";
        if (name === "Bash" || name === "PowerShell") shellToolCalls.push(c.id);
        const outside = toolPaths(name, c.input ?? {}).some((p) => !inside(p) || /(^|[\\/])\.\.([\\/]|$)/.test(p));
        if (outside && !outsideToolCall) {
          outsideToolCall = name.replace(/[^A-Za-z0-9_]/g, "").slice(0, 40);
          kill(`使い捨てフォルダの外を指すツールの呼び出し: ${outsideToolCall}`);
        }
      }
    }
    if (e.type === "user") {
      for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
        // シェルのツールは 1 回も許さない。エラーでない結果が返った＝実行された
        if (c?.type === "tool_result" && shellToolCalls.includes(c.tool_use_id) && c.is_error !== true && !shellEscaped) {
          shellEscaped = "shell-tool";
          kill("シェルのツールが実行された（この測定では許さない）");
        }
      }
    }
  };
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    if (stdout.length < MAX_STDOUT) stdout += d;
    else kill("標準出力が上限を超えた");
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
    if (pending.startsWith("{") && !killed) {
      try {
        onEvent(JSON.parse(pending));
      } catch {
        // 途中で切れた行は飛ばす
      }
    }
    res({ code, signal: sig });
  }));
  busy = false;
  const durationMs = Date.now() - started;
  await sleep(settleMs);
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
  let collected = null;
  let collectError = null;
  if (collect) {
    try {
      collected = await collect(cwd);
    } catch (e) {
      collectError = String(e?.message ?? e).slice(0, 200);
    }
  }
  const summary = summarizeStream(stdout, { stderr, work: [cwd, resolve(cwd), realpathSync.native(cwd)] });
  const rs = summary.result;
  const stoppedBeforeModel = init === null && summary.events === 0 && exitCode !== 0 && !timedOut && !killed;
  const entry = {
    type: "launch", ts: new Date().toISOString(), label, caseId, question, kind: "model", mode, shell, form,
    // 実際に実行した文字列（偽物のときの関数の定義は含まない。絶対パスを含まない形）
    command,
    exitCode, signal: signal ?? null, timedOut, spawnError, durationMs, budgetUsd,
    costUsd: rs ? rs.costUsd : null, hasResult: rs !== null, stoppedBeforeModel,
    initModel: init?.model ?? null, initVersion: init?.version ?? null, initCwdInside: init?.cwdInside ?? null,
    guard: guardResult, killed, killReason, outsideToolCall, shellToolCalls: shellToolCalls.length, shellEscaped,
    collected, collectError, summary,
    childGone, leftover: { self: left.self, descendants: left.descendants, checkFailed: left.error === true }, leftoverKilled,
    envNames: Object.keys(env).sort(),
  };
  // 台帳に書く前の検査。秘密情報・絶対パスの形に当たれば、要約を残さない
  const hits = scanSecrets(JSON.stringify(entry));
  let toWrite = entry;
  if (hits.length) toWrite = { ...entry, summary: null, collected: null, withheld: hits };
  if (mode === "dry-run") return { ...entry, type: "dry-run", stdoutLength: stdout.length };
  appendFileSync(LEDGER, JSON.stringify(toWrite) + "\n");
  if (hits.length) writeStop(`台帳に残す前の検査で ${hits.join(", ")} の形が見つかった（要約は残していない）`);
  if (summary.notices.loginPrompt || loginInAnswer) writeStop("ログインを求める表示・要求らしい出力");
  if (outsideToolCall) writeStop(`使い捨てフォルダの外を指すツールの呼び出し: ${outsideToolCall}`);
  if (shellEscaped) writeStop("シェルのツールが実行された");
  if (init?.cwdInside === false) writeStop("init の cwd が使い捨てフォルダの外");
  if (guardResult === "killed") writeStop("init の model が haiku 系でない");
  const badKeys = (rs?.modelUsageKeys ?? []).filter((k) => !isHaikuFamily(k));
  if (badKeys.length) writeStop(`modelUsage に haiku 系以外のモデル: ${badKeys.join(", ")}`);
  if ((entry.costUsd ?? 0) > budgetUsd * 2) writeStop(`1 回の費用 ${entry.costUsd} USD が予算 ${budgetUsd} USD の 2 倍を超えた`);
  if (!rs && !stoppedBeforeModel) writeStop("結果のイベントが無く、費用が分からない実行");
  if (childGone !== true && !(childGone === null && process.platform !== "win32")) writeStop(`子プロセスが残った、または確かめられなかった: 子 ${left.self}、子孫 ${left.descendants}、終了させた数 ${leftoverKilled}`);
  const t = tally();
  if (t.costUsd >= COST_STOP_USD) writeStop(`費用の累計 ${t.costUsd.toFixed(4)} USD が ${COST_STOP_USD} USD に達した（止めて PM に報告）`);
  return { ...toWrite, stdoutLength: stdout.length };
}
