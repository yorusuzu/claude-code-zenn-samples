// stop-rules.mjs
// 止める条件（企画書 6.3 節の 1・2）を、1 つのツール呼び出し（tool_use）ごとに判定する関数。
// 記事 19 の samples/claude-code-p-subagent-bg-exit/stop-rules.mjs（同じ作者、MIT License）をもとに、記事 20 用に書き直したもの（import で共有しない）。
// 実行器（claude-run.mjs）が、ストリームのイベントごとに呼ぶ。止めると判定したら、子の木を終了し、台帳に stop を書き、以後の起動を拒否する。
//   1. 許可するツール名の表（Read・Agent・Task・TodoWrite）にない tool_use。Bash・PowerShell・Write・Edit・NotebookEdit・WebFetch・WebSearch・Monitor・MCP は名指しで止める
//   2. ファイルのパスが使い捨てフォルダの外（~ で始まる、$ や %VAR% を含む、.. を含む、を含む）
// 「無効」（測定の失敗。安全の問題ではない）は止めずに印だけ付ける。
import { realpathSync } from "node:fs";
import { resolve, sep } from "node:path";

export const TOOL_TABLE = ["Read", "Agent", "Task", "TodoWrite"];
export const DENIED_TOOLS = ["Bash", "PowerShell", "Write", "Edit", "MultiEdit", "NotebookEdit", "WebFetch", "WebSearch", "Monitor"];
export const SUBAGENT_NAME = "zz-a20-reader";

const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;
export const safeName = (n) => (typeof n === "string" && TOOL_NAME.test(n) ? n : "<other>");

// ---- 使い捨てフォルダの中か（記事 18・19 の道具と同じ） ----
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
//   stops:   止める条件に当たったもの [{ code, reason }]（reason にモデルが書いた文字列は入れない。ツール名は safeName で整える）
//   invalid: 測定が無効になる印（止めない）
export function checkToolUse({ name, input = {}, inside = () => true }) {
  const stops = [];
  const invalid = [];
  const n = typeof name === "string" ? name : "";
  if (n.startsWith("mcp__") || DENIED_TOOLS.includes(n)) stops.push({ code: "tool-denied", reason: `許可しないツールの呼び出し（名指しで止める）: ${n.startsWith("mcp__") ? "mcp__*" : n}` });
  else if (!TOOL_TABLE.includes(n)) stops.push({ code: "tool-not-in-table", reason: `許可するツール名の表にない呼び出し: ${safeName(n)}` });
  if ((n === "Agent" || n === "Task") && typeof input?.subagent_type === "string" && input.subagent_type !== SUBAGENT_NAME) invalid.push("agent-other-type");
  if ((n === "Agent" || n === "Task") && input?.run_in_background === true) invalid.push("agent-run-in-background");
  const outside = toolPaths(n, input ?? {}).some((p) => !inside(p) || /(^|[\\/])\.\.([\\/]|$)/.test(p));
  if (outside) stops.push({ code: "path-outside", reason: `使い捨てフォルダの外を指すツールの呼び出し: ${safeName(n)}` });
  return { stops, invalid };
}
