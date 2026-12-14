// summarize-stream.mjs
// claude -p --output-format stream-json の出力（1 行 1 JSON）から、記事 18 で見る欄だけを取り出す。
// 出力に含めないもの: session_id・uuid・account・絶対パス・モデルの自由な文章。id は toolu_A, toolu_B ... の連番に置き換える。
//   (a) init の agents（自作 zz-a18- と組み込みの名前だけ。ほかは件数）
//   (b) Agent（旧名 Task）ツールの tool_use の数と subagent_type
//   (c) parent_tool_use_id が null でないメッセージの数と、その id が (b) の id と一致するか
//   (d) Agent ツールの tool_result: 印の有無・No such tool available の有無・is_error
//   (e) result の subtype・is_error・permission_denials の件数・total_cost_usd
//   (f) 子のメッセージの model
//   ほか: 子が呼んだツールと、その結果がエラーか。エラーになったツール結果の 1 行目（伏せ字にして 160 字まで）。
//         JSON でない行（標準出力に混ざったエラー文）と標準エラーの決まった語（2.1.326 で同じ文言かは未確認。一致しなくても落ちない）。
// 使い方: node summarize-stream.mjs <出力ファイル> [標準エラーのファイル]    （- なら標準入力）
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MARKS } from "./fixtures.mjs";
import { buildRedactor, isOwnAgentName, scanSecrets } from "./redact.mjs";

export const AGENT_TOOLS = new Set(["Agent", "Task"]);
// 公式の errors ページの文言（research/2026-12-15-agents-flag-primary-sources.md）。2.1.326 の実測で確かめる
export const ERROR_PATTERNS = {
  invalidAgentsConfig: /Invalid --agents configuration/i,
  agentsFileNotFound: /--agents file not found/i,
  agentsTakesJson: /--agents takes a JSON object/i,
  noSuchTool: /No such tool available/i,
  loginPrompt: /not logged in|please (?:run \/login|log ?in|sign ?in)|invalid api key|authentication_error|failed to authenticate|login required/i,
};
export function classifyText(text) {
  return Object.fromEntries(Object.entries(ERROR_PATTERNS).map(([k, re]) => [k, re.test(String(text))]));
}

const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;
const safeTool = (n) => (typeof n === "string" && TOOL_NAME.test(n) ? n : "<other>");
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

