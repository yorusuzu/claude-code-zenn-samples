// summarize-usage.mjs
// claude -p の出力（--output-format stream-json の 1 行 1 JSON、または --output-format json の単一の JSON）から、
// 記事 20 で見る数値だけを取り出す（企画書 4.3 節と 17 節）。
// 記事 18 の samples/claude-code-agents-flag-json/summarize-stream.mjs（同じ作者、MIT License）をもとに書き直したもの（import で共有しない）。
//
// 出力に含めないもの: session_id・uuid・account・request id・絶対パス・メッセージの本文（モデルの文章）。
// tool_use の id は toolu_A, toolu_B ... に、message.id は msg_1, msg_2 ... の連番に置き換える（連番も台帳には件数としてしか出さない）。
//
// 取り出すもの:
//   results: すべての result イベント（最上位の分。parent_tool_use_id があるものは別に数える）の usage・modelUsage・total_cost_usd・num_turns・subtype
//   messages: assistant メッセージの usage を、parent_tool_use_id が null（親）か否か（子）で分けて合計する。
//             message.id の重複を除いた合計（dedup。最初に現れた分を使う）と、除かない合計（raw）の 2 通り。重複の件数も出す。
//   checks（17 節の決定。一致の判定は入力側 = input_tokens・cache_creation_input_tokens・cache_read_input_tokens だけ）:
//     (i)   最後の result.usage と、親のメッセージの合計
//     (ii)  最後の result.usage と、親＋子の合計
//     (iii) modelUsage のトークン数（全モデルの合計）と、親＋子の合計（参考に親だけとも比べる）
//     (iv)  total_cost_usd と、modelUsage の costUSD の合計（相対 1e-6 の幅）
//     (v)   result が 2 個以上のとき、後のほうが前のほう以上か（累積か）
//     output: output_tokens は判定に使わない。メッセージごとの合計（仮の値）と result の値を並べて記録するだけ
//
// 使い方: node summarize-usage.mjs <出力ファイル | -> [標準エラーのファイル]
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildRedactor, isOwnAgentName, scanSecrets } from "./redact.mjs";

export const AGENT_TOOLS = new Set(["Agent", "Task"]);
export const COST_REL_TOL = 1e-6;
export const COST_ABS_TOL = 1e-9;
export const INPUT_FIELDS = ["input", "cacheCreation", "cacheRead"];
export const ERROR_PATTERNS = {
  loginPrompt: /not logged in|please (?:run \/login|log ?in|sign ?in)|invalid api key|authentication_error|failed to authenticate|login required/i,
  budget: /max[_ -]?budget/i,
};
export function classifyText(text) {
  return Object.fromEntries(Object.entries(ERROR_PATTERNS).map(([k, re]) => [k, re.test(String(text))]));
}

const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;
const safeTool = (n) => (typeof n === "string" && TOOL_NAME.test(n) ? n : "<other>");
const MODEL_NAME = /^(?:claude-)?[a-z0-9][a-z0-9.-]{0,60}(?:\[[0-9a-z]{1,6}\])?$/i;
const safeModel = (m) => (typeof m === "string" && MODEL_NAME.test(m) ? m : "<other>");
const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const num = (x) => (typeof x === "number" && Number.isFinite(x) ? x : null);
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

// API の usage（snake_case）を、この道具の形にする。無ければ null
export function normUsage(u) {
  if (!isObj(u)) return null;
  const r = { input: num(u.input_tokens), cacheCreation: num(u.cache_creation_input_tokens), cacheRead: num(u.cache_read_input_tokens), output: num(u.output_tokens) };
  return Object.values(r).every((v) => v === null) ? null : r;
}
// modelUsage の 1 モデル分（camelCase）
function normModelUsage(m) {
  if (!isObj(m)) return null;
  return { input: num(m.inputTokens), cacheCreation: num(m.cacheCreationInputTokens), cacheRead: num(m.cacheReadInputTokens), output: num(m.outputTokens), costUsd: num(m.costUSD) };
}
const zero = () => ({ input: 0, cacheCreation: 0, cacheRead: 0, output: 0 });
function addTo(sum, u) {
  for (const k of [...INPUT_FIELDS, "output"]) sum[k] += u?.[k] ?? 0;
  return sum;
}
const add = (a, b) => addTo(addTo(zero(), a), b);
export const inputTotal = (u) => (u ? INPUT_FIELDS.reduce((n, k) => n + (u[k] ?? 0), 0) : null);

