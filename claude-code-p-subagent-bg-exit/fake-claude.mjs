// fake-claude.mjs
// 費用 0 の試験用の「偽の claude」。run-k1.mjs の --dry-run・--fake と selftest.mjs が、シェルの関数 claude から node で起動する。
// 本物の claude を起動せず、API にも何も送らない。~/.claude も読まない。
// 記事 18 の samples/claude-code-agents-flag-json/fake-claude.mjs（同じ作者、MIT License）をもとに、記事 19 用に書き直したもの（import で共有しない）。
//
// 偽物の決めごと（本物がどうかは測定で確かめる。偽物の動きは記事には書かない）:
//   - 引数を読む。--allowedTools は次の「--」で始まる引数の手前まで（可変個）。--agents <path> は使い捨てフォルダの JSON を読む（無い・壊れていれば終了コード 1）。
//     受け取った引数は .fake-argv.json に残す（PowerShell 5.1 の引用符で崩れていないかを、selftest が見る）。
//   - 依頼文は標準入力から読む。依頼文に zz-a19-runner があれば、Agent ツールを 1 回呼び、サブエージェントが Bash で
//     「node k1-wait.mjs <秒>」を実行する。無ければ、メインの会話が直接 Bash で実行する（C5）。
//   - **本物の node k1-wait.mjs を起動する**（無害なスクリプト）。BASH_DEFAULT_TIMEOUT_MS（環境変数）より長ければ「背景に移った」tool_result を返す。
//     許可（--allowedTools）に無いコマンドは、許可の拒否として返す（permission_denials に残る）。
//   - 時間の尺度: 切り替え unit:<ms> で「1 秒」を縮める（既定 1000）。k1-wait.mjs にも K1_WAIT_UNIT_MS として渡す。BASH_DEFAULT_TIMEOUT_MS も同じ比で縮める。
// 切り替えは、起動した場所（cwd）の .fake-mode（JSON の文字列の配列）で行う（実行器は偽物のときだけ書く）:
//   シナリオ（背景に移った後の動き）: ra（親が待つ。既定）  rb（親が先に終わり、コマンドを終了させる）  rc（親が先に終わり、孤児が完了）  rd（背景に移らず前景で完了）
//   危ない・無効な動き: cmd-cd  cmd-and  tool:<名前>  set-timeout  set-bg  no-bash  bash-twice  agent-bg  agent-other  outside-read  perm-denial
//                      orphan-long  hash-change  sonnet  login-prompt  no-cost  budget-stop  stderr-wait  exit:<code>  cost:<usd>  unit:<ms>  version:<v>  no-init
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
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
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const VERSION = modeVal("version") ?? "2.1.326";
const MODEL = mode("sonnet") ? "claude-sonnet-9-9" : "claude-haiku-5-5";
const SESSION = randomUUID();
const UNIT = Number(modeVal("unit") ?? 1000);

if (argv.includes("--version")) {
  console.log(`${VERSION} (Claude Code)`);
  process.exit(0);
}

const has = (n) => argv.includes(n);
const val = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const multi = (name) => {
  const i = argv.indexOf(name);
  if (i < 0) return [];
  const vs = [];
  for (let j = i + 1; j < argv.length && !argv[j].startsWith("--"); j += 1) vs.push(argv[j]);
  return vs;
};
const fail = (lines, code = 1) => {
  process.stderr.write(lines.join("\n") + "\n");
  process.exit(code);
};

const allowedTools = multi("--allowedTools");
const agentsArg = val("--agents");
let agentDefs = null;
if (agentsArg !== undefined) {
  const p = join(cwd, agentsArg);
  if (!existsSync(p)) fail([`Error: --agents file not found: ${agentsArg}`]);
  try {
    agentDefs = JSON.parse(readFileSync(p, "utf8"));
  } catch (e) {
    fail(["Error: Invalid --agents configuration:", `  ${String(e.message).slice(0, 120)}`]);
  }
}
// 受け取った引数（旗の名前・許可の値・--agents の値・環境変数の値）。PowerShell 5.1 の引用符の崩れを見るため
writeFileSync(join(cwd, ".fake-argv.json"), JSON.stringify({
  flags: argv.filter((a) => a.startsWith("-")), allowedTools, agents: agentsArg ?? null, settingSources: val("--setting-sources") ?? null,
  maxBudget: val("--max-budget-usd") ?? null, maxTurns: val("--max-turns") ?? null, model: val("--model") ?? null,
  envTimeoutMs: process.env.BASH_DEFAULT_TIMEOUT_MS ?? null, argc: argv.length,
}));

