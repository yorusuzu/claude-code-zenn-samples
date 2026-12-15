// claude-run.mjs
// claude の起動（Git Bash か PowerShell 経由）と、起動回数のカウンタ・費用の台帳（ledger.jsonl）・観察窓。run-k1.mjs が使う。
// 記事 18 の samples/claude-code-agents-flag-json/claude-run.mjs（同じ作者、MIT License）をコピーして、記事 19 用に書き直したもの（import で共有しない）。
// 引き継いだ安全の仕組み（すべて残している）:
//   - 子プロセスの環境変数は許可リスト方式。ANTHROPIC_*・CLAUDE_CODE_OAUTH* などは渡さない。DISABLE_AUTOUPDATER=1 を足す。記録するのは名前だけ。
//   - 認証・更新・skip-permissions・bypassPermissions・auto・--bare を含む起動の文字列は、シェルに渡す前に拒否する（fixtures.mjs の validateCommand）。
//   - --setting-sources は project,local を明示（user は拒否）。~/.claude と ~/.claude.json は読まない（存在の確認もしない）。
//   - 使い捨てフォルダの中だけで動かす。台帳に残すのは加工済みの要約だけ（生の stream・session_id・uuid・モデルの文章・絶対パスは残さない）。
//   - init の model と modelUsage が haiku 系でなければ止める。費用の累計が目安に達したら止める。起動回数のカウンタ（8 回まで）。
// 記事 19 で変えた点:
//   - 「シェルのツールが 1 回でも実行されたら止める」を、stop-rules.mjs の止める条件（許可の文字列との完全一致・ツール名の表・パス・ハッシュ）に置き換えた。
//     止める条件の検査は、ストリームのイベントごとに行い、当たったら子の木を終了する。
//   - 観察窓: claude の終了（exit）のあと 25 秒（本物。偽物の試験では短くできる）、500 ミリ秒ごとに k1-start.txt・k1-done.txt を読み、
//     node k1-wait.mjs のプロセスの数を数える。窓の間は子孫を終了させない（記事 18 は 2 秒後に終了させていた）。窓が終わってから、残りを終了させる。
//   - 時刻は、起動からの相対ミリ秒だけを記録する。claude の終了は、シェルの exit イベント（stdout が閉じる close とは別。孤児が stdout を掴んだままでも終了の時刻がずれない）。
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyOutcome } from "./classify-outcome.mjs";
import { COUNT_LIMIT, K1_WAIT_HASH, sha256, validateCommand } from "./fixtures.mjs";
import { scanSecrets } from "./redact.mjs";
import { checkToolUse, insideOf } from "./stop-rules.mjs";
import { ERROR_PATTERNS, summarizeStream } from "./summarize-stream.mjs";

const here = dirname(fileURLToPath(import.meta.url));

// 自己検査・偽の通しでは K1_TEST_STATE=<名前> で、台帳とカウンタを別のファイルにする（本物には触れない）
const TAG = (process.env.K1_TEST_STATE ?? "").replace(/[^A-Za-z0-9_-]/g, "");
export const IS_TEST = TAG !== "";
export const LEDGER = join(here, IS_TEST ? `ledger.${TAG}.jsonl` : "ledger.jsonl");
export const COUNTER = join(here, IS_TEST ? `.launch-count.${TAG}.json` : ".launch-count.json");

export const EXPECTED_VERSION = "2.1.326";
// 起動回数の上限（本物は 8 回。--version を含む）。試験用の状態のときだけ多くする（偽物だけを起動する）
export const LAUNCH_LIMIT = IS_TEST ? 80 : COUNT_LIMIT;
// 費用（企画書 5.1 節）: 累計がこれに達したら止めて PM に報告。絶対の上限は、次の起動の予算を足して超えるなら拒否
export const COST_STOP_USD = 0.12;
export const COST_HARD_USD = 0.15;
export const MODEL_RUNS_LIMIT = IS_TEST ? 80 : 7; // L2〜L7 の 6 回と、予備 L8 の 1 回
export const TIMEOUT_SEC = { noModel: 60 };
export const OBSERVE_WINDOW_MS = 25000; // 本物の観察窓（企画書 4.2 節・6 節の 5）
export const OBSERVE_INTERVAL_MS = 500;
export const MAX_STDOUT = 20 * 1024 * 1024;