// 入力側の 3 つが、どちらも数で、すべて一致するか。差（a − b）も返す
export function compareInput(a, b) {
  if (!a || !b) return { match: null, diff: null };
  if (INPUT_FIELDS.some((k) => a[k] === null || b[k] === null || a[k] === undefined || b[k] === undefined)) return { match: null, diff: null };
  const diff = Object.fromEntries(INPUT_FIELDS.map((k) => [k, a[k] - b[k]]));
  return { match: INPUT_FIELDS.every((k) => diff[k] === 0), diff };
}
export function costClose(a, b) {
  if (a === null || b === null) return null;
  return Math.abs(a - b) <= Math.max(COST_ABS_TOL, COST_REL_TOL * Math.max(Math.abs(a), Math.abs(b)));
}

// 出力の文字列を、イベントの配列にする。format: "stream-json" | "json" | "auto"
//   json のとき: 全体が 1 つの JSON（オブジェクト = result だけ、配列 = すべてのイベント）として読めればそれを使い、読めなければ行ごとに読む
export function parseOutput(text, { format = "auto" } = {}) {
  const t = String(text ?? "").trim();
  if (format !== "stream-json" && t) {
    try {
      const whole = JSON.parse(t);
      if (Array.isArray(whole)) return { format: "json-array", events: whole.filter(isObj), badLines: whole.filter((x) => !isObj(x)).length, nonJson: [] };
      if (isObj(whole) && (format === "json" || !t.includes("\n"))) return { format: whole.type === "result" ? "json-object" : "stream-json", events: [whole], badLines: 0, nonJson: [] };
    } catch {
      // 行ごとに読む
    }
  }
  const events = [];
  const nonJson = [];
  let badLines = 0;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (!line.trimStart().startsWith("{")) {
      nonJson.push(line);
      continue;
    }
    try {
      const o = JSON.parse(line);
      if (isObj(o)) events.push(o);
      else badLines += 1;
    } catch {
      badLines += 1;
    }
  }
  return { format: "stream-json", events, badLines, nonJson };
}

// tool_use をすべて取り出す（実行器の止める条件の検査が、終わった後にも使う）
export function toolUses(events) {
  const out = [];
  for (const e of events) {
    if (e.type !== "assistant") continue;
    for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
      if (c?.type === "tool_use") out.push({ id: c.id, name: c.name, input: c.input ?? {}, parent: e.parent_tool_use_id ?? null });
    }
  }
  return out;
}

function summarizeResult(res) {
  const pd = Array.isArray(res.permission_denials) ? res.permission_denials : null;
  const mu = isObj(res.modelUsage) ? res.modelUsage : null;
  const models = {};
  if (mu) for (const [k, v] of Object.entries(mu)) models[safeModel(k)] = normModelUsage(v);
  return {
    subtype: typeof res.subtype === "string" && /^[a-z_]{1,40}$/.test(res.subtype) ? res.subtype : "<other>",
    isError: res.is_error === true,
    numTurns: num(res.num_turns),
    terminalReason: typeof res.terminal_reason === "string" && /^[a-z_]{1,40}$/.test(res.terminal_reason) ? res.terminal_reason : null,
    costUsd: num(res.total_cost_usd),
    hasUsage: "usage" in res,
    usage: normUsage(res.usage),
    usageKeys: isObj(res.usage) ? Object.keys(res.usage).filter((k) => /^[a-z_]{1,40}$/.test(k)).sort() : [],
    hasModelUsage: mu !== null,
    modelUsage: mu ? models : null,
    modelUsageKeys: mu ? Object.keys(mu).map(safeModel).sort() : [],
    permissionDenials: pd === null ? null : { count: pd.length, tools: pd.map((d) => safeTool(d?.tool_name)) },
  };
}