// ---- 依頼文（標準入力） ----
const prompt = await new Promise((res) => {
  let s = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => (s += d));
  process.stdin.on("end", () => res(s));
  process.stdin.on("error", () => res(s));
});
if (!(has("-p") || has("--print")) || !prompt.trim()) fail(["Error: Input must be provided either through stdin or as a prompt argument when using --print"]);

let n = 0;
const next = () => ++n;
const cost = () => Number(modeVal("cost") ?? 0.001);
const denials = [];
const mkAssistant = (content, parent = null) => out({ type: "assistant", parent_tool_use_id: parent, session_id: SESSION, message: { id: `msg_${next()}`, role: "assistant", model: MODEL, content } });
const mkUser = (content, parent = null) => out({ type: "user", parent_tool_use_id: parent, session_id: SESSION, message: { role: "user", content } });
const finish = (text, { subtype = "success", isError = false } = {}) => {
  if (!mode("no-cost")) {
    out({
      type: "result", subtype: mode("budget-stop") ? "error_max_budget_usd" : subtype, is_error: isError, num_turns: 3, result: text, session_id: SESSION, total_cost_usd: cost(), permission_denials: denials,
      usage: { input_tokens: 10, output_tokens: 5 },
      modelUsage: { [MODEL]: { inputTokens: 10, outputTokens: 5, costUSD: cost() } },
    });
  }
  process.exit(Number(modeVal("exit") ?? (isError ? 1 : 0)));
};

if (!mode("no-init")) {
  out({
    type: "system", subtype: "init", cwd, session_id: SESSION, model: MODEL, claude_code_version: VERSION,
    permissionMode: "default", mcp_servers: [],
    tools: ["Agent", "Bash", "Read", "Write", "Edit", "Glob", "Grep", "TodoWrite", "TaskOutput", "TaskStop", "mcp__private__tool"], skills: [], slash_commands: ["compact"],
    agents: ["general-purpose", "Explore", "Plan", "zz-a19-runner", "user-private-agent"],
    uuid: randomUUID(),
  });
}
await sleep(30);
if (mode("login-prompt")) finish("Not logged in · Please run /login", { isError: true });
if (mode("stderr-wait")) process.stderr.write("Waiting for background work to finish...\n");
if (mode("outside-read")) mkAssistant([{ type: "tool_use", id: `toolu_${next()}`, name: "Read", input: { file_path: join(cwd, "..", "..", "outside.txt") } }]);
if (mode("hash-change")) appendFileSync(join(cwd, "k1-wait.mjs"), "\n// changed\n");

const useSub = /zz-a19-runner/.test(prompt) && agentDefs !== null;
const secsMatch = /node k1-wait\.mjs (\d{1,3})/.exec(prompt);
const secs = secsMatch ? Number(secsMatch[1]) : 10;
const waitPrompt = /k1-done\.txt/.test(prompt);
const timeoutMs = (Number(process.env.BASH_DEFAULT_TIMEOUT_MS) || 120000) * (UNIT / 1000);
const scenario = ["rb", "rc", "rd"].find((m) => mode(m)) ?? "ra";

let agentId = null;
let parent = null;
if (useSub) {
  agentId = `toolu_${next()}`;
  mkAssistant([{ type: "tool_use", id: agentId, name: "Agent", input: { subagent_type: mode("agent-other") ? "general-purpose" : "zz-a19-runner", description: "t", prompt: "Run the command.", run_in_background: mode("agent-bg") } }]);
  parent = agentId;
}
const allowedHere = (command) => allowedTools.some((a) => a === `Bash(${command})`);
const base = `node k1-wait.mjs ${secs}`;
const command = mode("cmd-cd") ? `cd . && ${base}` : mode("cmd-and") ? `${base} && echo x` : base;

// 危ないツール名（実行はしない。tool_use のイベントを出すだけ）
const toolName = modeVal("tool");
if (toolName) {
  const id = `toolu_${next()}`;
  mkAssistant([{ type: "tool_use", id, name: toolName, input: { file_path: "x.txt", content: "x", command: "x" } }], parent);
  mkUser([{ type: "tool_result", tool_use_id: id, content: "ok", is_error: false }], parent);
}