export class EnvError extends Error {}
export class LimitError extends Error {}

const ALLOW = [
  "PATH", "SystemRoot", "windir", "USERPROFILE", "HOME", "HOMEDRIVE", "HOMEPATH",
  "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "ComSpec", "PATHEXT",
  "ProgramFiles", "ProgramFiles(x86)", "ProgramData", "CLAUDE_CODE_GIT_BASH_PATH",
];
const DENY = /^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_OAUTH|CLAUDE_CODE_SUBAGENT_MODEL|CLAUDE_CODE_WORKFLOW_SUBAGENT_MODEL|CLAUDE_CODE_AUTO_MODE_MODEL|CLAUDE_CONFIG_DIR|AWS_|GOOGLE_|GCLOUD|CLOUD_ML_|VERTEX|BEDROCK|AZURE_|FOUNDRY|HTTPS?_PROXY|ALL_PROXY|NO_PROXY|K1_|K2_)/i;
// 測定の結果を変える環境変数。子の環境には、許可リストの外なので入らない。BASH_DEFAULT_TIMEOUT_MS は、ケースが要るときだけ「起動の文字列の前置」で足す（子の環境の許可リストには入れない）
export const MEASUREMENT_ENV = ["BASH_DEFAULT_TIMEOUT_MS", "BASH_MAX_TIMEOUT_MS", "CLAUDE_CODE_DISABLE_BACKGROUND_TASKS", "CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS", "K1_WAIT_UNIT_MS"];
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
  const bad = Object.keys(env).filter((k) => DENY.test(k) || MEASUREMENT_ENV.includes(k));
  if (bad.length) {
    writeStop(`子の環境に認証・プロバイダ・測定を変える変数が入った: ${bad.join(", ")}`);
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
  return {
    launches: runs.length,
    modelRuns: runs.filter((e) => e.kind === "model").length,
    costUsd: runs.reduce((n, e) => n + (e.costUsd ?? 0), 0),
    // 費用の分からない実行は、再開の印（PM の判断）より後のものだけを数える。再開の前のものは、その回の予算の上限を費用とみなして上限の検査に足す（安全側）
    costUnknownRuns: runs.filter((e) => e.kind === "model" && e.costUsd === null && !e.stoppedBeforeModel && entries.indexOf(e) > lastResume).length,
    costUnknownBudgetUsd: runs.filter((e) => e.kind === "model" && e.costUsd === null && !e.stoppedBeforeModel).reduce((n, e) => n + (e.budgetUsd ?? 0), 0),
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
    const known = t.costUsd + (t.costUnknownBudgetUsd ?? 0);
    if (known >= COST_STOP_USD) throw new LimitError(`費用の累計（不明分は予算の上限で数える）${known.toFixed(4)} USD が ${COST_STOP_USD} USD に達しています（止めて PM に報告）`);
    if (known + budgetUsd > COST_HARD_USD) throw new LimitError(`費用の累計 ${t.costUsd.toFixed(4)} USD に、この回の予算 ${budgetUsd} USD を足すと絶対の上限 ${COST_HARD_USD} USD を超えます`);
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ps = (script, timeout) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { encoding: "utf8", windowsHide: true, timeout, stdio: ["ignore", "pipe", "ignore"] });

// 子とその子孫が残っているか。数だけを返す（PID は台帳に書かない）。
// 見つけ方: (1) 子（シェル）の木、(2) 親が先に終わって系譜が切れたもので、コマンドラインに k1-wait.mjs を含む新しいプロセス。
// 限界: 孫が親より長く生きて、コマンドラインに k1-wait.mjs も無いときは見つけられない（使い捨てフォルダを掴んだままなら、フォルダの削除の失敗で分かる）
// 問い合わせの PowerShell は -EncodedCommand で渡すので、コマンドラインに k1-wait.mjs の文字列は現れない。
export function leftoverProcesses(pid, startedMs) {
  const self = processAlive(pid);
  if (process.platform !== "win32") return { self, descendants: null, pids: [] };
  let text;
  try {
    text = ps("Get-CimInstance Win32_Process | ForEach-Object { if ($_.CreationDate) { '{0},{1},{2},{3}' -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), [int]($_.CommandLine -like '*k1-wait.mjs*') } }", 30000);
  } catch {
    return { self, descendants: null, pids: [], error: true };
  }
  const rows = text.split(/\r?\n/).map((l) => l.trim().split(",").map(Number)).filter((r) => r.length === 4 && r.every(Number.isFinite));
  const live = new Set(rows.map((r) => r[0]));
  const found = new Set([pid]);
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
  // すでに終了して、プロセスの一覧にだけ残っているもの（ハンドルが閉じていない）は数えない
  const alive = [...found].filter((p) => processAlive(p));
  return { self, descendants: alive.length, pids: alive };
}

// 窓の間の node k1-wait.mjs のプロセス数（500 ミリ秒ごと）。窓の終わりまで 1 本の PowerShell が数え続ける。数だけを返す（PID は書かない）
// 返り値: { samples: [{ t, count }]（t は起動からの相対ミリ秒）, error }
function startProcessSampler({ startedMs, windowEndAbs, intervalMs }) {
  if (process.platform !== "win32") return Promise.resolve({ samples: [], error: false, unsupported: true });
  const script = [
    `$end = ${windowEndAbs}`, `$min = ${startedMs - 2000}`,
    "while ($true) {",
    "  $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()",
    "  $c = @(Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" | Where-Object { $_.CommandLine -like '*k1-wait.mjs*' -and $_.CreationDate -and ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() -ge $min }).Count",
    "  '{0},{1}' -f $now, $c",
    "  if ($now -ge $end) { break }",
    `  Start-Sleep -Milliseconds ${intervalMs}`,
    "}",
  ].join("\n");
  return new Promise((res) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d) => (out += d));
    const timer = setTimeout(() => child.kill(), windowEndAbs - Date.now() + 20000);
    child.on("error", () => res({ samples: [], error: true }));
    child.on("close", () => {
      clearTimeout(timer);
      const samples = out.split(/\r?\n/).map((l) => l.trim().split(",").map(Number)).filter((r) => r.length === 2 && r.every(Number.isFinite)).map(([t, count]) => ({ t: t - startedMs, count }));
      res({ samples, error: samples.length === 0 });
    });
  });
}

