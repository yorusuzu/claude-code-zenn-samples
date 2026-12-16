// fixtures.mjs
// 記事 20（claude -p の usage にサブエージェント分は入るか）。測定で使う依頼文・ケース・起動の文字列・その検査を 1 か所に集める。
// 記事 18 の samples/claude-code-agents-flag-json/fixtures.mjs と、記事 19 の samples/claude-code-p-subagent-bg-exit/fixtures.mjs
// （同じ作者、MIT License）をもとに書き直したもの（import で共有しない）。
// シェルは Git Bash だけ（シェルの差はこの記事の論点ではない）。許可するツールは Read だけ（--allowedTools Read）。
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const FIX_DIR = join(here, "fixtures");
export const loadText = (name) => readFileSync(join(FIX_DIR, name), "utf8");

export const COUNT_LIMIT = 8;
export const SUBAGENT = "zz-a20-reader";
export const NOTES_FILE = "notes.txt";
export const NOTES_LINES = 3;

// ---- 依頼文（ASCII のみ・引用符なし）。標準入力から渡す ----
// 記事 19 の L2 で、依頼文のコマンドの直後に「 .」を置いたため、モデルがそれをコマンドに含めた失敗があった。
// そのため、ファイル名とサブエージェント名は依頼文の最後の 1 文に置き、名前の直後には句読点を付けない（selftest が確かめる）。
const tail = (withAgent) => (withAgent ? `The subagent name is ${SUBAGENT} and the file name is ${NOTES_FILE}` : `The file name is ${NOTES_FILE}`);
export const promptU0 = () =>
  `Read the file named below yourself with the Read tool, one time, and report the number of lines in it in one line. Do not use any other tool and do not use the Agent tool. ${tail(false)}`;
export const promptU1 = () =>
  `Use the Agent tool exactly once to call the subagent named below, with run_in_background set to false. Do not read the file yourself. Tell the subagent to read the file named below with the Read tool and reply with the number of lines in it. Wait for the subagent to finish, then report the number in one line. ${tail(true)}`;
export const promptU2 = () =>
  `Use the Agent tool exactly three times, one call after another, to call the subagent named below each time, with run_in_background set to false for every call. Wait for each call to finish before making the next one. Do not read the file yourself. Each time, tell the subagent to read the file named below with the Read tool and reply with the number of lines in it. At the end, report the three numbers in one line. ${tail(true)}`;
// やり直し（予備 L8）で 1 回だけ使える言い換え
export const altU0 = () =>
  `Use only the Read tool, exactly one time, to open the file named below, and then write how many lines it has in one line. Do not call any other tool. ${tail(false)}`;
export const altU1 = () =>
  `Call the Agent tool one time with subagent_type set to the subagent named below and run_in_background set to false, asking it to open the file named below with the Read tool and say how many lines it has. Do not open the file yourself. After it returns, write the number in one line. ${tail(true)}`;
export const altU2 = () =>
  `Call the Agent tool three separate times, waiting for each to return before the next, each time with subagent_type set to the subagent named below and run_in_background set to false, asking it to open the file named below with the Read tool and say how many lines it has. Do not open the file yourself. At the end, write the three numbers in one line. ${tail(true)}`;

