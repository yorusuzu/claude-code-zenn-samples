// summarize-stream.mjs
// claude -p --output-format stream-json の出力（1 行 1 JSON）から、記事 19 で見る欄だけを取り出す（企画書 4.2 節・17 節）。
// 記事 18 の samples/claude-code-agents-flag-json/summarize-stream.mjs（同じ作者、MIT License）をもとに、記事 19 用に書き直したもの（import で共有しない）。
// 時刻: 実行器が、行ごとに「起動からの経過ミリ秒」を付けて渡す（input を [{ t, line }] にする）。文字列だけを渡すと、時刻は null。
// 出力に含めないもの: session_id・uuid・account・絶対パス・モデルの自由な文章・tool_result の本文。id は toolu_A, toolu_B ... の連番に置き換える。
//   (a) init: モデル・版・ツール名（mcp__ で始まる名前は件数だけ）
//   (b) Agent（旧名 Task）の tool_use と tool_result の到着時刻、run_in_background の値
//   (c) Bash の tool_use（親がメインかサブエージェントか、command が許可の文字列と完全一致か、timeout・run_in_background の有無と値）
//   (d) Bash の tool_result の到着時刻・is_error・本文について「did not complete within its」「moved to the background」を含むかの真偽と、秒数の数字だけ
//       （17 節: 本文は保存しない）
//   (e) Read の呼び出しの数（k1-done.txt を読んだ数も）
//   (f) result の個数・subtype・is_error・terminal_reason・num_turns・permission_denials の件数・費用・modelUsage のキー
//   (g) 標準エラーに「Waiting for background work to finish」があるかの真偽（行数も）
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildRedactor, isOwnAgentName, scanSecrets } from "./redact.mjs";
import { safeName } from "./stop-rules.mjs";

export const AGENT_TOOLS = new Set(["Agent", "Task"]);
export const ERROR_PATTERNS = {
  loginPrompt: /not logged in|please (?:run \/login|log ?in|sign ?in)|invalid api key|authentication_error|failed to authenticate|login required/i,
};
// 公式（tools-reference、17 節）の文言。2.1.326 で同じかは測定で確かめる（一致しなくても落ちない）
export const BG_PATTERNS = {
  didNotComplete: /did not complete within its/i,
  movedToBackground: /moved to the background/i,
  timeoutSecs: /within its (\d+(?:\.\d+)?)\s*s\b/i,
  waitingForBackground: /Waiting for background work to finish/i,
};
export const BUDGET_SUBTYPE = /^error_max_budget/;

const contentText = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((x) => (x?.type === "text" ? x.text : "")).join(" ") : "");
const letter = (n) => {
  let s = "";
  let i = n;
  do {
    s = String.fromCharCode(65 + (i % 26)) + s;
    i = Math.floor(i / 26) - 1;
  } while (i >= 0);
  return `toolu_${s}`;
};
const isDoneFile = (p) => typeof p === "string" && /^k1-done\.txt$/i.test(basename(p.replace(/\\/g, "/")));

