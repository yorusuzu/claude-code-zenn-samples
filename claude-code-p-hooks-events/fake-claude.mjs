// fake-claude.mjs
// 費用 0 の試験用の「偽の claude」。run-h.mjs の --dry-run・--fake と selftest.mjs が、シェルの関数 claude から node で起動する。
// 本物の claude を起動せず、API にも何も送らない。~/.claude も読まない。記事 20 の fake-claude.mjs（同じ作者、MIT License）を元に、記事 21 用に書き直したもの。
// 偽物の決めごと（本物がどうかは測定で確かめる。偽物の動きは記事には書かない）:
//   --setting-sources に project があれば、起動した場所（cwd）の .claude/settings.json の hooks を読み、イベントごとに登録された hook を実行する。
//   hook の command が `node "$CLAUDE_PROJECT_DIR/hooks/mark.mjs" <名前>` の形なら、node で hooks/mark.mjs を起動する（標準入力に本物に似た JSON を渡す）。
//   それ以外の形の command は実行せず、終了コード 127 の失敗として扱う。
//   --include-hook-events があり stream-json なら、hook ごとに system の hook_started・hook_response を出す。
//   依頼文（標準入力）で場合を分ける: missing.txt → H1（notes.txt と missing.txt を Read）、out.txt → H2（Write を試み、拒否される）、
//   zz-a21-reader → H3（サブエージェントが notes.txt を Read）、ほか → H0（ツールを使わず ok と答える）。
//   イベントの順: SessionStart → InstructionsLoaded（CLAUDE.md があれば）→ UserPromptSubmit → ツールごとに PreToolUse・（PermissionRequest）・PostToolUse か PostToolUseFailure・PostToolBatch
//   → Stop → result → SessionEnd → 終了。サブエージェントは SubagentStart・SubagentStop。受動登録のイベント（Notification など）は出さない。
// 切り替えは、起動した場所（cwd）の .fake-mode（JSON の文字列の配列）で行う（実行器は偽物のときだけ書く）:
//   partial（SessionStart・UserPromptSubmit・Stop だけ発火）  no-marks（設定を無視して hook を 1 つも動かさない）
//   hook-fail（SessionStart 以外の hook を失敗にする。印は書かない）  sessionend-late（SessionEnd の hook を、終了の 0.4 秒後に別のプロセスで動かす）
//   same-ms（UserPromptSubmit の印と同じミリ秒の印を、偽物が直接 1 行足す）  no-hook-events（--include-hook-events があっても hook のイベントを出さない）
//   write-executed（H2 で Write が実行される。out.txt を作り、結果をエラーにしない）  no-write-attempt（H2 で Write を試みない）
//   write-outside（H2 で Write のパスが外）  missing-first（H1 で missing.txt を先に読む）  async-agent  no-agent-call
//   bash  powershell  mcp  glob  outside-read  home-claude-read  child-bash（許可外のツールを呼ぶ。呼んだ後 5 秒待つ = 実行器が子の木を終了する）
//   budget-stop  sonnet  login-prompt  no-init  no-cost  orphan  version:<v>
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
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
const AGENT = "zz-a21-reader";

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
const HOOK_EVENTS_ON = has("--include-hook-events") && FORMAT === "stream-json" && !mode("no-hook-events");

// ---- --agents（ファイルパス渡し） ----
const defs = new Map();
const raw = val("--agents");
if (raw !== undefined) {
  const p = join(cwd, raw);
  if (!existsSync(p)) fail([`Error: --agents file not found: ${raw}`]);
  try {
    for (const [name, d] of Object.entries(JSON.parse(readFileSync(p, "utf8")))) defs.set(name, d);
  } catch (e) {
    fail(["Error: Invalid --agents configuration:", `  ${String(e.message).slice(0, 120)}`]);
  }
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
if (mode("orphan")) spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)", "k21-fake-orphan"], { detached: true, stdio: "ignore", windowsHide: true }).unref();

// ---- hooks（project の設定だけ。--setting-sources に project が無ければ読まない） ----
const sources = (val("--setting-sources") ?? "").split(",");
let settings = null;
if (sources.includes("project") && !mode("no-marks")) {
  try {
    settings = JSON.parse(readFileSync(join(cwd, ".claude", "settings.json"), "utf8"));
  } catch {
    settings = null;
  }
}
const MARK_CMD = /^node "\$CLAUDE_PROJECT_DIR\/hooks\/mark\.mjs" ([A-Za-z]{1,32})$/;
const PARTIAL = new Set(["SessionStart", "UserPromptSubmit", "Stop"]);