export function summarizeStream(text, { stderr = "", work = [] } = {}) {
  const redact = buildRedactor({ work });
  const events = [];
  const nonJson = [];
  let badLines = 0;
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (!line.startsWith("{")) {
      nonJson.push(line);
      continue;
    }
    try {
      events.push(JSON.parse(line));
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
    init: null, initAgents: null,
    agentCalls: [], children: { messages: 0, matched: 0, unmatched: 0, perCall: {}, models: [] },
    agentResults: [], childTools: [], toolResultNoSuchTool: 0, errorHeads: [],
    result: null, nonJsonLines: nonJson.length, nonJsonHead: [], stderrHead: [], notices: {},
  };
  // init（最初の 1 件）
  const init = events.find((e) => e.type === "system" && e.subtype === "init");
  if (init) {
    const tools = Array.isArray(init.tools) ? init.tools.filter((n) => typeof n === "string") : [];
    s.init = {
      model: typeof init.model === "string" ? init.model : null,
      version: typeof init.claude_code_version === "string" ? init.claude_code_version : null,
      permissionMode: typeof init.permissionMode === "string" && /^[A-Za-z]{1,30}$/.test(init.permissionMode) ? init.permissionMode : null,
      toolsHas: Object.fromEntries(["Agent", "Task", "Read", "Write", "Edit", "Bash", "PowerShell"].map((n) => [n, tools.includes(n)])),
    };
    if (Array.isArray(init.agents)) {
      const names = init.agents.map((a) => (typeof a === "string" ? a : typeof a?.name === "string" ? a.name : ""));
      const own = names.filter((n) => isOwnAgentName(n)).sort();
      s.initAgents = { own, otherCount: names.length - own.length, total: names.length, dupOwn: own.length !== new Set(own).size };
    }
  }
  // (b) Agent の tool_use（親のメッセージ）
  const agentIds = new Set();
  const toolById = new Map();
  for (const e of events) {
    if (e.type !== "assistant") continue;
    for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
      if (c?.type !== "tool_use") continue;
      const name = safeTool(c.name);
      toolById.set(c.id, { name, parent: e.parent_tool_use_id ?? null });
      if (!e.parent_tool_use_id && AGENT_TOOLS.has(name)) {
        agentIds.add(c.id);
        const st = c.input?.subagent_type;
        const rib = c.input?.run_in_background;
        s.agentCalls.push({ id: idOf(c.id), tool: name, subagentType: typeof st === "string" ? (isOwnAgentName(st) ? st : "<other>") : null, runInBackground: typeof rib === "boolean" ? rib : null });
      }
    }
  }
  // (c)(f) 子のメッセージ
  const childModels = new Set();
  const childMarks = new Set();
  for (const e of events) {
    if (e.type !== "assistant" && e.type !== "user") continue;
    const p = e.parent_tool_use_id;
    if (p === null || p === undefined) continue;
    s.children.messages += 1;
    if (agentIds.has(p)) {
      s.children.matched += 1;
      const k = idOf(p);
      s.children.perCall[k] = (s.children.perCall[k] ?? 0) + 1;
    } else s.children.unmatched += 1;
    if (e.type === "assistant" && typeof e.message?.model === "string") childModels.add(e.message.model);
    if (e.type === "assistant") {
      const tx = (Array.isArray(e.message?.content) ? e.message.content : []).filter((c) => c?.type === "text").map((c) => String(c.text ?? "")).join("\n");
      for (const m of MARKS) if (tx.includes(m)) childMarks.add(m);
    }
    // 子が呼んだツール
    if (e.type === "assistant") {
      for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
        if (c?.type === "tool_use") s.childTools.push({ parent: agentIds.has(p) ? idOf(p) : "<unmatched>", tool: safeTool(c.name), toolId: c.id, resultIsError: null, noSuchTool: null });
      }
    }
  }
  s.children.models = [...childModels].sort();
  s.children.marks = [...childMarks].sort();
  // (d) tool_result
  for (const e of events) {
    if (e.type !== "user") continue;
    for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
      if (c?.type !== "tool_result") continue;
      const body = contentText(c.content);
      const noSuch = ERROR_PATTERNS.noSuchTool.test(body);
      if (noSuch) s.toolResultNoSuchTool += 1;
      if (c.is_error === true && s.errorHeads.length < 8) s.errorHeads.push(redact((body.split(/\r?\n/).find((l) => l.trim()) ?? "").trim()).slice(0, 160));
      const ct = s.childTools.find((t) => t.toolId === c.tool_use_id);
      if (ct) {
        ct.resultIsError = c.is_error === true;
        ct.noSuchTool = noSuch;
      }
      if (agentIds.has(c.tool_use_id)) {
        s.agentResults.push({ id: idOf(c.tool_use_id), isError: c.is_error === true, noSuchTool: noSuch, looksAsync: /\b(async|background|launched)\b/i.test(body), bodyChars: body.length, marks: Object.fromEntries(MARKS.map((m) => [m, body.includes(m)])) });
      }
    }
  }
  for (const t of s.childTools) delete t.toolId;
  // (e) result
  const res = [...events].reverse().find((e) => e.type === "result" && !e.parent_tool_use_id);
  if (res) {
    const pd = Array.isArray(res.permission_denials) ? res.permission_denials : null;
    s.result = {
      subtype: typeof res.subtype === "string" && /^[a-z_]{1,40}$/.test(res.subtype) ? res.subtype : "<other>",
      isError: res.is_error === true,
      numTurns: res.num_turns ?? null,
      costUsd: typeof res.total_cost_usd === "number" ? res.total_cost_usd : null,
      permissionDenials: pd === null ? null : { count: pd.length, tools: pd.map((d) => safeTool(d?.tool_name)) },
      modelUsageKeys: Object.keys(res.modelUsage ?? {}).sort(),
      marks: MARKS.filter((m) => typeof res.result === "string" && res.result.includes(m)),
    };
  }
  s.nonJsonHead = nonJson.slice(0, 3).map((l) => redact(l).slice(0, 200));
  s.stderrHead = String(stderr).split(/\r?\n/).filter((l) => l.trim() && !/^#< CLIXML|^<Objs /.test(l)).slice(0, 3).map((l) => redact(l).slice(0, 200));
  s.stderrLines = String(stderr).split(/\r?\n/).filter((l) => l.trim()).length;
  const allText = nonJson.join("\n") + "\n" + String(stderr) + "\n" + s.errorHeads.join("\n");
  s.notices = classifyText(allText);
  // モデルの返答の文は持たない。念のため、出力全体に秘密情報・絶対パス・uuid の形が無いか調べる
  const leak = scanSecrets(JSON.stringify(s));
  s.leakKinds = leak;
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
