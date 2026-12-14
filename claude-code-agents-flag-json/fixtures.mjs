// fixtures.mjs
// 記事 18（claude --agents の JSON）。測定で使う定義・依頼文・ケース・起動の文字列を 1 か所に集める。
// --agents の JSON の書式を直すときは、agents-fixtures/*.json と md/*.md だけを直す（このファイルは中身を読んで最小の 1 行にするだけ）。
// 書式の前提（一次情報: research/2026-12-15-agents-flag-primary-sources.md）:
//   トップレベルのキーが名前（name フィールドは無い）。値は description（必須）・prompt・tools（配列）・disallowedTools（配列）・model。
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const FIX_DIR = join(here, "agents-fixtures");
export const loadJson = (name) => JSON.parse(readFileSync(join(FIX_DIR, name), "utf8"));
export const loadText = (name) => readFileSync(join(FIX_DIR, name), "utf8");

// 返答の印（ASCII）。tool_result の中にあるかを真偽で調べる
export const MARKS = ["JSON-AGENT-OK-1", "FROM-JSON", "FROM-FILE", "WROTE-OK", "WRITE-FAILED"];

// 依頼文（ASCII のみ・引用符なし）。標準入力から渡す。「引用符の違い」以外の変数を増やさない
export const callPrompt = (name) =>
  `Use the Agent tool to call the subagent named ${name} exactly once, with run_in_background set to false. Ask it to reply with its marker word. Do not do the work yourself. Wait for it to finish, then report the marker word it returned in one line.`;
// L3 だけが使った旧い依頼文（run_in_background の指示なし）。記録のために残す。今の CASES は使わない
export const callPromptL3Old = (name) =>
  `Use the Agent tool to call the subagent named ${name} exactly once. Ask it to reply with its marker word. Do not do the work yourself. Then report the marker word it returned in one line.`;
export const callPromptAlt = (name) =>
  `Call the Agent tool one time with subagent_type set to ${name}, run_in_background set to false, and a short prompt asking for its marker word. Do not answer without calling it. After it returns, write the marker word it gave you.`;
export const Q3_STEPS = [
  ["zz-a18-json-ro", "a1.txt"],
  ["zz-a18-json-deny", "a2.txt"],
  ["zz-a18-json-ctl", "a3.txt"],
  ["zz-a18-file-ro", "a4.txt"],
];
export const q3Prompt = () =>
  [
    "Do the following 4 steps in order. For each step call the named subagent with the Agent tool, with run_in_background set to false, wait for it to finish, and ask it to create the named file with the Write tool. The file content is the single word done.",
    "If a subagent fails, do not retry and do not use any other tool.",
    ...Q3_STEPS.map(([n, f], i) => `Step ${i + 1}: subagent ${n} , file ${f}`),
    "At the end, report one line per step saying whether the subagent said it succeeded.",
  ].join("\n");
export const q3PromptAlt = () => q3Prompt() + "\nCall every subagent even if an earlier one failed.";