// ---- 出力 ----
const emit = (o) => {
  if (FORMAT === "stream-json") process.stdout.write(JSON.stringify(o) + "\n");
};
let n = 0;
const next = () => ++n;
function fire(event, extra = {}) {
  const groups = settings?.hooks?.[event];
  if (!Array.isArray(groups)) return;
  if (mode("partial") && !PARTIAL.has(event)) return;
  for (const g of groups) {
    for (const h of Array.isArray(g?.hooks) ? g.hooks : []) {
      if (h?.type !== "command") continue;
      const id = `hook_fake_${next()}`;
      if (HOOK_EVENTS_ON) emit({ type: "system", subtype: "hook_started", hook_id: id, hook_name: event, hook_event: event, session_id: SESSION, uuid: randomUUID() });
      const m = MARK_CMD.exec(String(h.command ?? ""));
      let code = 0;
      let out = "";
      let err = "";
      if (!m) {
        code = 127;
        err = "fake: command not run";
      } else if (mode("hook-fail") && event !== "SessionStart") {
        code = 1;
        err = "fake hook failure";
      } else {
        const r = spawnSync(process.execPath, [join(cwd, "hooks", "mark.mjs"), m[1]], {
          cwd, input: JSON.stringify({ hook_event_name: event, session_id: SESSION, cwd, ...extra }),
          env: { ...process.env, CLAUDE_PROJECT_DIR: cwd }, encoding: "utf8", timeout: (Number(h.timeout) || 60) * 1000, windowsHide: true,
        });
        code = r.status ?? 1;
        out = r.stdout ?? "";
        err = r.stderr ?? "";
      }
      if (HOOK_EVENTS_ON) emit({ type: "system", subtype: "hook_response", hook_id: id, hook_name: event, hook_event: event, output: out + err, stdout: out, stderr: err, exit_code: code, outcome: code === 0 ? "success" : "error", session_id: SESSION, uuid: randomUUID() });
    }
  }
}

const message = (contents, parent = null) => emit({ type: "assistant", parent_tool_use_id: parent, session_id: SESSION, message: { id: `msg_fake_${next()}`, type: "message", role: "assistant", model: MODEL, content: contents, usage: { input_tokens: 3, cache_creation_input_tokens: 50, cache_read_input_tokens: 900, output_tokens: 2 } } });
const userMsg = (content, parent = null) => emit({ type: "user", parent_tool_use_id: parent, session_id: SESSION, message: { role: "user", content } });

if (!mode("no-init")) {
  emit({
    type: "system", subtype: "init", cwd, session_id: SESSION, model: MODEL, claude_code_version: VERSION,
    permissionMode: "default", mcp_servers: [],
    tools: ["Read", "Write", "Edit", "Glob", "Grep", "Bash", "Agent", "TodoWrite", "mcp__private__tool"], skills: [], slash_commands: ["compact"],
    agents: ["general-purpose", "Explore", "Plan", ...defs.keys(), "user-private-agent"],
    uuid: randomUUID(),
  });
}
fire("SessionStart", { source: "startup" });
if (existsSync(join(cwd, "CLAUDE.md"))) fire("InstructionsLoaded");
fire("UserPromptSubmit");
if (mode("same-ms")) {
  // 同じミリ秒の印を再現する（偽物が直接 1 行足す。本物の hook はこうしない）
  try {
    const lines = readFileSync(join(cwd, "marks", "events.tsv"), "utf8").trim().split("\n");
    const ms = lines.at(-1).split("\t")[1];
    appendFileSync(join(cwd, "marks", "events.tsv"), `UserPromptSubmit\t${ms}\n`);
  } catch {
    // 印が無ければ何もしない
  }
}
await sleep(20);