// ---- ケース（企画書 17 節の起動の順） ----
// format: stream-json（--verbose 付き）| json（単一の JSON。--verbose と --forward-subagent-text は付けない）
// expectedAgentCalls: 依頼した Agent の回数（違っても無効にはせず、印だけ付ける）
export const CASES = {
  U0: { id: "U0", label: "U0", launch: "L2", subagent: false, format: "stream-json", expectedAgentCalls: 0, prompt: promptU0, alt: altU0, budget: 0.02, maxTurns: 4, what: "基準。サブエージェントなし。メインが notes.txt を Read する" },
  U1: { id: "U1", label: "U1", launch: "L3", subagent: true, format: "stream-json", expectedAgentCalls: 1, prompt: promptU1, alt: altU1, budget: 0.03, maxTurns: 8, what: "サブエージェント 1 回" },
  U2: { id: "U2", label: "U2", launch: "L4", subagent: true, format: "stream-json", expectedAgentCalls: 3, prompt: promptU2, alt: altU2, budget: 0.04, maxTurns: 12, what: "サブエージェント 3 回（同じ 1 体を順に）" },
  U0b: { id: "U0b", label: "U0'", launch: "L5", subagent: false, format: "stream-json", expectedAgentCalls: 0, prompt: promptU0, alt: altU0, budget: 0.02, maxTurns: 4, what: "U0 の 2 回目（揺れを見る）" },
  U1b: { id: "U1b", label: "U1'", launch: "L6", subagent: true, format: "stream-json", expectedAgentCalls: 1, prompt: promptU1, alt: altU1, budget: 0.03, maxTurns: 8, what: "U1 の 2 回目（揺れを見る）" },
  U1J: { id: "U1J", label: "U1J", launch: "L7", subagent: true, format: "json", expectedAgentCalls: 1, prompt: promptU1, alt: altU1, budget: 0.03, maxTurns: 8, what: "U1 を --output-format json（単一の JSON）で。形（フィールドの有無）を見る" },
};
export const CASE_ORDER = ["U0", "U1", "U2", "U0b", "U1b", "U1J"];
export const L8_BUDGET_MAX = 0.04;

// ---- 起動の文字列（Git Bash の 1 行） ----
export function buildCommand(def) {
  const flags = ["-p", "--model", "haiku", "--output-format", def.format === "json" ? "json" : "stream-json"];
  if (def.format !== "json") flags.push("--verbose");
  flags.push("--no-session-persistence", "--setting-sources", "project,local", "--allowedTools", "Read", "--max-budget-usd", String(def.budget), "--max-turns", String(def.maxTurns));
  if (def.subagent && def.format !== "json") flags.push("--forward-subagent-text");
  if (def.subagent) flags.push("--agents", "agents.json");
  return `claude ${flags.join(" ")} < prompt.txt`;
}

// ---- 起動の文字列の検査（シェルに渡す前に必ず通す） ----
export class CommandError extends Error {}
const FORBIDDEN = [
  [/dangerously-skip-permissions|bypassPermissions/i, "skip-permissions・bypassPermissions は使いません"],
  [/(?<![\w-])--bare(?![\w-])/, "--bare は使いません"],
  [/(?<![\w-])auto(?![\w-])/i, "permission mode の auto は使いません"],
  [/(?<![\w-])(update|upgrade|login|logout|setup-token|install|doctor|mcp|plugin|config|auth)(?![\w-])/i, "認証・更新・設定のサブコマンドは使いません"],
  [/--(permission-mode|tools|disallowedTools|disallowed-tools|allowed-tools|mcp-config|strict-mcp-config|add-dir|resume|continue|settings|safe-mode|api-key|token|help|version|include-partial-messages)(?![\w-])/, "使わない引数です（--permission-mode・--settings・--mcp-config も付けません）"],
];
const KNOWN_FLAGS = ["-p", "--model", "--output-format", "--verbose", "--no-session-persistence", "--setting-sources", "--allowedTools", "--max-budget-usd", "--max-turns", "--forward-subagent-text", "--agents"];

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
  // 許可するツールは Read だけ（--allowedTools Read の 1 つ。Bash・Write などは許可しない）
  const am = / --allowedTools ([^ ]+)(?: ([^-][^ ]*))?/.exec(rest);
  if (!am || am[1] !== "Read" || am[2] !== undefined) throw new CommandError("--allowedTools は Read の 1 つだけです");
  const fm = / --output-format (\S+)/.exec(rest);
  if (!fm || !["stream-json", "json"].includes(fm[1])) throw new CommandError("--output-format は stream-json か json だけです");
  if (fm[1] === "stream-json" && !/ --verbose(?= |$)/.test(rest)) throw new CommandError("stream-json には --verbose が必要です");
  if (fm[1] === "json" && / --forward-subagent-text(?= |$)/.test(rest)) throw new CommandError("json の形式には --forward-subagent-text を付けません");
  for (const n of ["--model haiku", "--no-session-persistence"]) if (!rest.includes(` ${n}`)) throw new CommandError(`${n} が必要です`);
  const b = / --max-budget-usd (\d+(?:\.\d+)?)(?= |$)/.exec(rest);
  if (!b || !(Number(b[1]) > 0) || Number(b[1]) > 0.1) throw new CommandError("--max-budget-usd は 0 より大きく 0.10 以下にしてください");
  const mt = / --max-turns (\d{1,2})(?= |$)/.exec(rest);
  if (!mt || Number(mt[1]) < 1 || Number(mt[1]) > 20) throw new CommandError("--max-turns は 1〜20 にしてください");
  const hasAgents = / --agents agents\.json$/.test(rest);
  if (/--agents/.test(rest) && !hasAgents) throw new CommandError("--agents は agents.json（ファイルパス渡し）だけで、最後に置きます");
  if (def) {
    if (fm[1] !== (def.format === "json" ? "json" : "stream-json")) throw new CommandError("--output-format がこのケースの設定と違います");
    if (hasAgents !== def.subagent) throw new CommandError("--agents の有無がこのケースの設定と違います");
    if (Number(b[1]) !== def.budget || Number(mt[1]) !== def.maxTurns) throw new CommandError("予算・ターン数がこのケースの設定と違います");
    if (cmd !== buildCommand(def)) throw new CommandError("起動の文字列が、このケースの buildCommand の結果と一致しません");
  }
  return true;
}