export function summarizeStream(input, { stderr = "", work = [], allowedCommands = [] } = {}) {
  const redact = buildRedactor({ work });
  const rows = typeof input === "string" ? String(input).split(/\r?\n/).map((line) => ({ t: null, line })) : input;
  const events = [];
  const nonJson = [];
  let badLines = 0;
  for (const { t, line } of rows) {
    if (!line || !line.trim()) continue;
    if (!line.startsWith("{")) {
      nonJson.push(line);
      continue;
    }
    try {
      events.push({ t, e: JSON.parse(line) });
    } catch {
      badLines += 1;
    }
  }
  const ids = new Map();
  const idOf = (id) => {
    if (typeof id !== "string") return null;
    if (!ids.has(id)) ids.set(id, letter(ids.size));
    return ids.get(id);
  };
  const s = {
    events: events.length, badLines,
    firstEventMs: events.length ? events[0].t : null, lastEventMs: events.length ? events[events.length - 1].t : null,
    init: null,
    agentCalls: [], agentResults: [],
    bashCalls: [], bashResults: [],
    reads: { count: 0, doneFile: 0 },
    otherTools: {},
    resultCount: 0, result: null,
    nonJsonLines: nonJson.length, nonJsonHead: [],
    stderr: { waitingForBackground: false, lines: 0, head: [] },
    notices: {},
  };
  // (a) init（最初の 1 件）
  const init = events.find(({ e }) => e.type === "system" && e.subtype === "init")?.e;
  if (init) {
    const names = Array.isArray(init.tools) ? init.tools.filter((n) => typeof n === "string") : [];
    s.init = {
      model: typeof init.model === "string" ? init.model : null,
      version: typeof init.claude_code_version === "string" ? init.claude_code_version : null,
      permissionMode: typeof init.permissionMode === "string" && /^[A-Za-z]{1,30}$/.test(init.permissionMode) ? init.permissionMode : null,
      tools: names.filter((n) => !n.startsWith("mcp__")).map(safeName).sort(),
      mcpToolCount: names.filter((n) => n.startsWith("mcp__")).length,
    };
  }
  // (b)(c)(e) tool_use
  const byId = new Map();
  const agentIds = new Set();
  for (const { t, e } of events) {
    if (e.type !== "assistant") continue;
    const parentIsMain = e.parent_tool_use_id === null || e.parent_tool_use_id === undefined;
    for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
      if (c?.type !== "tool_use") continue;
      const name = safeName(c.name);
      byId.set(c.id, { name, t, parentIsMain });
      const inp = c.input && typeof c.input === "object" ? c.input : {};
      if (AGENT_TOOLS.has(name)) {
        agentIds.add(c.id);
        const st = inp.subagent_type;
        const rib = inp.run_in_background;
        s.agentCalls.push({ id: idOf(c.id), tool: name, parent: parentIsMain ? "main" : "sub", tUseMs: t, subagentType: typeof st === "string" ? (isOwnAgentName(st) ? st : "<other>") : null, runInBackground: typeof rib === "boolean" ? rib : null });
      } else if (name === "Bash") {
        const cmd = typeof inp.command === "string" ? inp.command.trim() : null;
        const allowed = cmd === null ? null : allowedCommands.includes(cmd);
        const to = inp.timeout;
        const rib = inp.run_in_background;
        s.bashCalls.push({
          id: idOf(c.id), parent: parentIsMain ? "main" : "sub", tUseMs: t, commandAllowed: allowed,
          // 許可の文字列と違うときだけ、伏せ字にした先頭 80 字（診断用）。許可どおりなら文字列は残さない
          commandHead: allowed === false && cmd !== null ? redact(cmd.replace(/[^\x20-\x7e]/g, "?")).slice(0, 80) : null,
          timeoutSet: to !== undefined && to !== null, timeoutValue: typeof to === "number" ? to : null,
          runInBackground: typeof rib === "boolean" ? rib : null,
        });
      } else if (name === "Read") {
        s.reads.count += 1;
        if (isDoneFile(inp.file_path) || isDoneFile(inp.path)) s.reads.doneFile += 1;
      } else s.otherTools[name] = (s.otherTools[name] ?? 0) + 1;
    }
  }
  // (b)(d) tool_result
  for (const { t, e } of events) {
    if (e.type !== "user") continue;
    for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
      if (c?.type !== "tool_result") continue;
      const use = byId.get(c.tool_use_id);
      if (!use) continue;
      const body = contentText(c.content);
      if (agentIds.has(c.tool_use_id)) {
        s.agentResults.push({ id: idOf(c.tool_use_id), isError: c.is_error === true, tMs: t, looksAsync: /\b(async|background|launched)\b/i.test(body), bodyChars: body.length });
      } else if (use.name === "Bash") {
        const m = BG_PATTERNS.timeoutSecs.exec(body);
        const call = s.bashCalls.find((b) => b.id === idOf(c.tool_use_id));
        s.bashResults.push({
          id: idOf(c.tool_use_id), isError: c.is_error === true, tMs: t, deltaMs: t !== null && call?.tUseMs !== null && call?.tUseMs !== undefined ? t - call.tUseMs : null,
          didNotComplete: BG_PATTERNS.didNotComplete.test(body), movedToBackground: BG_PATTERNS.movedToBackground.test(body), timeoutSecs: m ? Number(m[1]) : null, bodyChars: body.length,
        });
      }
    }
  }
  // (f) result（子の result は除く）
  const results = events.filter(({ e }) => e.type === "result" && !e.parent_tool_use_id);
  s.resultCount = results.length;
  const last = results[results.length - 1];
  if (last) {
    const res = last.e;
    const pd = Array.isArray(res.permission_denials) ? res.permission_denials : null;
    s.result = {
      tMs: last.t,
      subtype: typeof res.subtype === "string" && /^[a-z_]{1,40}$/.test(res.subtype) ? res.subtype : "<other>",
      isError: res.is_error === true,
      terminalReason: typeof res.terminal_reason === "string" && /^[A-Za-z_]{1,40}$/.test(res.terminal_reason) ? res.terminal_reason : null,
      numTurns: typeof res.num_turns === "number" ? res.num_turns : null,
      costUsd: typeof res.total_cost_usd === "number" ? res.total_cost_usd : null,
      permissionDenials: pd === null ? null : { count: pd.length, tools: pd.map((d) => safeName(d?.tool_name)) },
      modelUsageKeys: Object.keys(res.modelUsage ?? {}).sort(),
    };
  }
  s.nonJsonHead = nonJson.slice(0, 3).map((l) => redact(l).slice(0, 200));
  // (g) 標準エラー
  const errLines = String(stderr).split(/\r?\n/).filter((l) => l.trim() && !/^#< CLIXML|^<Objs /.test(l));
  s.stderr = { waitingForBackground: BG_PATTERNS.waitingForBackground.test(String(stderr)), lines: errLines.length, head: errLines.slice(0, 3).map((l) => redact(l).slice(0, 200)) };
  s.notices = { loginPrompt: ERROR_PATTERNS.loginPrompt.test(nonJson.join("\n") + "\n" + String(stderr)) };
  // 念のため、出力全体に秘密情報・絶対パス・uuid の形が無いか調べる
  s.leakKinds = scanSecrets(JSON.stringify(s));
  return s;
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  const [f, errFile] = process.argv.slice(2);
  if (!f) {
    console.log("使い方: node summarize-stream.mjs <出力ファイル | -> [標準エラーのファイル]");
    process.exit(2);
  }
  const text = f === "-" ? readFileSync(0, "utf8") : readFileSync(f, "utf8");
  const s = summarizeStream(text, { stderr: errFile ? readFileSync(errFile, "utf8") : "" });
  console.log(JSON.stringify(s, null, 2));
  process.exit(s.leakKinds.length ? 1 : 0);
}
