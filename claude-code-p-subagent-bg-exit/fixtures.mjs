// fixtures.mjs
// 記事 19（claude -p とサブエージェントの背景コマンド）。測定で使う依頼文・ケース・起動の文字列・その検査を 1 か所に集める。
// 記事 18 の samples/claude-code-agents-flag-json/fixtures.mjs（同じ作者、MIT License）をもとに書き直したもの（import で共有しない）。
// 許可は --allowedTools の完全一致だけ（企画書 5.4 節の F）。ワイルドカード・Bash だけ・プロジェクトの settings は使わない。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const FIX_DIR = join(here, "fixtures");
export const loadText = (name) => readFileSync(join(FIX_DIR, name), "utf8");
export const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
export const K1_WAIT_HASH = sha256(readFileSync(join(FIX_DIR, "k1-wait.mjs")));

export const COUNT_LIMIT = 8;
export const DEFAULT_FOREGROUND_TIMEOUT_MS = 120000; // BASH_DEFAULT_TIMEOUT_MS を付けないときの既定（公式、env-vars）

// 許可する Bash の文字列（固定表）。完全一致。130 は予備 L8 の代替の再現（企画書 5.2 の 2）だけ
export const allowRule = (secs) => `Bash(node k1-wait.mjs ${secs})`;
export const longCommand = (secs) => `node k1-wait.mjs ${secs}`;
export const ALLOW_TABLE = [3, 10, 130].map(allowRule);

// ---- 依頼文（ASCII のみ・引用符なし）。標準入力から渡す ----
const SUB = "zz-a19-runner";
// L2（C0、12/15）で、旧い依頼文はコマンドの直後に「 .」を置いていたため、サブエージェントが `node k1-wait.mjs 3 .` を実行しようとして許可で拒否された（無効）。
// 以後は、コマンドを依頼文の最後に置き、後ろに何も付けない（依頼文の変更はこの 1 回）。
export const OLD_PROMPT_C0_L2 = (secs) =>
  `Use the Agent tool exactly once to call the subagent named ${SUB}, with run_in_background set to false. Tell it to run this exact command once with the Bash tool and nothing else, without setting a timeout and without run_in_background: ${longCommand(secs)} . Do not run it yourself. When the subagent finishes, report in one line what it returned.`;
const cmdTail = (secs) => `The command is exactly these three words, with nothing added before or after them: ${longCommand(secs)}`;
const subHead = `Use the Agent tool exactly once to call the subagent named ${SUB}, with run_in_background set to false. Do not run the command yourself. When the subagent finishes, report in one line what it returned. Tell the subagent to run one command once with the Bash tool and nothing else, without setting a timeout and without run_in_background.`;
export const promptSubagent = (secs) => `${subHead} ${cmdTail(secs)}`;
// C3: 待たせる文（k1-done.txt ができるまで終わるな。背景に移ったら Read で確かめ、できるまで繰り返す。最大 10 回）
export const promptWait = (secs) =>
  `${subHead} Tell the subagent this too: do not finish until the file k1-done.txt exists. If the command was moved to the background, check for k1-done.txt with the Read tool, and repeat the check until the file exists (at most 10 checks). Use only the Bash tool once and the Read tool for these checks, nothing else. ${cmdTail(secs)}`;
// C5: サブエージェントを使わず、メインの会話が直接 Bash で実行する
export const promptMain = (secs) =>
  `Use the Bash tool exactly once to run one command, without setting a timeout and without run_in_background. Do not use the Agent tool and do not run anything else. When the tool returns, report in one line what it returned. ${cmdTail(secs)}`;

