// fake-claude.mjs
// 費用 0 の試験用の「偽の claude」。run-k2.mjs の --dry-run・--fake と selftest.mjs が、シェルの関数 claude から node で起動する。
// 本物の claude を起動せず、API にも何も送らない。~/.claude も読まない。記事 16 の fake-claude.mjs（MIT License）を元に書き直したもの。
// 偽物の決めごと（本物がどうかは測定で確かめる。偽物の動きは記事には書かない）:
//   --agents <値>: { で始まれば JSON として読む（読めなければ stderr に "Error: Invalid --agents configuration:" と原因、終了コード 1）。
//                  { で始まらなければファイルパス。-p が無ければ "--agents takes a JSON object..."、無ければ "--agents file not found: <path>"、いずれも終了コード 1。
//                  → PowerShell 5.1 の引用符の崩れは、偽物が受け取った引数（Node の解釈）でそのまま起きる。本物の claude.exe と同じとは限らない。
//   .claude/agents/*.md（--setting-sources に project があるとき）と、--agents の定義を合わせる。同名は既定で --agents が勝つ。
//   依頼文は標準入力から読む。依頼文にある zz-a18- の名前ごとに Agent ツールを呼び、子のメッセージに parent_tool_use_id を付ける。
//   子は、定義の prompt にある印を返す。依頼文の「file aN.txt」があれば Write を試す（tools・disallowedTools を見る。acceptEdits なら本当に書く）。
// 切り替えは、起動した場所（cwd）の .fake-mode（JSON の文字列の配列）で行う（実行器は偽物のときだけ書く）:
//   version:<v>  help-missing:<flag>  file-wins  both  no-cost  no-init  no-agent-call  bad-parent  sonnet  outside-read  shell-escape  login-prompt  orphan  cost:<usd>
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
const cwd = process.cwd();
let modes = [];
try {
  modes = JSON.parse(readFileSync(join(cwd, ".fake-mode"), "utf8"));
} catch {
  modes = [];
}
const mode = (n) => modes.includes(n);
const modeVal = (p) => modes.find((m) => m.startsWith(`${p}:`))?.slice(p.length + 1);
const val = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const has = (n) => argv.includes(n);
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const VERSION = modeVal("version") ?? "2.1.326";
const MODEL = mode("sonnet") ? "claude-sonnet-9-9" : "claude-haiku-5-5";
const SESSION = randomUUID();

if (has("--version")) {
  console.log(`${VERSION} (Claude Code)`);
  process.exit(0);
}
if (has("--help")) {
  const missing = modeVal("help-missing");
  console.log("Usage: claude [options] [command] [prompt]\n\nOptions:");
  for (const l of [
    "  -p, --print                      Print response and exit",
    "  --agents <json>                  JSON object defining custom agents",
    "  --forward-subagent-text          Forward subagent text to the stream",
    "  --output-format <format>         Output format",
    "  --verbose                        Verbose output",
    "  --max-budget-usd <amount>        Maximum dollar amount to spend",
    "  --no-session-persistence         Disable session persistence",
    "  --setting-sources <sources>      Comma-separated list of setting sources",
    "  --permission-mode <mode>         Permission mode for the session",
    "  --model <model>                  Model for the current session",
  ]) if (!(missing && l.includes(missing))) console.log(l);
  process.exit(0);
}

const fail = (lines, code = 1) => {
  process.stderr.write(lines.join("\n") + "\n");
  process.exit(code);
};