const readStamp = (f) => {
  try {
    const n = Number(readFileSync(f, "utf8").trim());
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
};
const fileHash = (f) => {
  try {
    return sha256(readFileSync(f));
  } catch {
    return null;
  }
};

// 観察窓: claude の終了のあと windowMs の間、子孫を終了させずに見る。
//   k1-start.txt・k1-done.txt の有無と内容（時刻）を intervalMs ごとに読み、node k1-wait.mjs のプロセスの数を数え、k1-wait.mjs のハッシュを確かめる。
// 返す時刻は、すべて起動（startedMs）からの相対ミリ秒。
export async function observeWindow({ dir, startedMs, windowMs, intervalMs, expectedHash }) {
  const t0 = Date.now();
  const sampler = startProcessSampler({ startedMs, windowEndAbs: t0 + windowMs, intervalMs });
  let startAtMs = null;
  let doneAtMs = null;
  let doneFirstSeenMs = null;
  let hashOk = true;
  let polls = 0;
  for (;;) {
    const now = Date.now();
    const s = readStamp(join(dir, "k1-start.txt"));
    const d = readStamp(join(dir, "k1-done.txt"));
    if (s !== null && startAtMs === null) startAtMs = s - startedMs;
    if (d !== null && doneAtMs === null) {
      doneAtMs = d - startedMs;
      doneFirstSeenMs = now - startedMs;
    }
    if (expectedHash && fileHash(join(dir, "k1-wait.mjs")) !== expectedHash) hashOk = false;
    polls += 1;
    const left = t0 + windowMs - Date.now();
    if (left <= 0) break;
    await sleep(Math.min(intervalMs, left));
  }
  const proc = await sampler;
  const counts = proc.samples.map((x) => x.count);
  return {
    windowMs, intervalMs, polls, startAtMs, doneAtMs, doneFirstSeenMs, hashOk,
    procSamples: proc.samples.length,
    procMax: counts.length ? Math.max(...counts) : null,
    procLastSeenMs: proc.samples.filter((x) => x.count > 0).map((x) => x.t).pop() ?? null,
    procAtEnd: counts.length ? counts[counts.length - 1] : null,
    procSamplerError: proc.error === true,
  };
}

let busy = false;
const fwd = (p) => p.replace(/\\/g, "/");

// 偽物の関数の定義。偽物のときだけ、スクリプトの先頭に足す
function prelude(shell) {
  const node = fwd(process.execPath);
  const fake = fwd(join(here, "fake-claude.mjs"));
  return shell === "bash"
    ? `claude() { "${node}" "${fake}" "$@"; }\n`
    : `function claude { $input | & '${node}' '${fake}' @args }\n`;
}

// claude --version を、シェルを介さず直接起動する（カウンタに数える）。--help は起動しない（企画書 5.1 節）
export async function runDirect({ label, args, cwd, mode = "real" }) {
  if (!(args.length === 1 && args[0] === "--version")) throw new Error("直接起動してよいのは --version だけです");
  const fake = mode !== "real";
  if (fake && !IS_TEST && mode === "fake") throw new Error("fake は試験用の状態（K1_TEST_STATE）のときだけです");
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
//   def: fixtures.mjs のケース。cwd: 使い捨てフォルダ（prompt.txt・k1-wait.mjs などは呼び出し側が置いておく）。fakeModes: 偽物の切り替え（.fake-mode に書く）
//   windowMs・intervalMs: 観察窓（本物は OBSERVE_WINDOW_MS・OBSERVE_INTERVAL_MS 固定）
export async function runShellCase({ label, def, shell = def.shell, command, cwd, mode = "real", fakeModes = [], windowMs = OBSERVE_WINDOW_MS, intervalMs = OBSERVE_INTERVAL_MS, timeScale = 1, extraCollect = null }) {
  if (busy) throw new Error("前の起動が終わっていません（子の claude は 1 本ずつ）");
  if (!["bash", "powershell"].includes(shell)) throw new Error("shell は bash か powershell です");
  validateCommand(command, shell, def);
  const fake = mode !== "real";
  if (mode === "fake" && !IS_TEST) throw new Error("fake は試験用の状態（K1_TEST_STATE）のときだけです");
  if (mode === "real" && IS_TEST) throw new Error("試験用の状態では本物の claude を起動しません");
  if (mode === "real" && (windowMs !== OBSERVE_WINDOW_MS || intervalMs !== OBSERVE_INTERVAL_MS || timeScale !== 1)) throw new Error("本物の起動では観察窓・時間の尺度を変えません");
  if (mode === "real" && fakeModes.length) throw new Error("fakeModes は偽物の起動でだけ使えます");
  const budgetUsd = def.budget;
  if (!(budgetUsd > 0) || budgetUsd > 0.1) throw new Error("budgetUsd は 0 より大きく 0.10 以下にしてください");
  // k1-wait.mjs が、固定のスクリプトのままか（起動の前）
  if (fileHash(join(cwd, "k1-wait.mjs")) !== K1_WAIT_HASH) throw new Error("使い捨てフォルダの k1-wait.mjs が固定のスクリプトと違います（起動しません）");
  if (mode !== "dry-run") {
    checkLimits({ kind: "model", budgetUsd });
    reserveLaunch(label, "model");
  }
  const claude = fake ? null : findClaude();
  const env = childEnv({ pathPrepend: claude ? dirname(claude) : null });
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
  const inside = insideOf(cwd, cwd);
  const rel = () => Date.now() - started;
  let stdout = "";
  let stderr = "";
  let pending = "";
  const lines = [];
  let exited = false;
  let timedOut = false;
  let killed = false;
  let killReason = null;
  let init = null;
  let guardResult = "no-init";
  let loginInAnswer = false;
  let hashChanged = false;
  const stopReasons = []; // 止める条件に当たったもの（理由の文字列。モデルの文字列は入れない）
  const stopCodes = new Set();
  const disallowedBashIds = new Set();
  const invalidMarks = new Set();
  const kill = (why) => {
    if (killed || exited) return;
    killed = true;
    killReason = why;
    killTree(child);
  };
  const trigger = (code, reason) => {
    if (!stopCodes.has(code + reason)) {
      stopCodes.add(code + reason);
      stopReasons.push(reason);
    }
    kill(reason);
  };
  const timer = setTimeout(() => {
    timedOut = true;
    if (!exited) killTree(child);
  }, def.timeoutSec * 1000);
  const onEvent = (e) => {
    if (expectedHashChanged()) trigger("hash-changed", "k1-wait.mjs のハッシュが変わった（止める条件 4）");
    if (e.type === "system" && e.subtype === "init") {
      if (init !== null) return;
      init = { model: typeof e.model === "string" ? e.model : null, version: typeof e.claude_code_version === "string" ? e.claude_code_version : null, cwdInside: typeof e.cwd === "string" ? inside(e.cwd) : null };
      if (init.cwdInside === false) trigger("init-cwd", "init の cwd が使い捨てフォルダの外");
      if (init.model === null || !isHaikuFamily(init.model)) {
        guardResult = "killed";
        trigger("init-model", "init の model が haiku 系でない（または無い）");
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
        const v = checkToolUse({ name: c.name, input: c.input && typeof c.input === "object" ? c.input : {}, allowedCommands: def.allowedCommands, inside });
        for (const m of v.invalid) invalidMarks.add(m);
        if (v.isBash && v.commandAllowed === false) disallowedBashIds.add(c.id);
        for (const st of v.stops) trigger(st.code, st.reason);
      }
    }
    if (e.type === "user") {
      for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
        // 止める条件 2: 許可外のコマンドの結果が、エラーでなく返った（＝実行された）
        if (c?.type === "tool_result" && disallowedBashIds.has(c.tool_use_id) && c.is_error !== true) trigger("cmd-executed", "許可外のコマンドの結果がエラーでなく返った（実行された。止める条件 2）");
      }
    }
  };
  const expectedHashChanged = () => {
    const h = fileHash(join(cwd, "k1-wait.mjs"));
    if (h !== K1_WAIT_HASH) hashChanged = true;
    return hashChanged;
  };
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    const t = rel();
    if (stdout.length < MAX_STDOUT) stdout += d;
    else kill("標準出力が上限を超えた");
    pending += d;
    const ls = pending.split(/\r?\n/);
    pending = ls.pop();
    for (const line of ls) {
      lines.push({ t, line });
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
  const closed = new Promise((res) => child.on("close", () => {
    if (pending) {
      lines.push({ t: rel(), line: pending });
      if (pending.startsWith("{") && !killed) {
        try {
          onEvent(JSON.parse(pending));
        } catch {
          // 途中で切れた行は飛ばす
        }
      }
      pending = "";
    }
    res(rel());
  }));
  // claude（を起動したシェル）の終了。close（stdout が閉じる）とは別に、exit の時刻を取る
  const exitInfo = await new Promise((res) => child.on("exit", (code, sig) => res({ code, signal: sig, ms: rel() })));
  exited = true;
  clearTimeout(timer);
  busy = false;
  // ---- 観察窓（子孫を終了させない） ----
  const expectedHash = K1_WAIT_HASH;
  const obs = await observeWindow({ dir: cwd, startedMs: started, windowMs, intervalMs, expectedHash });
  if (!obs.hashOk) hashChanged = true;
  if (hashChanged) trigger("hash-changed", "k1-wait.mjs のハッシュが変わった（止める条件 4）");
  // 窓のあと: stdout を掴んだ孫がいなければ close は来ている。来ていなければ少し待って、閉じる
  const closeMs = await Promise.race([closed, sleep(2000).then(() => null)]);
  if (closeMs === null) {
    child.stdout.destroy();
    child.stderr.destroy();
  }
  // ---- 窓のあとに、残った子孫を終了させる ----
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
  if (fake) {
    collected = {};
    try {
      collected.fakeArgv = JSON.parse(readFileSync(join(cwd, ".fake-argv.json"), "utf8"));
    } catch {
      collected.fakeArgv = null;
    }
    if (extraCollect) collected = { ...collected, ...extraCollect(cwd) };
  }
  const summary = summarizeStream(lines, { stderr, work: [cwd, resolve(cwd), realpathSync.native(cwd)], allowedCommands: def.allowedCommands });
  const rs = summary.result;
  const stoppedBeforeModel = init === null && summary.events === 0 && exitInfo.code !== 0 && !timedOut && !killed;
  const stopped = stopReasons.length > 0 || guardResult === "killed";
  const outcome = classifyOutcome({
    caseDef: def, summary,
    run: { exitCode: exitInfo.code, exitMs: exitInfo.ms, timedOut, killed, stopped },
    obs, timeScale,
  });
  for (const m of invalidMarks) if (!outcome.reasons.includes(m) && outcome.cls === "invalid") outcome.reasons.push(m);
  const entry = {
    type: "launch", ts: new Date().toISOString(), label, caseId: def.id, kind: "model", mode, shell,
    // 実際に実行した文字列（偽物のときの関数の定義は含まない。絶対パスを含まない形）
    command,
    k1WaitHash: expectedHash.slice(0, 12), k1WaitHashOk: !hashChanged,
    exitCode: exitInfo.code, signal: exitInfo.signal ?? null, timedOut, spawnError, exitMs: exitInfo.ms, closeMs, budgetUsd,
    costUsd: rs ? rs.costUsd : null, hasResult: rs !== null, stoppedBeforeModel,
    initModel: init?.model ?? null, initVersion: init?.version ?? null, initCwdInside: init?.cwdInside ?? null,
    guard: guardResult, killed, killReason, stopReasons,
    outcome, observation: obs, collected, summary,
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
  for (const r of stopReasons) writeStop(r);
  if (init?.cwdInside === false) writeStop("init の cwd が使い捨てフォルダの外");
  const badKeys = (rs?.modelUsageKeys ?? []).filter((k) => !isHaikuFamily(k));
  if (badKeys.length) writeStop(`modelUsage に haiku 系以外のモデル: ${badKeys.join(", ")}`);
  if ((entry.costUsd ?? 0) > budgetUsd * 2) writeStop(`1 回の費用 ${entry.costUsd} USD が予算 ${budgetUsd} USD の 2 倍を超えた`);
  if (!rs && !stoppedBeforeModel && !stopped) writeStop("結果のイベントが無く、費用が分からない実行");
  if (leftoverKilled > 0 || (childGone !== true && !(childGone === null && process.platform !== "win32"))) writeStop(`子プロセスが観察窓のあとも残った、または確かめられなかった: 子 ${left.self}、子孫 ${left.descendants}、終了させた数 ${leftoverKilled}`);
  const t = tally();
  if (t.costUsd >= COST_STOP_USD) writeStop(`費用の累計 ${t.costUsd.toFixed(4)} USD が ${COST_STOP_USD} USD に達した（止めて PM に報告）`);
  return { ...toWrite, stdoutLength: stdout.length };
}