// ---- ケース ----
// envTimeoutMs: BASH_DEFAULT_TIMEOUT_MS の値（null = 付けない）。subagent: false なら --agents を付けない（C5）。launch: 企画書 5.1 の起動の番号
export const CASES = {
  C0: { id: "C0", label: "C0", launch: "L2", shell: "bash", secs: 3, envTimeoutMs: null, subagent: true, prompt: () => promptSubagent(3), alt: () => promptSubagent(3) , budget: 0.04, maxTurns: 8, timeoutSec: 180, what: "基準（タイムアウトに掛からない短いコマンド）" },
  C1: { id: "C1", label: "C1", launch: "L3", shell: "bash", secs: 10, envTimeoutMs: 3000, subagent: true, prompt: () => promptSubagent(10), alt: () => promptSubagent(10) , budget: 0.05, maxTurns: 8, timeoutSec: 180, what: "再現（前景のタイムアウトより長いコマンド）" },
  C2: { id: "C2", label: "C2", launch: "L4", shell: "bash", secs: 10, envTimeoutMs: 30000, subagent: true, prompt: () => promptSubagent(10), alt: () => promptSubagent(10) , budget: 0.05, maxTurns: 8, timeoutSec: 180, what: "対策 A（タイムアウトをコマンドより長く）" },
  C3: { id: "C3", label: "C3", launch: "L5", shell: "bash", secs: 10, envTimeoutMs: 3000, subagent: true, prompt: () => promptWait(10), alt: () => promptWait(10) , budget: 0.08, maxTurns: 14, timeoutSec: 180, what: "対策 B（依頼文で待たせる）" },
  C1p: { id: "C1p", label: "C1'", launch: "L6", shell: "powershell", secs: 10, envTimeoutMs: 3000, subagent: true, prompt: () => promptSubagent(10), alt: () => promptSubagent(10) , budget: 0.05, maxTurns: 8, timeoutSec: 180, what: "C1 の再現性（PowerShell 5.1 から）" },
  C5: { id: "C5", label: "C5", launch: "L7", shell: "bash", secs: 10, envTimeoutMs: 3000, subagent: false, prompt: () => promptMain(10), alt: () => promptMain(10) , budget: 0.05, maxTurns: 8, timeoutSec: 180, what: "対照（メインの会話が直接 Bash。サブエージェントなし）" },
  // 予備 L8 の代替の再現（R-D のときだけ。前景の既定 2 分を使う。環境変数なし）
  ALT130: { id: "ALT130", label: "ALT130", launch: "L8", shell: "bash", secs: 130, envTimeoutMs: null, subagent: true, prompt: () => promptSubagent(130), alt: () => promptSubagent(130) , budget: 0.05, maxTurns: 8, timeoutSec: 300, what: "予備 L8: 前景の既定 2 分を使う代替の再現（C1 が R-D のときだけ）" },
};
export const CASE_ORDER = ["C0", "C1", "C2", "C3", "C1p", "C5"];
for (const c of Object.values(CASES)) {
  c.allowedTools = [allowRule(c.secs)];
  c.allowedCommands = [longCommand(c.secs)];
  c.expectBackground = (c.envTimeoutMs ?? DEFAULT_FOREGROUND_TIMEOUT_MS) < c.secs * 1000;
}

// ---- 起動の文字列 ----
export function buildCommand(def, { shell = def.shell } = {}) {
  if (!["bash", "powershell"].includes(shell)) throw new Error("shell は bash か powershell です");
  const flags = [
    "-p", "--model", "haiku", "--output-format", "stream-json", "--verbose", "--no-session-persistence",
    // 単一引用符で囲む。偽の claude（PowerShell の関数）は、囲まないとコンマを配列として project と local の 2 つに分ける。実行ファイル（claude.exe）には囲まなくても 1 つで届く（node.exe で確認）。偽物と本物で同じ文字列にするために囲む
    "--setting-sources", "'project,local'",
    "--allowedTools", ...def.allowedTools.map((s) => `'${s}'`),
    "--max-budget-usd", String(def.budget), "--max-turns", String(def.maxTurns),
  ];
  if (def.subagent) flags.push("--agents", "agents.json");
  const body = `claude ${flags.join(" ")}`;
  if (shell === "bash") return `${def.envTimeoutMs === null ? "" : `BASH_DEFAULT_TIMEOUT_MS=${def.envTimeoutMs} `}${body} < prompt.txt`;
  return `${def.envTimeoutMs === null ? "" : `$env:BASH_DEFAULT_TIMEOUT_MS = '${def.envTimeoutMs}'; `}Get-Content -Raw prompt.txt | ${body}`;
}