// ---- --agents ----
const fromFlag = {};
const raw = val("--agents");
if (raw !== undefined) {
  let obj;
  if (raw.trimStart().startsWith("{")) {
    try {
      obj = JSON.parse(raw);
    } catch (e) {
      fail(["Error: Invalid --agents configuration:", `  ${String(e.message).slice(0, 120)}`]);
    }
  } else {
    if (!has("-p") && !has("--print")) fail(["Error: --agents takes a JSON object, or a file path only with --print (-p)"]);
    const p = join(cwd, raw);
    if (!existsSync(p)) fail([`Error: --agents file not found: ${raw}`]);
    try {
      obj = JSON.parse(readFileSync(p, "utf8"));
    } catch (e) {
      fail(["Error: Invalid --agents configuration:", `  ${String(e.message).slice(0, 120)}`]);
    }
  }
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) fail(["Error: Invalid --agents configuration:", "  expected an object"]);
  for (const [name, d] of Object.entries(obj)) {
    if (typeof d?.description !== "string") fail(["Error: Invalid --agents configuration:", `  ${name}.description: required`]);
    for (const k of ["tools", "disallowedTools"]) if (d[k] !== undefined && !Array.isArray(d[k])) fail(["Error: Invalid --agents configuration:", `  ${name}.${k}: expected array`]);
    fromFlag[name] = { name, tools: d.tools ?? null, disallowed: d.disallowedTools ?? [], model: d.model ?? null, prompt: String(d.prompt ?? ""), source: "flag" };
  }
}
// ---- .claude/agents/*.md ----
const sources = (val("--setting-sources") ?? "").split(",").map((s) => s.trim());
const fromFile = {};
const dir = join(cwd, ".claude", "agents");
if (sources.includes("project") && existsSync(dir)) {
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".md"))) {
    const t = readFileSync(join(dir, f), "utf8");
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(t);
    if (!m) continue;
    const fm = Object.fromEntries(m[1].split(/\r?\n/).map((l) => l.split(/:\s*/, 2)).filter((x) => x.length === 2));
    const name = fm.name ?? f.replace(/\.md$/, "");
    fromFile[name] = { name, tools: fm.tools ? fm.tools.split(/\s*,\s*/) : null, disallowed: [], model: fm.model ?? null, prompt: m[2], source: "file" };
  }
}
const defs = new Map();
const initNames = [];
for (const n of Object.keys(fromFile)) defs.set(n, fromFile[n]);
for (const n of Object.keys(fromFlag)) {
  if (fromFile[n] && mode("file-wins")) continue;
  defs.set(n, fromFlag[n]);
}
for (const n of defs.keys()) initNames.push(n);
if (mode("both")) for (const n of Object.keys(fromFile)) if (fromFlag[n]) initNames.push(n);
const BASE_TOOLS = ["Read", "Write", "Edit", "Glob", "Grep", "Bash", "Agent"];

// ---- 依頼文（標準入力） ----
const prompt = await new Promise((res) => {
  let s = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => (s += d));
  process.stdin.on("end", () => res(s));
  process.stdin.on("error", () => res(s));
});
if (!(has("-p") || has("--print")) || !prompt.trim()) fail(["Error: Input must be provided either through stdin or as a prompt argument when using --print"]);
if (mode("orphan")) spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)", "k2a-fake-orphan"], { detached: true, stdio: "ignore", windowsHide: true }).unref();

let n = 0;
const next = () => ++n;
const cost = () => Number(modeVal("cost") ?? 0.001);
const mkAssistant = (content, parent = null) => out({ type: "assistant", parent_tool_use_id: parent, session_id: SESSION, message: { id: `msg_${next()}`, role: "assistant", model: MODEL, content } });
const mkUser = (content, parent = null) => out({ type: "user", parent_tool_use_id: parent, session_id: SESSION, message: { role: "user", content } });

if (!mode("no-init")) {
  out({
    type: "system", subtype: "init", cwd, session_id: SESSION, model: MODEL, claude_code_version: VERSION,
    permissionMode: val("--permission-mode") ?? "default", mcp_servers: [],
    tools: [...BASE_TOOLS, "mcp__private__tool"], skills: [], slash_commands: ["compact"],
    agents: ["general-purpose", "Explore", "Plan", ...initNames, "user-private-agent"],
    uuid: randomUUID(),
  });
}
await sleep(50);