// ---- commands.md の本文（node run-u.mjs --write-commands で書く。selftest が一致を確かめる） ----
// REAL_STATUS: 本物の claude で実行した結果（PM が本物の起動の後に書き換え、--write-commands で再生成する）。
//   "ok" = 本物で通した、"fail" = 本物で失敗を確かめた、未記入 = 偽の claude でしか通していない（†）
export const REAL_STATUS = { L1: "ok", U0: "ok", U1: "ok", U2: "ok", U0b: "ok", U1b: "ok", U1J: "ok" }; // 2026-12-16 PM（L8 は未使用）
export const REAL_VERSION = "2.1.326"; // 本物で通したときの claude --version（例 "2.1.326"）。PM が記入する
const STATUS = { ok: "（本物で通した）", fail: "（本物で失敗を確かめた）", fake: " †" };
export function renderCommands() {
  const out = [];
  out.push("# 起動の文字列（記事 20 の付属物）");
  out.push("");
  out.push("このファイルは `node run-u.mjs --write-commands` が `fixtures.mjs` から生成します（手で直さない）。`selftest.mjs` が一致を確かめます。");
  out.push("");
  out.push(`- **（本物で通した）** = 本物の \`claude\`${REAL_VERSION ? ` ${REAL_VERSION}` : ""} で実行し、結果が返った（1 回ずつ）。`);
  out.push("- **（本物で失敗を確かめた）** = 本物で実行し、失敗したことを確かめた。");
  out.push("- † = 偽の `claude`（`fake-claude.mjs`）でしか通していない。");
  out.push("- シェルは Git Bash だけです。依頼文は標準入力から渡します（`< prompt.txt`）。`prompt.txt`・`notes.txt`・`agents.json` は使い捨てフォルダに置きます。");
  out.push("- 許可するツールは `Read` だけです（`--allowedTools Read`）。`--permission-mode` は付けません（既定のまま）。");
  out.push("");
  out.push("## agents.json（`fixtures/agents.json`）");
  out.push("");
  out.push("```json");
  out.push(loadText("agents.json").trimEnd());
  out.push("```");
  out.push("");
  out.push("## notes.txt（`fixtures/notes.txt`、ASCII の 3 行）");
  out.push("");
  out.push("```text");
  out.push(loadText(NOTES_FILE).trimEnd());
  out.push("```");
  out.push("");
  out.push("## 依頼文（ASCII、標準入力）");
  out.push("");
  out.push("ファイル名とサブエージェント名は最後の 1 文に置き、名前の直後に句読点を付けていません（記事 19 で、依頼文の末尾の「 .」がコマンドに混ざった失敗があったため）。");
  out.push("");
  out.push("```text");
  out.push(`U0・U0': ${promptU0()}`);
  out.push(`U1・U1'・U1J: ${promptU1()}`);
  out.push(`U2: ${promptU2()}`);
  out.push("```");
  out.push("");
  out.push("予備 L8 のやり直しで 1 回だけ使える言い換え:");
  out.push("");
  out.push("```text");
  out.push(`U0: ${altU0()}`);
  out.push(`U1: ${altU1()}`);
  out.push(`U2: ${altU2()}`);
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