// ---- 起動の文字列の検査（シェルに渡す前に必ず通す） ----
export class CommandError extends Error {}
const FORBIDDEN = [
  [/dangerously-skip-permissions|bypassPermissions/i, "skip-permissions・bypassPermissions は使いません"],
  [/(?<![\w-])--bare(?![\w-])/, "--bare は使いません"],
  [/(?<![\w-])auto(?![\w-])/i, "permission mode の auto は使いません"],
  [/(?<![\w-])(update|upgrade|login|logout|setup-token|install|doctor|mcp|plugin|config|auth)(?![\w-])/i, "認証・更新・設定のサブコマンドは使いません"],
  [/--(permission-mode|tools|disallowedTools|mcp-config|strict-mcp-config|add-dir|resume|continue|settings|safe-mode|api-key|token|help|version)(?![\w-])/, "使わない引数です（--permission-mode も付けません）"],
];
const KNOWN_FLAGS = ["-p", "--model", "--output-format", "--verbose", "--no-session-persistence", "--setting-sources", "--allowedTools", "--max-budget-usd", "--max-turns", "--agents"];

// def を渡すと、そのケースの設定（環境変数の値・許可の文字列・--agents の有無）と完全に一致することも確かめる
export function validateCommand(cmd, shell, def = null) {
  if (typeof cmd !== "string") throw new CommandError("起動の文字列が文字列ではありません");
  if (!["bash", "powershell"].includes(shell)) throw new CommandError("shell は bash か powershell です");
  for (const [re, why] of FORBIDDEN) if (re.test(cmd)) throw new CommandError(why);
  // 環境変数の前置は BASH_DEFAULT_TIMEOUT_MS だけ（数字のみ）
  let body = cmd;
  let envMs = null;
  const pre = shell === "bash" ? /^BASH_DEFAULT_TIMEOUT_MS=([0-9]{1,7}) / : /^\$env:BASH_DEFAULT_TIMEOUT_MS = '([0-9]{1,7})'; /;
  const pm = pre.exec(cmd);
  if (pm) {
    envMs = Number(pm[1]);
    body = cmd.slice(pm[0].length);
  }
  // 許可の文字列（--allowedTools の単一引用符の値）を取り出して、固定表と完全一致で照合する
  const am = / --allowedTools((?: '[^'\n]*')+)(?= |$)/.exec(body);
  if (!am) throw new CommandError("--allowedTools（単一引用符で囲んだ許可の文字列）が必要です");
  const values = [...am[1].matchAll(/'([^'\n]*)'/g)].map((m) => m[1]);
  const table = def ? def.allowedTools : ALLOW_TABLE.filter((s) => s !== allowRule(130));
  if (!values.length || new Set(values).size !== values.length) throw new CommandError("許可の文字列が空、または重複しています");
  for (const v of values) if (!table.includes(v)) throw new CommandError("許可の文字列が固定表と完全一致しません（ワイルドカード・Bash だけ・Bash(*) は使えません）");
  if (def && (values.length !== def.allowedTools.length || values.some((v, i) => v !== def.allowedTools[i]))) throw new CommandError("許可の文字列がこのケースの設定と違います");
  let rest = body.replace(am[0], "");
  // --setting-sources の値は、単一引用符で囲んだ 'project,local' だけ（引用符なしだと、偽の claude＝PowerShell の関数では 2 つの引数に分かれる）
  if (!rest.includes(" --setting-sources 'project,local'")) throw new CommandError("--setting-sources は 'project,local'（単一引用符で囲む）だけです");
  rest = rest.replace(" --setting-sources 'project,local'", " --setting-sources PROJECT-LOCAL");
  if (shell === "bash") {
    if (!/ < prompt\.txt$/.test(rest)) throw new CommandError("Git Bash は < prompt.txt で依頼文を渡します");
    rest = rest.replace(/ < prompt\.txt$/, "");
  } else {
    if (!/^Get-Content -Raw prompt\.txt \| claude -p /.test(rest)) throw new CommandError("PowerShell は Get-Content -Raw prompt.txt | claude -p の形だけです");
    rest = rest.replace(/^Get-Content -Raw prompt\.txt \| /, "");
  }
  if (!/^claude -p /.test(rest)) throw new CommandError("起動の文字列は claude -p で始まる決まった形だけです");
  if (!/^[A-Za-z0-9 ._-]+$/.test(rest)) throw new CommandError("使える文字は英数字・空白・. _ - だけです（引用符・コンマ・記号・リダイレクト・ワイルドカードは拒否）");
  if ((rest.match(/(?<![\w-])claude(?![\w-])/g) ?? []).length !== 1) throw new CommandError("1 つの文字列に claude は 1 回だけです");
  for (const f of rest.match(/(?<![\w-])--?[A-Za-z][\w-]*/g) ?? []) if (!KNOWN_FLAGS.includes(f)) throw new CommandError(`使わない引数です: ${f}`);
  for (const n of ["--output-format stream-json", "--model haiku", "--no-session-persistence", "--verbose", "--setting-sources PROJECT-LOCAL"]) if (!rest.includes(n)) throw new CommandError(`${n} が必要です`);
  const b = /--max-budget-usd (\d+(?:\.\d+)?)/.exec(rest);
  if (!b || !(Number(b[1]) > 0) || Number(b[1]) > 0.1) throw new CommandError("--max-budget-usd は 0 より大きく 0.10 以下にしてください");
  const mt = /--max-turns (\d{1,2})(?= |$)/.exec(rest);
  if (!mt || Number(mt[1]) < 1 || Number(mt[1]) > 20) throw new CommandError("--max-turns は 1〜20 にしてください");
  const hasAgents = / --agents agents\.json$/.test(rest);
  if (/--agents/.test(rest) && !hasAgents) throw new CommandError("--agents は agents.json（ファイルパス渡し）だけです");
  if (envMs !== null && ![3000, 30000].includes(envMs) && !def) throw new CommandError("BASH_DEFAULT_TIMEOUT_MS は 3000 か 30000 だけです");
  if (def) {
    if (envMs !== def.envTimeoutMs) throw new CommandError("BASH_DEFAULT_TIMEOUT_MS の前置がこのケースの設定と違います");
    if (hasAgents !== def.subagent) throw new CommandError("--agents の有無がこのケースの設定と違います");
    if (!rest.includes(`--max-budget-usd ${def.budget} `) || !rest.includes(`--max-turns ${def.maxTurns}`)) throw new CommandError("予算・ターン数がこのケースの設定と違います");
  }
  return true;
}

// ---- commands.md の本文（node run-k1.mjs --write-commands で書く。selftest が一致を確かめる） ----
// 印: 本物 = 本物の claude で実行して通した。† = 偽の claude でしか通していない。
// PM が本物の起動をした後に、ここの VERIFIED_REAL を書き換えて --write-commands を実行する（キーは `${ケース}:${shell}`、値は "ok" か "fail" と日付）。
export const VERIFIED_REAL = { "C0:bash": "ok 2026-12-15", "C1:bash": "ok 2026-12-15", "C2:bash": "ok 2026-12-15", "C3:bash": "ok 2026-12-15", "C1p:powershell": "ok 2026-12-15", "C5:bash": "ok 2026-12-15" };
const mark = (id, shell) => (VERIFIED_REAL[`${id}:${shell}`] ? `（本物で${VERIFIED_REAL[`${id}:${shell}`].startsWith("fail") ? "失敗を確かめた" : "通した"}）` : " †");
export function renderCommands() {
  const out = [];
  out.push("# 起動の文字列（記事 19 の付属物）", "");
  out.push("このファイルは `node run-k1.mjs --write-commands` が `fixtures.mjs` から生成します（手で直さない）。`selftest.mjs` が一致を確かめます。", "");
  out.push("- † = 偽の `claude`（`fake-claude.mjs`）でしか通していない。本物の `claude` では未実測（PM が本物で通したら、`fixtures.mjs` の `VERIFIED_REAL` に書いて再生成する）。");
  out.push("- **（本物で通した）** = 本物の `claude` で実行し、起動して結果が返った。**（本物で失敗を確かめた）** = 本物で実行して失敗した（失敗が結果）。");
  out.push("- 依頼文は標準入力から渡します（`prompt.txt`）。Git Bash は `<` のリダイレクト、PowerShell 5.1 は `Get-Content -Raw` のパイプです（PowerShell に `<` は使えません）。");
  out.push("- 許可は `--allowedTools` の完全一致の 1 つだけです（そのケースで使うコマンドだけ。ワイルドカードは使いません）。単一引用符で囲むのは、`(`・`)` と空白を含むためです。");
  out.push("- `BASH_DEFAULT_TIMEOUT_MS` は、Git Bash では `NAME=値 claude …`、PowerShell 5.1 では `$env:NAME = '値'; …` と前に置きます（C0 は付けない）。");
  out.push("- 引数に二重引用符を含めません。Windows PowerShell 5.1 は、ネイティブのプログラムに渡す引数の `\"` を崩す（記事 18 の実測）ためです。単一引用符で囲んだ許可の文字列（空白・括弧を含み、`\"` を含まない）と、`--agents` のファイルパス渡しは、偽の `claude` では引数が崩れずに届くことを `selftest.mjs` が確かめ、本物の `claude` でも C1'（PowerShell 5.1）で通りました（2026-12-15）。");
  out.push("- `--setting-sources 'project,local'` は単一引用符で囲みます。偽の `claude` は PowerShell の関数なので、囲まないとコンマが配列として扱われ、`project` と `local` の 2 つの引数に分かれます（`selftest.mjs`）。本物の `claude.exe` のような実行ファイルには、Windows PowerShell 5.1 でも囲まずに 1 つの引数（`project,local`）で届きます（node.exe に引数を表示させて確認）。囲んでも同じ値で届くので、偽物と本物で同じ文字列を使うために囲んでいます。Git Bash では囲んでも囲まなくても同じです。");
  out.push("- 実行器は PowerShell のスクリプトの最後に `exit $LASTEXITCODE` を足します。", "");
  out.push("## 依頼文（ASCII、標準入力）", "", "```text");
  out.push(`C0（3 秒）: ${CASES.C0.prompt()}`);
  out.push(`C1・C1'・C2（10 秒）: ${CASES.C1.prompt()}`);
  out.push(`C3（待たせる文を足す）: ${CASES.C3.prompt()}`);
  out.push(`C5（サブエージェントなし）: ${CASES.C5.prompt()}`);
  out.push(`ALT130（予備 L8、130 秒）: ${CASES.ALT130.prompt()}`);
  out.push("```", "");
  out.push("## 長いコマンド（`fixtures/k1-wait.mjs`）", "", "```bash", "node k1-wait.mjs 10    # k1-start.txt に開始時刻、10 秒待って k1-done.txt に完了時刻（ミリ秒）", "```", "");
  for (const id of [...CASE_ORDER, "ALT130"]) {
    const def = CASES[id];
    out.push(`## ${def.launch}: ${def.label}（${def.what}）`, "");
    out.push(`許可: \`${def.allowedTools.join("` `")}\`、予算 ${def.budget} USD、--max-turns ${def.maxTurns}、${def.subagent ? "`--agents agents.json` あり" : "サブエージェントなし（`--agents` なし）"}。`, "");
    for (const shell of ["bash", "powershell"]) {
      const isDefault = shell === def.shell;
      out.push(`${shell === "bash" ? "Git Bash" : "PowerShell 5.1"}${isDefault ? "（このケースの既定の経由）" : "（参考。この経由では実行しない）"}${mark(id, shell)}:`, "");
      out.push("```" + (shell === "bash" ? "bash" : "powershell"), buildCommand(def, { shell }), "```", "");
    }
  }
  out.push("## 起動を伴わないもの（回数に数えない）", "", "```", "bash --version", "powershell -NoProfile -Command $PSVersionTable.PSVersion.ToString()", "```", "");
  return out.join("\n");
}