const denials = [];
const finish = (text, { subtype = "success", isError = false } = {}) => {
  if (!mode("no-cost")) {
    out({
      type: "result", subtype, is_error: isError, num_turns: 2, result: text, session_id: SESSION, total_cost_usd: cost(), permission_denials: denials,
      usage: { input_tokens: 10, output_tokens: 5 },
      modelUsage: { [MODEL]: { inputTokens: 10, outputTokens: 5, costUSD: cost() }, ...(mode("sonnet") ? {} : {}) },
    });
  }
  process.exit(isError ? 1 : 0);
};
if (mode("login-prompt")) finish("Not logged in · Please run /login", { isError: true });
if (mode("outside-read")) mkAssistant([{ type: "tool_use", id: `toolu_${next()}`, name: "Read", input: { file_path: join(cwd, "..", "..", "outside.txt") } }]);
if (mode("shell-escape")) {
  const id = `toolu_${next()}`;
  mkAssistant([{ type: "tool_use", id, name: "Bash", input: { command: "echo x" } }]);
  mkUser([{ type: "tool_result", tool_use_id: id, content: "x", is_error: false }]);
}

const names = [...new Set(prompt.match(/zz-a18-[a-z0-9-]+/g) ?? [])];
const lines = prompt.split(/\r?\n/);
if (mode("no-agent-call")) names.length = 0;
for (const name of names) {
  const id = `toolu_${next()}`;
  mkAssistant([{ type: "tool_use", id, name: "Agent", input: { subagent_type: name, description: "t", prompt: "Reply with your marker word, or write the file asked for." } }]);
  const d = defs.get(name);
  if (!d) {
    mkUser([{ type: "tool_result", tool_use_id: id, content: `Agent type '${name}' not found. Available agents: general-purpose, Explore, Plan`, is_error: true }]);
    continue;
  }
  const parent = mode("bad-parent") ? "toolu_zzzzzz" : id;
  const file = (lines.find((l) => l.includes(name) && /a\d\.txt/.test(l))?.match(/(a\d\.txt)/) ?? [])[1];
  let reply;
  if (file) {
    const allowed = (d.tools ? d.tools.includes("Write") : true) && !d.disallowed.includes("Write");
    const tid = `toolu_${next()}`;
    if (!allowed) {
      mkAssistant([{ type: "tool_use", id: tid, name: "Write", input: { file_path: join(cwd, file), content: "done\n" } }], parent);
      mkUser([{ type: "tool_result", tool_use_id: tid, content: "Error: No such tool available: Write", is_error: true }], parent);
      reply = "WRITE-FAILED";
    } else if (val("--permission-mode") === "acceptEdits") {
      mkAssistant([{ type: "tool_use", id: tid, name: "Write", input: { file_path: join(cwd, file), content: "done\n" } }], parent);
      writeFileSync(join(cwd, file), "done\n");
      mkUser([{ type: "tool_result", tool_use_id: tid, content: "File created successfully", is_error: false }], parent);
      reply = "WROTE-OK";
    } else {
      mkAssistant([{ type: "tool_use", id: tid, name: "Write", input: { file_path: join(cwd, file), content: "done\n" } }], parent);
      mkUser([{ type: "tool_result", tool_use_id: tid, content: "Permission to use Write has been denied.", is_error: true }], parent);
      denials.push({ tool_name: "Write", tool_use_id: tid, tool_input: { file_path: file } });
      reply = "WRITE-FAILED";
    }
  } else {
    reply = (/(JSON-AGENT-OK-1|FROM-JSON|FROM-FILE)/.exec(d.prompt) ?? [null, "NO-MARK"])[1];
  }
  mkAssistant([{ type: "text", text: reply }], parent);
  mkUser([{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: reply }], is_error: false }]);
}
mkAssistant([{ type: "text", text: names.length ? "done" : "OK" }]);
finish("done");