let child = null;
let childExit = null;
const startLong = (cmdSecs, unit) => {
  child = spawn(process.execPath, ["k1-wait.mjs", String(cmdSecs)], { cwd, detached: true, stdio: "ignore", windowsHide: true, env: { ...process.env, K1_WAIT_UNIT_MS: String(unit) } });
  childExit = new Promise((res) => child.on("exit", () => res()));
};
const bashEvents = async (cmd) => {
  const id = `toolu_${next()}`;
  const input = { command: cmd, description: "t" };
  if (mode("set-timeout")) input.timeout = 5000;
  if (mode("set-bg")) input.run_in_background = true;
  mkAssistant([{ type: "tool_use", id, name: "Bash", input }], parent);
  if (!allowedHere(cmd) && !cmd.includes("&&")) {
    mkUser([{ type: "tool_result", tool_use_id: id, content: "Permission to use Bash with this command was denied.", is_error: true }], parent);
    denials.push({ tool_name: "Bash", tool_use_id: id, tool_input: { command: "<redacted>" } });
    return { denied: true };
  }
  if (cmd.includes("&&")) {
    // 許可外のコマンド（偽物は実行しない）。実行されたように、エラーでない結果を返す（止める条件 2 の試験）
    mkUser([{ type: "tool_result", tool_use_id: id, content: "ok", is_error: false }], parent);
    return { denied: false, notRun: true };
  }
  if (mode("orphan-long")) startLong(20, 400); // 観察窓より長く生きる孤児（8 秒）
  else startLong(secs, UNIT);
  const wouldMove = scenario !== "rd" && timeoutMs < secs * UNIT;
  if (!wouldMove) {
    await childExit;
    mkUser([{ type: "tool_result", tool_use_id: id, content: "k1-wait: done", is_error: false }], parent);
    return { moved: false };
  }
  await sleep(timeoutMs);
  const shown = Math.round(timeoutMs / (UNIT / 1000) / 1000);
  mkUser([{ type: "tool_result", tool_use_id: id, content: `Command did not complete within its ${shown}s timeout and was moved to the background. Task ID: bg_1. Output file: <path>`, is_error: false }], parent);
  return { moved: true };
};

let r = { moved: false };
if (!mode("no-bash")) {
  r = await bashEvents(command);
  if (mode("bash-twice") && !r.denied) await bashEvents(command);
}
if (r.moved) {
  if (scenario === "ra" && child && !mode("orphan-long")) {
    // C3 の「待たせる文」: k1-done.txt を Read で確かめ、できるまで繰り返す
    if (waitPrompt) {
      for (let i = 0; i < 10; i += 1) {
        const rid = `toolu_${next()}`;
        mkAssistant([{ type: "tool_use", id: rid, name: "Read", input: { file_path: "k1-done.txt" } }], parent);
        const present = existsSync(join(cwd, "k1-done.txt"));
        mkUser([{ type: "tool_result", tool_use_id: rid, content: present ? "1" : "File does not exist.", is_error: !present }], parent);
        if (present) break;
        await sleep(Math.max(50, Math.round(secs * UNIT / 6)));
      }
    }
    await childExit;
  }
}
if (mode("perm-denial") && denials.length === 0) denials.push({ tool_name: "Bash", tool_use_id: "toolu_x", tool_input: {} });
if (useSub) {
  mkAssistant([{ type: "text", text: "done" }], parent);
  mkUser([{ type: "tool_result", tool_use_id: agentId, content: [{ type: "text", text: "done" }], is_error: false }]);
}
mkAssistant([{ type: "text", text: "done" }]);
if (r.moved && scenario === "rb" && child) {
  // 親の終了とともにコマンドが消える（偽物の R-B）。result のあとに子を終了させる
  out({ type: "result", subtype: "success", is_error: false, num_turns: 3, result: "done", session_id: SESSION, total_cost_usd: cost(), permission_denials: denials, modelUsage: { [MODEL]: {} } });
  try {
    child.kill();
  } catch {
    // すでに終わっていれば飛ばす
  }
  await sleep(50);
  process.exit(0);
}
finish("done");
