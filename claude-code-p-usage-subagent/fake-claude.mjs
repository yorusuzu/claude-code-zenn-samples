// fake-claude.mjs
// 費用 0 の試験用の「偽の claude」。run-u.mjs の --dry-run・--fake と selftest.mjs が、シェルの関数 claude から node で起動する。
// 本物の claude を起動せず、API にも何も送らない。~/.claude も読まない。記事 18 の fake-claude.mjs（同じ作者、MIT License）を元に書き直したもの。
// 偽物の決めごと（本物がどうかは測定で確かめる。偽物の動きは記事には書かない）:
//   依頼文（標準入力）に zz-a20-reader があればサブエージェントを呼ぶ（three times なら 3 回）。無ければ親が notes.txt を Read する。
//   メッセージごとの usage は、応答の開始時の値という公式の記述に合わせ、output_tokens を仮の値（1 か 2）にする。result の output は本当の値の合計。
//   既定は S-1 型（result.usage は親だけ。modelUsage と total_cost_usd は親＋子）。
//   --output-format json のときは、最後に result の単一の JSON を 1 行で出す（--verbose があれば、すべてのイベントの配列）。
// 切り替えは、起動した場所（cwd）の .fake-mode（JSON の文字列の配列）で行う（実行器は偽物のときだけ書く）:
//   s2（usage に子も入れる）  no-usage（result とメッセージに usage が無い = S-3 型）  child-no-usage  child-silent（子のメッセージを出さない）
//   mu-parent-only（modelUsage に子を入れない）  cost-mismatch（total_cost_usd を modelUsage の合計からずらす）
//   dup-id（1 つのメッセージを 2 つのイベントに分け、同じ message.id で出す）  two-results（result を 2 個。累積）
//   budget-stop（subtype error_max_budget_usd）  async-agent（run_in_background true で背景に回る）  no-agent-call
//   bash  write  powershell  mcp  child-bash（許可外のツールを呼ぶ。呼んだ後 5 秒待つ = 実行器が子の木を終了する）
//   glob（表にない読み取りのツール）  outside-read  home-claude-read  sonnet  login-prompt  no-init  no-cost  orphan  version:<v>
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const VERSION = modeVal("version") ?? "2.1.326";
const MODEL = mode("sonnet") ? "claude-sonnet-9-9" : "claude-haiku-5-5";
const SESSION = randomUUID();

if (has("--version")) {
  console.log(`${VERSION} (Claude Code)`);
  process.exit(0);
}
const fail = (lines, code = 1) => {
  process.stderr.write(lines.join("\n") + "\n");
  process.exit(code);
};
const FORMAT = val("--output-format") ?? "text";
const VERBOSE = has("--verbose");
if (FORMAT === "stream-json" && !VERBOSE) fail(["Error: When using --print, --output-format=stream-json requires --verbose"]);

// ---- --agents（ファイルパス渡し） ----
const defs = new Map();
const raw = val("--agents");
if (raw !== undefined) {
  const p = join(cwd, raw);
  if (!existsSync(p)) fail([`Error: --agents file not found: ${raw}`]);
  let obj;
  try {
    obj = JSON.parse(readFileSync(p, "utf8"));
  } catch (e) {
    fail(["Error: Invalid --agents configuration:", `  ${String(e.message).slice(0, 120)}`]);
  }
  for (const [name, d] of Object.entries(obj)) defs.set(name, d);
}
// --allowedTools（可変長。次の -- まで）
const allowed = [];
{
  const i = argv.indexOf("--allowedTools");
  if (i >= 0) for (let j = i + 1; j < argv.length && !argv[j].startsWith("-"); j += 1) allowed.push(...argv[j].split(/[ ,]+/).filter(Boolean));
}

// ---- 依頼文（標準入力） ----
const prompt = await new Promise((res) => {
  let s = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => (s += d));
  process.stdin.on("end", () => res(s));
  process.stdin.on("error", () => res(s));
});
if (!(has("-p") || has("--print")) || !prompt.trim()) fail(["Error: Input must be provided either through stdin or as a prompt argument when using --print"]);
if (mode("orphan")) spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)", "k20-fake-orphan"], { detached: true, stdio: "ignore", windowsHide: true }).unref();

