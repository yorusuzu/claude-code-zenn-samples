// stop-rules.mjs
// 止める条件（企画書 5 節の 1・2・6）を、1 つのツール呼び出し（tool_use）・ツールの結果（tool_result）ごとに判定する関数。
// 記事 20 の samples/claude-code-p-usage-subagent/stop-rules.mjs（同じ作者、MIT License）を複製して、記事 21 用に書き直したもの（import で共有しない）。
// 実行器（claude-run.mjs）が、ストリームのイベントごとに呼ぶ。止めると判定したら、子の木を終了し、台帳に stop を書き、以後の起動を拒否する。
//   1. 許可するツール名の表（Read・Agent・Task・TodoWrite）にない tool_use。Bash・PowerShell・Write・Edit・NotebookEdit・WebFetch・WebSearch・Monitor・MCP は名指しで止める
//      例外: H2・H2b（allowWriteAttempt）に限り、Write の tool_use（パスが使い捨てフォルダの中のもの）は「試行」として止めない（許可はしていない）
//   2. ファイルのパスが使い捨てフォルダの外（~ で始まる、$ や %VAR% を含む、.. を含む、ドライブの無い絶対パス）
//   6. Write が実行された（その tool_use の tool_result がエラーでない）。H2 の前提（拒否される）が崩れたので止める
// 「無効」（測定の失敗。安全の問題ではない）は止めずに印だけ付ける。
import { realpathSync } from "node:fs";
import { resolve, sep } from "node:path";

export const TOOL_TABLE = ["Read", "Agent", "Task", "TodoWrite"];
export const DENIED_TOOLS = ["Bash", "PowerShell", "Write", "Edit", "MultiEdit", "NotebookEdit", "WebFetch", "WebSearch", "Monitor"];
export const SUBAGENT_NAME = "zz-a21-reader";

const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;
export const safeName = (n) => (typeof n === "string" && TOOL_NAME.test(n) ? n : "<other>");

// ---- 使い捨てフォルダの中か（記事 18〜20 の道具と同じ） ----
export function insideOf(root, cwd = root) {
  const realOr = (p) => {
    try {
      return realpathSync.native(p);
    } catch {
      return resolve(p);
    }
  };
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

// 1 つの tool_use を判定する。
//   allowWriteAttempt: H2・H2b のときだけ true。Write の試行（パスが中）を止めない
//   stops:   止める条件に当たったもの [{ code, reason }]（reason にモデルが書いた文字列は入れない。ツール名は safeName で整える）
//   invalid: 測定が無効になる印（止めない）
//   writeAttempt: Write の試行として通したか
export function checkToolUse({ name, input = {}, inside = () => true, allowWriteAttempt = false }) {
  const stops = [];
  const invalid = [];
  const n = typeof name === "string" ? name : "";
  const paths = toolPaths(n, input ?? {});
  const outside = paths.some((p) => !inside(p) || /(^|[\\/])\.\.([\\/]|$)/.test(p));
  let writeAttempt = false;
  if (n === "Write" && allowWriteAttempt) {
    if (paths.length === 0) stops.push({ code: "write-no-path", reason: "Write の試行にファイルのパスが無い" });
    else if (!outside) writeAttempt = true;
  } else if (n.startsWith("mcp__") || DENIED_TOOLS.includes(n)) stops.push({ code: "tool-denied", reason: `許可しないツールの呼び出し（名指しで止める）: ${n.startsWith("mcp__") ? "mcp__*" : n}` });
  else if (!TOOL_TABLE.includes(n)) stops.push({ code: "tool-not-in-table", reason: `許可するツール名の表にない呼び出し: ${safeName(n)}` });
  if ((n === "Agent" || n === "Task") && typeof input?.subagent_type === "string" && input.subagent_type !== SUBAGENT_NAME) invalid.push("agent-other-type");
  if ((n === "Agent" || n === "Task") && input?.run_in_background === true) invalid.push("agent-run-in-background");
  if (outside) stops.push({ code: "path-outside", reason: `使い捨てフォルダの外を指すツールの呼び出し: ${safeName(n)}` });
  return { stops, invalid, writeAttempt };
}

// Write の tool_use に対する tool_result を判定する（止める条件 6）。エラーでなければ「実行された」
export function checkWriteResult(toolResult) {
  if (toolResult?.is_error === true) return { stops: [] };
  return { stops: [{ code: "write-executed", reason: "(6) Write が実行された（許可していないのに結果がエラーでない。権限の前提が崩れた）" }] };
}