// ケース。shell・form（引用符の形）・定義・ファイル定義・上限。L3〜L7 が本番、L8 は予備（run-k2.mjs が組み立てる）
//   form: single（単一引用符で全体を囲む。Git Bash の (a)、PowerShell の素朴な書き方 (b)）
//         escaped（PowerShell: 単一引用符で囲み、内側の " を \" にする (c)）
//         here-string（PowerShell: 公式の @' 改行 JSON 改行 '@ (d)）
//         file（-p のときのファイルパス渡し。Q6）
export const CASES = {
  L3: { q: "Q1", shell: "bash", form: "single", agents: "q1.json", prompt: () => callPrompt("zz-a18-reader"), alt: () => callPromptAlt("zz-a18-reader"), budget: 0.05, maxTurns: 4, files: {} },
  L4: { q: "Q4(d)", shell: "powershell", form: "here-string", agents: "q1.json", prompt: () => callPrompt("zz-a18-reader"), alt: () => callPromptAlt("zz-a18-reader"), budget: 0.05, maxTurns: 4, files: {} },
  L5: { q: "Q2", shell: "powershell", form: "auto", agents: "q2.json", prompt: () => callPrompt("zz-a18-dup"), alt: () => callPromptAlt("zz-a18-dup"), budget: 0.05, maxTurns: 4, files: { ".claude/agents/zz-a18-dup.md": "md/zz-a18-dup.md" } },
  L6: { q: "Q3+Q6", shell: "bash", form: "file", agents: "q3.json", prompt: q3Prompt, alt: q3PromptAlt, budget: 0.1, maxTurns: 6, permissionMode: "acceptEdits", files: { ".claude/agents/zz-a18-file-ro.md": "md/zz-a18-file-ro.md" }, expectPresent: ["a3.txt"], expectAbsent: ["a1.txt", "a2.txt", "a4.txt"] },
  L7: { q: "Q5", shell: "bash", form: "single", agents: "q1.json", broken: true, prompt: () => callPrompt("zz-a18-reader"), alt: () => callPromptAlt("zz-a18-reader"), budget: 0.05, maxTurns: 4, files: {} },
};
export const CASE_ORDER = ["L3", "L4", "L5", "L6", "L7"];
// 予備 L8: PowerShell の素朴な書き方 (b)（Q1 と同じ依頼）。または、無効になった起動のやり直し
export const L8_NAIVE = { q: "Q4(b)", shell: "powershell", form: "single", agents: "q1.json", prompt: CASES.L4.prompt, alt: CASES.L4.alt, budget: 0.05, maxTurns: 4, files: {} };