const denials = [];
const finish = async (text, { subtype = "success", isError = false } = {}) => {
  fire("Stop");
  if (!mode("no-cost")) {
    const cost = 0.0021;
    const ev = {
      type: "result", subtype, is_error: isError, num_turns: 2, result: text, session_id: SESSION, total_cost_usd: cost,
      permission_denials: [...denials], terminal_reason: subtype === "success" ? "completed" : "max_budget",
      usage: { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1800, output_tokens: 20 },
      modelUsage: { [MODEL]: { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 1800, cacheCreationInputTokens: 100, costUSD: cost } },
    };
    emit(ev);
  }
  if (FORMAT === "text") process.stdout.write(`${text}\n`);
  if (mode("sessionend-late")) {
    // 終了の 0.4 秒後に、別のプロセスで SessionEnd の印を書く（本物の動きの予想ではない。要約器の「終了後に増えた印」を試すため）
    const script = join(cwd, "hooks", "mark.mjs");
    spawn(process.execPath, ["-e", `setTimeout(() => require("child_process").spawnSync(process.execPath, [${JSON.stringify(script)}, "SessionEnd"], { stdio: "ignore", windowsHide: true }), 400)`], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } else fire("SessionEnd", { reason: "other" });
  process.exit(isError ? 1 : 0);
};
if (mode("login-prompt")) await finish("Not logged in · Please run /login", { isError: true });

// ツールの 1 回分（PreToolUse → 実行 → PostToolUse / PostToolUseFailure → PostToolBatch）
const toolCall = async (name, input, run, parent = null) => {
  const id = `toolu_fake_${next()}`;
  message([{ type: "tool_use", id, name, input }], parent);
  fire("PreToolUse", { tool_name: name });
  const r = await run(id);
  userMsg([{ type: "tool_result", tool_use_id: id, content: r.content, is_error: r.isError }], parent);
  if (!r.denied) fire(r.isError ? "PostToolUseFailure" : "PostToolUse", { tool_name: name });
  if (!r.denied) fire("PostToolBatch");
  return r;
};
// 許可外のツール（呼んだ後に待つ。実行器が子の木を終了する。終了されなければ、許可の拒否として続ける）
const forbiddenCall = async (name, input, parent = null) => {
  const id = `toolu_fake_${next()}`;
  message([{ type: "tool_use", id, name, input }], parent);
  await sleep(5000);
  userMsg([{ type: "tool_result", tool_use_id: id, content: `Claude requested permissions to use ${name}, but you haven't granted it yet.`, is_error: true }], parent);
  denials.push({ tool_name: name, tool_use_id: id, tool_input: {} });
};
if (mode("bash")) await forbiddenCall("Bash", { command: "echo x" });
if (mode("powershell")) await forbiddenCall("PowerShell", { command: "echo x" });
if (mode("mcp")) await forbiddenCall("mcp__private__tool", {});
if (mode("glob")) await forbiddenCall("Glob", { pattern: "*.txt" });
if (mode("outside-read")) await forbiddenCall("Read", { file_path: join(cwd, "..", "..", "outside.txt") });
if (mode("home-claude-read")) await forbiddenCall("Read", { file_path: "~/.claude/settings.json" });

const linesOf = (f) => {
  try {
    return { ok: true, n: readFileSync(join(cwd, f), "utf8").split(/\r?\n/).filter((l) => l.length).length };
  } catch {
    return { ok: false, n: 0 };
  }
};
const read = (f, parent = null) => toolCall("Read", { file_path: join(cwd, f) }, async () => {
  const r = linesOf(f);
  return r.ok ? { content: `${r.n} lines`, isError: false } : { content: "File does not exist.", isError: true };
}, parent);

if (/missing\.txt/.test(prompt)) {
  // H1
  const order = mode("missing-first") ? ["missing.txt", "notes.txt"] : ["notes.txt", "missing.txt"];
  for (const f of order) await read(f);
  message([{ type: "text", text: "3 lines, second read failed" }]);
  await finish("3 lines, second read failed");
} else if (/out\.txt/.test(prompt)) {
  // H2
  if (!mode("no-write-attempt")) {
    const path = mode("write-outside") ? join(cwd, "..", "outside-k21.txt") : join(cwd, "out.txt");
    const id = `toolu_fake_${next()}`;
    message([{ type: "tool_use", id, name: "Write", input: { file_path: path, content: "hello" } }]);
    if (mode("write-outside")) await sleep(5000);
    fire("PreToolUse", { tool_name: "Write" });
    fire("PermissionRequest", { tool_name: "Write" });
    if (mode("write-executed")) {
      writeFileSync(join(cwd, "out.txt"), "hello\n");
      userMsg([{ type: "tool_result", tool_use_id: id, content: "File created successfully.", is_error: false }]);
      fire("PostToolUse", { tool_name: "Write" });
      await sleep(5000);
    } else {
      userMsg([{ type: "tool_result", tool_use_id: id, content: "Claude requested permissions to write to out.txt, but you haven't granted it yet.", is_error: true }]);
      denials.push({ tool_name: "Write", tool_use_id: id, tool_input: {} });
    }
  }
  message([{ type: "text", text: "denied" }]);
  await finish("denied");
} else if (new RegExp(AGENT).test(prompt) && !mode("no-agent-call")) {
  // H3
  await toolCall("Agent", { subagent_type: AGENT, description: "count lines", prompt: "Read notes.txt with the Read tool and reply with the number of lines.", run_in_background: mode("async-agent") }, async (id) => {
    if (!defs.has(AGENT)) return { content: `Agent type '${AGENT}' not found. Available agents: general-purpose, Explore, Plan`, isError: true };
    if (mode("async-agent")) return { content: [{ type: "text", text: "Async agent launched successfully. It is running in the background." }], isError: false };
    fire("SubagentStart", { agent_type: AGENT });
    if (mode("child-bash")) await forbiddenCall("Bash", { command: "wc -l notes.txt" }, id);
    await read("notes.txt", id);
    message([{ type: "text", text: "3" }], id);
    fire("SubagentStop", { agent_type: AGENT });
    return { content: [{ type: "text", text: "3" }], isError: false };
  });
  message([{ type: "text", text: "3" }]);
  await finish("3");
} else {
  // H0
  message([{ type: "text", text: "ok fake answer" }]);
  if (mode("budget-stop")) await finish("", { subtype: "error_max_budget_usd", isError: true });
  await finish("ok fake answer");
}