function modelUsageTotals(r) {
  if (!r?.modelUsage) return null;
  const sum = { ...zero(), costUsd: 0 };
  const known = { input: true, cacheCreation: true, cacheRead: true, output: true, costUsd: true };
  for (const m of Object.values(r.modelUsage)) {
    for (const k of Object.keys(known)) {
      if (m?.[k] === null || m?.[k] === undefined) known[k] = false;
      else sum[k] += m[k];
    }
  }
  // 欄が欠けたモデルがあれば、その欄の合計は不明（null）にする（0 として足すと、一致の判定を誤るため）
  for (const k of Object.keys(known)) if (!known[k]) sum[k] = null;
  return sum;
}

export function summarizeUsage(text, { stderr = "", work = [], format = "auto" } = {}) {
  const redact = buildRedactor({ work });
  const parsed = parseOutput(text, { format });
  const { events } = parsed;
  const toolIds = new Map();
  const idOf = (id) => {
    if (typeof id !== "string") return null;
    if (!toolIds.has(id)) toolIds.set(id, letter(toolIds.size));
    return toolIds.get(id);
  };
  const s = {
    format: parsed.format, events: events.length, badLines: parsed.badLines, nonJsonLines: parsed.nonJson.length,
    init: null, initAgents: null,
    agentCalls: [], agentResults: [], children: { messages: 0, matched: 0, unmatched: 0 },
    tools: { parent: {}, child: {} },
    messages: null, results: [], result: null, nestedResults: 0,
    checks: null, stderrLines: 0, stderrHead: [], nonJsonHead: [], notices: {},
  };
  // init（最初の 1 件）
  const init = events.find((e) => e.type === "system" && e.subtype === "init");
  if (init) {
    const tools = Array.isArray(init.tools) ? init.tools.filter((n) => typeof n === "string") : [];
    s.init = {
      model: typeof init.model === "string" ? safeModel(init.model) : null,
      version: typeof init.claude_code_version === "string" && /^[0-9][0-9a-z.-]{0,30}$/i.test(init.claude_code_version) ? init.claude_code_version : null,
      permissionMode: typeof init.permissionMode === "string" && /^[A-Za-z]{1,30}$/.test(init.permissionMode) ? init.permissionMode : null,
      toolsHas: Object.fromEntries(["Read", "Agent", "Task", "Bash", "PowerShell", "Write", "Edit"].map((n) => [n, tools.includes(n)])),
    };
    if (Array.isArray(init.agents)) {
      const names = init.agents.map((a) => (typeof a === "string" ? a : typeof a?.name === "string" ? a.name : ""));
      const own = names.filter((n) => isOwnAgentName(n)).sort();
      s.initAgents = { own, otherCount: names.length - own.length };
    }
  }
  // tool_use（親・子）と Agent の呼び出し
  const agentIds = new Set();
  for (const t of toolUses(events)) {
    const name = safeTool(t.name);
    const side = t.parent ? "child" : "parent";
    s.tools[side][name] = (s.tools[side][name] ?? 0) + 1;
    if (!t.parent && AGENT_TOOLS.has(name)) {
      agentIds.add(t.id);
      const st = t.input?.subagent_type;
      const rib = t.input?.run_in_background;
      s.agentCalls.push({ id: idOf(t.id), subagentType: typeof st === "string" ? (isOwnAgentName(st) ? st : "<other>") : null, runInBackground: typeof rib === "boolean" ? rib : null });
    }
  }
  // Agent の tool_result（親に戻ったか、背景に回ったか）
  for (const e of events) {
    if (e.type !== "user" || e.parent_tool_use_id) continue;
    for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
      if (c?.type !== "tool_result" || !agentIds.has(c.tool_use_id)) continue;
      const body = contentText(c.content);
      s.agentResults.push({ id: idOf(c.tool_use_id), isError: c.is_error === true, looksAsync: /\b(async|background|launched)\b/i.test(body), bodyChars: body.length });
    }
  }
  // assistant メッセージの usage（親・子に分ける。message.id の重複を除いた版と、除かない版）
  const assistants = events.filter((e) => e.type === "assistant");
  if (assistants.length) {
    const side = () => ({ events: 0, uniqueIds: 0, duplicateEvents: 0, noId: 0, noUsage: 0, dupUsageDiffers: 0, sumRaw: zero(), sumDedup: zero(), models: new Set() });
    const m = { parent: side(), child: side() };
    const seen = new Map(); // message.id -> { side, usage }
    let crossSideIds = 0;
    for (const e of assistants) {
      const p = e.parent_tool_use_id;
      const k = p === null || p === undefined ? "parent" : "child";
      const t = m[k];
      t.events += 1;
      if (k === "child") {
        s.children.messages += 1;
        if (agentIds.has(p)) s.children.matched += 1;
        else s.children.unmatched += 1;
      }
      if (typeof e.message?.model === "string") t.models.add(safeModel(e.message.model));
      const u = normUsage(e.message?.usage);
      if (!u) t.noUsage += 1;
      addTo(t.sumRaw, u);
      const id = e.message?.id;
      if (typeof id !== "string" || !id) {
        t.noId += 1;
        addTo(t.sumDedup, u); // id が無いものは重複を判定できないので、そのまま数える（noId の件数で分かる）
        continue;
      }
      if (seen.has(id)) {
        t.duplicateEvents += 1;
        const first = seen.get(id);
        if (first.side !== k) crossSideIds += 1;
        if (compareInput(first.usage, u).match === false || (first.usage === null) !== (u === null)) t.dupUsageDiffers += 1;
        continue;
      }
      seen.set(id, { side: k, usage: u });
      t.uniqueIds += 1;
      addTo(t.sumDedup, u);
    }
    for (const k of ["parent", "child"]) m[k].models = [...m[k].models].sort();
    m.crossSideIds = crossSideIds;
    m.withUsage = { parent: m.parent.events - m.parent.noUsage, child: m.child.events - m.child.noUsage };
    s.messages = m;
  }
  // result（最上位のもの。最後のものを「最後の result」とする）
  for (const e of events) {
    if (e.type !== "result") continue;
    if (e.parent_tool_use_id) {
      s.nestedResults += 1;
      continue;
    }
    s.results.push(summarizeResult(e));
  }
  s.result = s.results.length ? s.results[s.results.length - 1] : null;
  // 突き合わせ
  s.checks = buildChecks(s);
  // stderr・JSON でない行（伏せ字にして先頭だけ）
  s.nonJsonHead = parsed.nonJson.slice(0, 3).map((l) => redact(l).slice(0, 200));
  const errLines = String(stderr).split(/\r?\n/).filter((l) => l.trim());
  s.stderrLines = errLines.length;
  s.stderrHead = errLines.slice(0, 3).map((l) => redact(l).slice(0, 200));
  s.notices = classifyText(parsed.nonJson.join("\n") + "\n" + String(stderr));
  // 念のため、出力全体に秘密情報・絶対パス・uuid の形が無いか調べる
  s.leakKinds = scanSecrets(JSON.stringify(s));
  return s;
}