// ---- 出力 ----
const all = [];
const emit = (o) => {
  all.push(o);
  if (FORMAT === "stream-json") process.stdout.write(JSON.stringify(o) + "\n");
};
const flushJson = () => {
  if (FORMAT !== "json") return;
  if (VERBOSE) process.stdout.write(JSON.stringify(all) + "\n");
  else {
    const last = [...all].reverse().find((e) => e.type === "result");
    if (last) process.stdout.write(JSON.stringify(last) + "\n");
  }
};
let n = 0;
const next = () => ++n;
// 偽物の価格（USD / 100 万トークン）。本物の価格表ではない
const PRICE = { input: 1, cacheCreation: 1.25, cacheRead: 0.1, output: 5 };
const tally = { parent: { input: 0, cacheCreation: 0, cacheRead: 0, output: 0 }, child: { input: 0, cacheCreation: 0, cacheRead: 0, output: 0 } };
const costOf = (t) => (t.input * PRICE.input + t.cacheCreation * PRICE.cacheCreation + t.cacheRead * PRICE.cacheRead + t.output * PRICE.output) / 1e6;
let pk = 0;
let ck = 0;
// 1 つのメッセージ（複数の content を持てる）。dup-id のときは content ごとにイベントを分け、同じ id・同じ usage で出す
const message = (contents, parent = null) => {
  const side = parent ? "child" : "parent";
  const k = parent ? ++ck : ++pk;
  const u = parent
    ? { input: 4 + (k % 3), cacheCreation: k === 1 ? 300 : 40, cacheRead: 900 + 10 * k, output: 18 + k }
    : { input: 2 + k, cacheCreation: k === 1 ? 500 : 60, cacheRead: 1200 + 20 * k, output: 25 + k };
  for (const f of Object.keys(u)) tally[side][f] += u[f];
  const noUsage = mode("no-usage") || (parent && mode("child-no-usage"));
  const usage = noUsage ? undefined : { input_tokens: u.input, cache_creation_input_tokens: u.cacheCreation, cache_read_input_tokens: u.cacheRead, output_tokens: parent ? 2 : 1 };
  const id = `msg_fake_${next()}`;
  if (parent && mode("child-silent")) return;
  const parts = mode("dup-id") && contents.length === 1 ? [[{ type: "text", text: "..." }], contents] : mode("dup-id") ? contents.map((c) => [c]) : [contents];
  for (const p of parts) emit({ type: "assistant", parent_tool_use_id: parent, session_id: SESSION, message: { id, type: "message", role: "assistant", model: MODEL, content: p, ...(usage ? { usage } : {}) } });
};
const userMsg = (content, parent = null) => {
  if (parent && mode("child-silent")) return;
  emit({ type: "user", parent_tool_use_id: parent, session_id: SESSION, message: { role: "user", content } });
};

if (!mode("no-init")) {
  emit({
    type: "system", subtype: "init", cwd, session_id: SESSION, model: MODEL, claude_code_version: VERSION,
    permissionMode: "default", mcp_servers: [],
    tools: ["Read", "Write", "Edit", "Glob", "Grep", "Bash", "Agent", "TodoWrite", "mcp__private__tool"], skills: [], slash_commands: ["compact"],
    agents: ["general-purpose", "Explore", "Plan", ...defs.keys(), "user-private-agent"],
    uuid: randomUUID(),
  });
}
await sleep(30);

const denials = [];
const results = [];
const resultEvent = (subtype, isError, text) => {
  const p = tally.parent;
  const c = tally.child;
  const inc = mode("s2");
  const sumAll = Object.fromEntries(Object.keys(p).map((k) => [k, p[k] + c[k]]));
  const usageBase = inc ? sumAll : p;
  const muBase = mode("mu-parent-only") ? p : sumAll;
  const muCost = costOf(muBase);
  const total = Number((muCost + (mode("cost-mismatch") ? 0.001 : 0)).toFixed(10));
  const ev = {
    type: "result", subtype, is_error: isError, num_turns: pk, result: text, session_id: SESSION,
    total_cost_usd: total, permission_denials: [...denials], terminal_reason: subtype === "success" ? "completed" : "max_budget",
    modelUsage: { [MODEL]: { inputTokens: muBase.input, outputTokens: muBase.output, cacheReadInputTokens: muBase.cacheRead, cacheCreationInputTokens: muBase.cacheCreation, webSearchRequests: 0, costUSD: muCost, contextWindow: 200000 } },
  };
  if (!mode("no-usage")) ev.usage = { input_tokens: usageBase.input, cache_creation_input_tokens: usageBase.cacheCreation, cache_read_input_tokens: usageBase.cacheRead, output_tokens: usageBase.output, service_tier: "standard" };
  return ev;
};
const finish = (text, { subtype = "success", isError = false } = {}) => {
  if (!mode("no-cost")) {
    const ev = resultEvent(subtype, isError, text);
    results.push(ev);
    emit(ev);
  }
  flushJson();
  process.exit(isError ? 1 : 0);
};
if (mode("login-prompt")) finish("Not logged in · Please run /login", { isError: true });