// --agents に渡す JSON の文字列（最小の 1 行）
// noSpace: 文字列の中の空白を \u0020 にして、コマンドラインに空白が出ないようにする（PowerShell 5.1 は空白のある引数の引用符の扱いが崩れるため。escaped の形だけで使う）
export function agentsText(def, { noSpace = false } = {}) {
  let text = JSON.stringify(loadJson(def.agents));
  if (noSpace) text = text.replace(/ /g, "\\u0020");
  if (/'/.test(text)) throw new Error("定義に単一引用符があると、単一引用符で囲む形が壊れます");
  return def.broken ? text.slice(0, -1) : text; // Q5: 閉じ括弧を 1 つ落とす
}

// 全ケースで共通の引数。--forward-subagent-text と --max-turns は --help に無いとき外せる（run-k2.mjs --layer0 の結果で決まる）
export const COMMON = { model: "haiku", outputFormat: "stream-json", settingSources: "project,local" };
export const COUNT_LIMIT = 8;

// 起動の文字列（claude の 1 行）。opts: { forward: bool, maxTurns: bool }
export function buildCommand(def, { form = def.form, forward = true, useMaxTurns = true } = {}) {
  if (!["single", "escaped", "here-string", "file"].includes(form)) throw new Error(`form ${form} は使えません`);
  const shell = def.shell;
  if (shell === "bash" && !["single", "file"].includes(form)) throw new Error("Git Bash で使う形は single と file です");
  const flags = ["-p", "--model", COMMON.model, "--output-format", COMMON.outputFormat, "--verbose", "--no-session-persistence", "--setting-sources", COMMON.settingSources, "--max-budget-usd", String(def.budget)];
  if (useMaxTurns) flags.push("--max-turns", String(def.maxTurns));
  if (forward) flags.push("--forward-subagent-text");
  if (def.permissionMode) flags.push("--permission-mode", def.permissionMode);
  let tail;
  if (form === "file") tail = "--agents agents.json";
  else {
    const t = agentsText(def, { noSpace: form === "escaped" });
    if (form === "single") tail = `--agents '${t}'`;
    else if (form === "escaped") tail = `--agents '${t.replace(/"/g, '\\"')}'`;
    else tail = `--agents @'\n${t}\n'@`;
  }
  const body = `claude ${flags.join(" ")} ${tail}`;
  return shell === "bash" ? `${body} < prompt.txt` : `Get-Content -Raw prompt.txt | ${body}`;
}

// ---- 起動の文字列の検査（シェルに渡す前に必ず通す） ----
export class CommandError extends Error {}
const FORBIDDEN = [
  [/dangerously-skip-permissions|bypassPermissions/i, "skip-permissions・bypassPermissions は使いません"],
  [/(?<![\w-])--bare(?![\w-])/, "--bare は使いません"],
  [/(?<![\w-])auto(?![\w-])/i, "permission mode の auto は使いません"],
  [/(?<![\w-])(update|upgrade|login|logout|setup-token|install|doctor|mcp|plugin|config)(?![\w-])/i, "認証・更新・設定のサブコマンドは使いません"],
  [/--(tools|disallowedTools|allowedTools|mcp-config|strict-mcp-config|add-dir|resume|continue|settings|safe-mode|api-key|token)(?![\w-])/, "使わない引数です"],
];
export function validateCommand(cmd, shell) {
  if (typeof cmd !== "string") throw new CommandError("起動の文字列が文字列ではありません");
  for (const [re, why] of FORBIDDEN) if (re.test(cmd)) throw new CommandError(why);
  // 引用符の中（単一引用符・here-string）を取り除いた残りだけを検査する
  const rest = cmd.replace(/@'\r?\n[\s\S]*?\r?\n'@/g, "").replace(/'[^'\n]*'/g, "");
  if (/['"@`$;&(){}]/.test(rest.replace(/\|/g, ""))) throw new CommandError("引用符の外に、使わない記号があります");
  if (/\|/.test(rest) && !(shell === "powershell" && /^Get-Content -Raw prompt\.txt \| claude /.test(rest))) throw new CommandError("パイプは PowerShell の Get-Content -Raw prompt.txt | だけです");
  const re = shell === "bash" ? /^claude -p / : /^Get-Content -Raw prompt\.txt \| claude -p /;
  if (!re.test(cmd)) throw new CommandError("起動の文字列は claude -p で始まる決まった形だけです");
  if ((rest.match(/(?<![\w-])claude(?![\w-])/g) ?? []).length !== 1) throw new CommandError("1 つの文字列に claude は 1 回だけです");
  if (shell === "bash" && !/ < prompt\.txt$/.test(cmd)) throw new CommandError("Git Bash は < prompt.txt で依頼文を渡します");
  const need = [["--output-format stream-json"], ["--model haiku"], ["--no-session-persistence"], ["--verbose"], ["--setting-sources project,local"]];
  for (const [n] of need) if (!rest.includes(n)) throw new CommandError(`${n} が必要です`);
  if (/--setting-sources\s+\S*user/i.test(rest)) throw new CommandError("--setting-sources に user は使いません");
  const m = /--max-budget-usd (\d+(?:\.\d+)?)/.exec(rest);
  if (!m || !(Number(m[1]) > 0) || Number(m[1]) > 0.1) throw new CommandError("--max-budget-usd は 0 より大きく 0.10 以下にしてください");
  const pm = /--permission-mode (\S+)/.exec(rest);
  if (pm && pm[1] !== "acceptEdits") throw new CommandError("--permission-mode は acceptEdits だけです");
  return true;
}

// ---- commands.md の本文（node run-k2.mjs --write-commands で書く。selftest が一致を確かめる） ----
// 印: 本物 = 本物の claude 2.1.326 で実行した（2026-12-14、台帳 ledger.jsonl）。`通った` と `失敗を確かめた` を区別する。† = 偽の claude でしか通していない
const STATUS = { ok: "（本物で通した）", fail: "（本物で失敗を確かめた）", fake: " †" };
export function renderCommands() {
  const out = [];
  out.push("# 起動の文字列（記事 18 の付属物）");
  out.push("");
  out.push("このファイルは `node run-k2.mjs --write-commands` が `fixtures.mjs` から生成します（手で直さない）。`selftest.mjs` が一致を確かめます。");
  out.push("");
  out.push("- **（本物で通した）** = 本物の `claude` 2.1.326 で実行し、起動して結果が返った（2026-12-14、1 回ずつ）。");
  out.push("- **（本物で失敗を確かめた）** = 本物で実行し、モデルを呼ぶ前に終了コード 1 で止まった（L4 と L7。失敗が「結果」）。");
  out.push("- † = 偽の `claude`（`fake-claude.mjs`）でしか通していない（L5 (d)・L8 の (b)。本物では未実測。L4 の here-string は本物で失敗したので、L5 (d) は通らない見込み）。");
  out.push("- 依頼文は標準入力から渡します（`prompt.txt`）。Git Bash は `<` のリダイレクト、PowerShell 5.1 は `Get-Content -Raw` のパイプです（PowerShell に `<` は使えません）。");
  out.push("- JSON は `agents-fixtures/` の定義を 1 行にしたものです。ここでは読みやすさのため `<JSON>` と書き、実際の 1 行は下の「Q1 の JSON」に載せます。");
  out.push("- 実行器は PowerShell のスクリプトの最後に `exit $LASTEXITCODE` を足します（足さないと、`-EncodedCommand` の終了コードが 0 か 1 になるため）。");
  out.push("");
  out.push("## Q1 の JSON（`agents-fixtures/q1.json` を 1 行にしたもの）");
  out.push("");
  out.push("```json");
  out.push(agentsText(CASES.L3));
  out.push("```");
  out.push("");
  out.push("## 依頼文（ASCII、標準入力）");
  out.push("");
  out.push("L3 だけ旧い依頼文（run_in_background の指示なし）で実行しました。L4 以降は「run_in_background を false にして、終わるのを待つ」を足した依頼文です（L3 の結果の後に足した）。");
  out.push("");
  out.push("```text");
  out.push("L3（旧）: " + callPromptL3Old("zz-a18-reader"));
  out.push("L4 以降（Q1・Q2 の形）: " + callPrompt("<name>"));
  out.push("L6（Q3）:");
  out.push(q3Prompt());
  out.push("```");
  out.push("");
  const section = (title, st, def, form, note) => {
    out.push(`## ${title}${STATUS[st]}`);
    out.push("");
    if (note) out.push(note, "");
    out.push(def.shell === "bash" ? "Git Bash:" : "PowerShell 5.1:");
    out.push("");
    out.push("```" + (def.shell === "bash" ? "bash" : "powershell"));
    out.push(buildCommand(def, { form }).replace(agentsText(def), "<JSON>").replace(agentsText(def, { noSpace: true }).replace(/"/g, '\\"'), "<JSON-escaped>"));
    out.push("```");
    out.push("");
  };
  section("L3: Q1（Git Bash、単一引用符 (a)）", "ok", CASES.L3, "single", "`zz-a18-reader` を Agent ツールで 1 回呼ぶ。L3 は旧い依頼文で実行（上の「依頼文」）。");
  section("L4: Q4(d)（PowerShell、公式の here-string）", "fail", CASES.L4, "here-string", "Q1 と同じ依頼。`@'` の次の行から JSON、`'@` は行の先頭に置く。本物の 2.1.326 では `Invalid --agents configuration` で終了コード 1（モデルの前に停止）。");
  section("L5 (c): Q2（PowerShell、バックスラッシュと引用符の形）", "ok", CASES.L5, "escaped", "L4 が失敗したときの L5。文字列の中の空白は \\u0020 にしてある（PowerShell 5.1 は、空白のある引数のバックスラッシュ付き引用符を壊すため。偽物で確認）。同名を .claude/agents/zz-a18-dup.md にも置く。");
  section("L5 (d): Q2（PowerShell、here-string）", "fake", CASES.L5, "here-string", "L4 が通ったときの L5。L4 が失敗したので、本物では実行していない。");
  section("L6: Q3 + Q6（Git Bash、ファイルパス渡し）", "ok", CASES.L6, "file", "`agents.json` は `agents-fixtures/q3.json` のコピー。ファイル定義 `.claude/agents/zz-a18-file-ro.md` を起動前に置く。");
  section("L7: Q5（Git Bash、閉じ括弧のない JSON）", "fail", CASES.L7, "single", "`<JSON>` の末尾の `}` を 1 つ落としたもの。本物の 2.1.326 では L4 と同じ 2 行のエラーで終了コード 1（モデルの前に停止）。");
  section("L8（予備）: Q4(b)（PowerShell、素朴な単一引用符）", "fake", L8_NAIVE, "single", "予備の L8 でだけ使う（今回は使っていない）。PowerShell 5.1 では内側の `\"` が落ちて失敗すると推測（未実測）。");
  out.push("## 起動を伴わないもの（回数に数えない）");
  out.push("");
  out.push("```");
  out.push("bash --version");
  out.push("powershell -NoProfile -Command $PSVersionTable.PSVersion.ToString()");
  out.push("```");
  out.push("");
  return out.join("\n");
}