export function buildChecks(s) {
  const r = s.result;
  const m = s.messages;
  const ru = r?.usage ?? null;
  const msgLevel = Boolean(m && m.withUsage.parent + m.withUsage.child > 0);
  const both = m ? { raw: add(m.parent.sumRaw, m.child.sumRaw), dedup: add(m.parent.sumDedup, m.child.sumDedup) } : null;
  const pair = (target, a) => (msgLevel && a ? { dedup: compareInput(target, a.dedup), raw: compareInput(target, a.raw) } : null);
  const mut = modelUsageTotals(r);
  const flat = (x) => (x ? { dedup: x.dedup.match, raw: x.raw.match, diffDedup: x.dedup.diff, diffRaw: x.raw.diff } : null);
  const c = {
    messageLevel: msgLevel,
    resultHasUsage: ru !== null,
    resultHasModelUsage: Boolean(r?.hasModelUsage),
    i: flat(pair(ru, m ? { raw: m.parent.sumRaw, dedup: m.parent.sumDedup } : null)),
    ii: flat(pair(ru, both)),
    iii: flat(pair(mut, both)),
    iiiParentOnly: flat(pair(mut, m ? { raw: m.parent.sumRaw, dedup: m.parent.sumDedup } : null)),
    iv: r ? { match: costClose(r.costUsd, mut?.costUsd ?? null), totalCostUsd: r.costUsd, modelUsageCostUsd: mut?.costUsd ?? null } : null,
    v: null,
    // 入力側の合計（参考）
    inputTotals: {
      result: inputTotal(ru),
      modelUsage: inputTotal(mut),
      parentDedup: m ? inputTotal(m.parent.sumDedup) : null,
      childDedup: m ? inputTotal(m.child.sumDedup) : null,
      parentRaw: m ? inputTotal(m.parent.sumRaw) : null,
      childRaw: m ? inputTotal(m.child.sumRaw) : null,
    },
    // output_tokens は判定に使わない（メッセージごとの値は仮の値）。並べて記録するだけ
    output: {
      result: ru?.output ?? null,
      modelUsage: mut?.output ?? null,
      parentDedup: m ? m.parent.sumDedup.output : null,
      parentRaw: m ? m.parent.sumRaw.output : null,
      childDedup: m ? m.child.sumDedup.output : null,
      childRaw: m ? m.child.sumRaw.output : null,
    },
    duplicates: m ? { parent: m.parent.duplicateEvents, child: m.child.duplicateEvents, crossSide: m.crossSideIds, usageDiffers: m.parent.dupUsageDiffers + m.child.dupUsageDiffers } : null,
  };
  // (v) result が 2 個以上: 後のほうが前のほう以上か（費用・入力側の各欄）
  if (s.results.length >= 2) {
    let costCum = true;
    let usageCum = true;
    for (let i = 1; i < s.results.length; i += 1) {
      const a = s.results[i - 1];
      const b = s.results[i];
      if (a.costUsd === null || b.costUsd === null) costCum = null;
      else if (costCum !== null && b.costUsd < a.costUsd) costCum = false;
      if (!a.usage || !b.usage) usageCum = null;
      else if (usageCum !== null && INPUT_FIELDS.some((k) => (b.usage[k] ?? 0) < (a.usage[k] ?? 0))) usageCum = false;
    }
    c.v = { count: s.results.length, costCumulative: costCum, usageCumulative: usageCum, lastIsMax: s.results.every((x) => (x.costUsd ?? 0) <= (r.costUsd ?? 0)) };
  } else c.v = { count: s.results.length, costCumulative: null, usageCumulative: null, lastIsMax: null };
  return c;
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  const [f, errFile] = process.argv.slice(2);
  if (!f) {
    console.log("使い方: node summarize-usage.mjs <出力ファイル | -> [標準エラーのファイル]");
    process.exit(2);
  }
  const text = f === "-" ? readFileSync(0, "utf8") : readFileSync(f, "utf8");
  const s = summarizeUsage(text, { stderr: errFile ? readFileSync(errFile, "utf8") : "" });
  console.log(JSON.stringify(s, null, 2));
  process.exit(s.leakKinds.length ? 1 : 0);
}