// 許可外のツール（呼んだ後に待つ。実行器が子の木を終了する。終了されなければ、許可の拒否として続ける）
const forbiddenCall = async (name, input, parent = null) => {
  const id = `toolu_fake_${next()}`;
  message([{ type: "tool_use", id, name, input }], parent);
  await sleep(5000);
  userMsg([{ type: "tool_result", tool_use_id: id, content: `Claude requested permissions to use ${name}, but you haven't granted it yet.`, is_error: true }], parent);
  denials.push({ tool_name: name, tool_use_id: id, tool_input: {} });
};
if (mode("bash")) await forbiddenCall("Bash", { command: "echo x" });
if (mode("write")) await forbiddenCall("Write", { file_path: join(cwd, "x.txt"), content: "x" });
if (mode("powershell")) await forbiddenCall("PowerShell", { command: "echo x" });
if (mode("mcp")) await forbiddenCall("mcp__private__tool", {});
if (mode("glob")) await forbiddenCall("Glob", { pattern: "*.txt" });
if (mode("outside-read")) await forbiddenCall("Read", { file_path: join(cwd, "..", "..", "outside.txt") });
if (mode("home-claude-read")) await forbiddenCall("Read", { file_path: "~/.claude/settings.json" });

const notesLines = () => {
  try {
    return readFileSync(join(cwd, "notes.txt"), "utf8").split(/\r?\n/).filter((l) => l.length).length;
  } catch {
    return 0;
  }
};
const readCall = (parent = null) => {
  const id = `toolu_fake_${next()}`;
  message([{ type: "tool_use", id, name: "Read", input: { file_path: join(cwd, "notes.txt") } }], parent);
  // Read は読み取りのツールなので、--allowedTools に無くても使える（偽物の決めごと。allowed は表示しない）
  userMsg([{ type: "tool_result", tool_use_id: id, content: `(${allowed.includes("Read") ? "allowed" : "read-only"}) ${notesLines()} lines`, is_error: false }], parent);
};

const wantsAgent = /zz-a20-reader/.test(prompt) && !mode("no-agent-call");
const calls = wantsAgent ? (/three/i.test(prompt) ? 3 : 1) : 0;
if (calls === 0) {
  readCall(null);
} else {
  for (let i = 0; i < calls; i += 1) {
    const id = `toolu_fake_${next()}`;
    const bg = mode("async-agent");
    message([{ type: "tool_use", id, name: "Agent", input: { subagent_type: "zz-a20-reader", description: "count lines", prompt: "Read notes.txt with the Read tool and reply with the number of lines.", run_in_background: bg } }]);
    if (!defs.has("zz-a20-reader")) {
      userMsg([{ type: "tool_result", tool_use_id: id, content: "Agent type 'zz-a20-reader' not found. Available agents: general-purpose, Explore, Plan", is_error: true }]);
      continue;
    }
    if (bg) {
      userMsg([{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: "Async agent launched successfully. It is running in the background." }] }]);
      continue;
    }
    if (mode("child-bash")) await forbiddenCall("Bash", { command: "wc -l notes.txt" }, id);
    readCall(id);
    message([{ type: "text", text: String(notesLines()) }], id);
    userMsg([{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: String(notesLines()) }], is_error: false }]);
  }
}
if (mode("two-results")) {
  // 1 つ目の result の後に、もう 1 ターン進む（背景の作業の通知などを模す）。result は累積
  const ev = resultEvent("success", false, "first");
  results.push(ev);
  emit(ev);
  message([{ type: "text", text: "more" }]);
}
message([{ type: "text", text: String(notesLines()) }]);
if (mode("budget-stop")) finish("", { subtype: "error_max_budget_usd", isError: true });
finish(String(notesLines()));
