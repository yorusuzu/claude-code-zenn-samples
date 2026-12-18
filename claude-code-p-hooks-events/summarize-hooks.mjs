// summarize-hooks.mjs
// 記事 21 の要約器（企画書 3.4 節の 1〜4）。入力は、claude -p の出力（stream-json の 1 行 1 JSON、または text）、標準エラー、
// 印のファイル（marks/events.tsv）の「プロセス終了の時点」と「終了後の待ちの後」の 2 つの中身、起動と終了の時刻。
// 記事 20 の samples/claude-code-p-usage-subagent/summarize-usage.mjs（同じ作者、MIT License）の一部（parseOutput・toolUses・result の要約）を
// 複製して、記事 21 用に書き直したもの（import で共有しない）。
//
// 出力に含めないもの: session_id・uuid・account・request id・絶対パス・メッセージの本文（モデルの文章）・ツール結果の本文・hook の出力の本文。
// tool_use の id は toolu_A, toolu_B ... の連番に置き換える。Read のファイル名は notes.txt・missing.txt のときだけ名前を残し、ほかは <other>。
//
// 取り出すもの:
//   marks:       印のファイルのイベント名ごとの件数、起動からの経過ミリ秒つきの順序、同じミリ秒の印の数、終了の時点の件数と、終了後に増えた件数
//   streamHooks: stream の system イベント（hook_started・hook_progress・hook_response）のイベント名ごとの件数、失敗（終了コード 0 以外）の件数、
//                出力（stdout・stderr・output）が空でない hook_response の件数
//   marksVsStream: イベント名ごとに、印の件数と hook_response の件数が合うか
//   tools・toolResults: ツールの呼び出し（親・子）、成功・失敗・許可の拒否の件数、Write の試行と実行、Agent の呼び出しと結果
//   result:      subtype・terminal_reason・費用（推定値）・permission_denials の件数、init の model・版
//
// 使い方: node summarize-hooks.mjs <出力ファイル> [印のファイル]
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildRedactor, isOwnAgentName, scanSecrets } from "./redact.mjs";

export const AGENT_TOOLS = new Set(["Agent", "Task"]);
export const ERROR_PATTERNS = {
  loginPrompt: /not logged in|please (?:run \/login|log ?in|sign ?in)|invalid api key|authentication_error|failed to authenticate|login required/i,
  budget: /max[_ -]?budget/i,
};
export function classifyText(text) {
  return Object.fromEntries(Object.entries(ERROR_PATTERNS).map(([k, re]) => [k, re.test(String(text))]));
}
// 公式の文書（2026-12-17）にあったイベント名。これ以外の名前は <other> にする
export const KNOWN_EVENTS = new Set([
  "Setup", "SessionStart", "UserPromptSubmit", "UserPromptExpansion", "PreSkillShellCommand", "PreToolUse", "PermissionRequest", "PermissionDenied",
  "PostToolUse", "PostToolUseFailure", "PostToolBatch", "Notification", "MessageDisplay", "SubagentStart", "SubagentStop", "TaskCreated",
  "TaskCompleted", "Stop", "StopFailure", "Interrupt", "TeammateIdle", "InstructionsLoaded", "ConfigChange", "CwdChanged", "DirectoryAdded",
  "FileChanged", "WorktreeCreate", "WorktreeRemove", "PreCompact", "PostCompact", "PreModelSwitch", "PostModelSwitch", "Elicitation",
  "ElicitationResult", "SessionEnd",
]);
const DENIED_TEXT = /permission|haven't granted|not granted|not allowed|denied/i;

const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;
const safeTool = (n) => (typeof n === "string" && TOOL_NAME.test(n) ? n : "<other>");
const MODEL_NAME = /^(?:claude-)?[a-z0-9][a-z0-9.-]{0,60}(?:\[[0-9a-z]{1,6}\])?$/i;
const safeModel = (m) => (typeof m === "string" && MODEL_NAME.test(m) ? m : "<other>");
const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const num = (x) => (typeof x === "number" && Number.isFinite(x) ? x : null);
const contentText = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((x) => (x?.type === "text" ? x.text : "")).join(" ") : "");
const inc = (o, k, n = 1) => {
  o[k] = (o[k] ?? 0) + n;
  return o;
};
const letter = (n) => {
  let s = "";
  let i = n;
  do {
    s = String.fromCharCode(65 + (i % 26)) + s;
    i = Math.floor(i / 26) - 1;
  } while (i >= 0);
  return `toolu_${s}`;
};
const KNOWN_FILES = new Set(["notes.txt", "missing.txt", "out.txt"]);
const fileLabel = (p) => {
  if (typeof p !== "string") return "<none>";
  const b = p.split(/[\\/]/).pop();
  return KNOWN_FILES.has(b) ? b : "<other>";
};

// 出力の文字列を、イベントの配列にする（stream-json）。text のときは JSON でない行として数えるだけ
export function parseOutput(text, { format = "stream-json" } = {}) {
  const events = [];
  const nonJson = [];
  let badLines = 0;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (format === "text" || !line.trimStart().startsWith("{")) {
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
  return { format, events, badLines, nonJson };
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
// tool_result をすべて取り出す（本文は判定にだけ使い、返り値には入れない）
export function toolResults(events) {
  const out = [];
  for (const e of events) {
    if (e.type !== "user") continue;
    for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
      if (c?.type !== "tool_result") continue;
      const body = contentText(c.content);
      out.push({ toolUseId: c.tool_use_id, isError: c.is_error === true, denied: c.is_error === true && DENIED_TEXT.test(body), looksAsync: /\b(async|background|launched)\b/i.test(body), parent: e.parent_tool_use_id ?? null, bodyChars: body.length });
    }
  }
  return out;
}

// hook のイベント（stream の system イベント）のイベント名。版で欄の名前が違いうるので、いくつかの欄を見る
export function hookEventName(e) {
  const raw = e.hook_event ?? e.hook_event_name ?? e.event ?? (typeof e.hook_name === "string" ? e.hook_name.split(":")[0] : undefined);
  if (raw === undefined || raw === null) return "<none>";
  return typeof raw === "string" && KNOWN_EVENTS.has(raw) ? raw : "<other>";
}
export const isHookSystemEvent = (e) => e?.type === "system" && typeof e.subtype === "string" && /^hook_[a-z_]{1,30}$/.test(e.subtype);
function hookFailed(e) {
  if (typeof e.exit_code === "number") return e.exit_code !== 0;
  if (typeof e.outcome === "string") return /^(error|failed|failure|blocked|cancelled|timeout|timed_out)$/i.test(e.outcome);
  return false;
}
const nonEmpty = (x) => (typeof x === "string" ? x.trim().length > 0 : x !== undefined && x !== null && !(Array.isArray(x) && x.length === 0) && !(isObj(x) && Object.keys(x).length === 0));

// 印のファイル（1 行 = イベント名 TAB エポックからのミリ秒）を読む。startedMs からの経過ミリ秒に直す
export function parseMarks(text, startedMs = 0) {
  const rows = [];
  let bad = 0;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (!line) continue;
    const m = /^([A-Za-z]{1,32})\t(\d{10,16})$/.exec(line);
    if (!m) {
      bad += 1;
      continue;
    }
    const name = KNOWN_EVENTS.has(m[1]) ? m[1] : m[1] === "Other" ? "Other" : "<other>";
    rows.push({ e: name, ms: Number(m[2]) - startedMs });
  }
  return { rows, bad };
}
function countBy(rows) {
  const o = {};
  for (const r of rows) inc(o, r.e);
  return o;
}

// stdout: 標準出力。marksAtExit: プロセス終了の時点の印のファイル。marksAfter: 終了後の待ちの後の印のファイル
// startedMs・endedMs: 起動と終了の時刻（エポックのミリ秒）。watchMs: 終了後の待ちの長さ
export function summarizeHooks({ stdout = "", stderr = "", marksAtExit = "", marksAfter = null, startedMs = 0, endedMs = null, watchMs = null, format = "stream-json", work = [] } = {}) {
  const redact = buildRedactor({ work });
  const parsed = parseOutput(stdout, { format });
  const { events } = parsed;
  const toolIds = new Map();
  const idOf = (id) => {
    if (typeof id !== "string") return null;
    if (!toolIds.has(id)) toolIds.set(id, letter(toolIds.size));
    return toolIds.get(id);
  };
  const s = {
    format, events: events.length, badLines: parsed.badLines, nonJsonLines: parsed.nonJson.length,
    textChars: format === "text" ? parsed.nonJson.join("\n").length : null,
    init: null, initAgents: null,
    tools: { parent: {}, child: {} },
    toolResults: { ok: 0, error: 0, denied: 0, failedNotDenied: 0, unmatched: 0 },
    reads: { order: [], ok: 0, error: 0 },
    writes: { attempts: 0, denied: 0, executed: 0, errorNotDenied: 0, noResult: 0 },
    agentCalls: [], agentResults: [],
    result: null, results: 0,
    streamHooks: null, marks: null, marksVsStream: null, exitMs: endedMs === null ? null : endedMs - startedMs,
    stderrLines: 0, stderrHead: [], nonJsonHead: [], notices: {},
  };
  // init
  const init = events.find((e) => e.type === "system" && e.subtype === "init");
  if (init) {
    s.init = {
      model: typeof init.model === "string" ? safeModel(init.model) : null,
      version: typeof init.claude_code_version === "string" && /^[0-9][0-9a-z.-]{0,30}$/i.test(init.claude_code_version) ? init.claude_code_version : null,
      permissionMode: typeof init.permissionMode === "string" && /^[A-Za-z]{1,30}$/.test(init.permissionMode) ? init.permissionMode : null,
    };
    if (Array.isArray(init.agents)) {
      const names = init.agents.map((a) => (typeof a === "string" ? a : typeof a?.name === "string" ? a.name : ""));
      const own = names.filter((n) => isOwnAgentName(n)).sort();
      s.initAgents = { own, otherCount: names.length - own.length };
    }
  }
  // ツールの呼び出しと結果
  const uses = toolUses(events);
  const byId = new Map(uses.map((u) => [u.id, u]));
  for (const u of uses) {
    const name = safeTool(u.name);
    inc(s.tools[u.parent ? "child" : "parent"], name);
    if (name === "Read") s.reads.order.push(fileLabel(u.input?.file_path));
    if (name === "Write") s.writes.attempts += 1;
    if (!u.parent && AGENT_TOOLS.has(name)) {
      const st = u.input?.subagent_type;
      const rib = u.input?.run_in_background;
      s.agentCalls.push({ id: idOf(u.id), subagentType: typeof st === "string" ? (isOwnAgentName(st) ? st : "<other>") : null, runInBackground: typeof rib === "boolean" ? rib : null });
    }
  }
  const seenResult = new Set();
  for (const r of toolResults(events)) {
    const u = byId.get(r.toolUseId);
    if (!u) {
      s.toolResults.unmatched += 1;
      continue;
    }
    seenResult.add(r.toolUseId);
    if (!r.isError) s.toolResults.ok += 1;
    else {
      s.toolResults.error += 1;
      if (r.denied) s.toolResults.denied += 1;
      else s.toolResults.failedNotDenied += 1;
    }
    const name = safeTool(u.name);
    if (name === "Read") s.reads[r.isError ? "error" : "ok"] += 1;
    if (name === "Write") {
      if (!r.isError) s.writes.executed += 1;
      else if (r.denied) s.writes.denied += 1;
      else s.writes.errorNotDenied += 1;
    }
    if (!u.parent && AGENT_TOOLS.has(name)) s.agentResults.push({ id: idOf(u.id), isError: r.isError, looksAsync: r.looksAsync });
  }
  s.writes.noResult = uses.filter((u) => u.name === "Write" && !seenResult.has(u.id)).length;
  // result（最上位の最後のもの）
  const results = events.filter((e) => e.type === "result" && !e.parent_tool_use_id);
  s.results = results.length;
  const res = results.at(-1);
  if (res) {
    const pd = Array.isArray(res.permission_denials) ? res.permission_denials : null;
    const mu = isObj(res.modelUsage) ? res.modelUsage : null;
    s.result = {
      subtype: typeof res.subtype === "string" && /^[a-z_]{1,40}$/.test(res.subtype) ? res.subtype : "<other>",
      isError: res.is_error === true,
      numTurns: num(res.num_turns),
      terminalReason: typeof res.terminal_reason === "string" && /^[a-z_]{1,40}$/.test(res.terminal_reason) ? res.terminal_reason : null,
      costUsd: num(res.total_cost_usd),
      modelUsageKeys: mu ? Object.keys(mu).map(safeModel).sort() : [],
      permissionDenials: pd === null ? null : { count: pd.length, tools: pd.map((d) => safeTool(d?.tool_name)) },
    };
  }
  // stream の hook のイベント
  if (format === "stream-json") {
    const h = { started: {}, response: {}, progress: {}, otherSubtypes: {}, failures: 0, failuresByEvent: {}, responsesWithOutput: 0, total: 0 };
    for (const e of events) {
      if (!isHookSystemEvent(e)) continue;
      h.total += 1;
      const name = hookEventName(e);
      if (e.subtype === "hook_started") inc(h.started, name);
      else if (e.subtype === "hook_response") {
        inc(h.response, name);
        if (hookFailed(e)) {
          h.failures += 1;
          inc(h.failuresByEvent, name);
        }
        if (nonEmpty(e.stdout) || nonEmpty(e.stderr) || nonEmpty(e.output)) h.responsesWithOutput += 1;
      } else if (e.subtype === "hook_progress") inc(h.progress, name);
      else inc(h.otherSubtypes, e.subtype);
    }
    s.streamHooks = h;
  }
  // 印のファイル
  const at = parseMarks(marksAtExit, startedMs);
  const after = marksAfter === null ? at : parseMarks(marksAfter, startedMs);
  const rows = after.rows;
  const ordered = rows.map((r, i) => ({ ...r, i })).sort((a, b) => a.ms - b.ms || a.i - b.i);
  let ties = 0;
  for (let i = 1; i < ordered.length; i += 1) if (ordered[i].ms === ordered[i - 1].ms) ties += 1;
  const byEventAt = countBy(at.rows);
  const byEvent = countBy(rows);
  const lateByEvent = {};
  for (const [k, v] of Object.entries(byEvent)) if (v > (byEventAt[k] ?? 0)) lateByEvent[k] = v - (byEventAt[k] ?? 0);
  const lastMs = ordered.length ? ordered.at(-1).ms : null;
  const exitMs = s.exitMs;
  s.marks = {
    total: rows.length, badLines: after.bad, byEvent, atExit: at.rows.length, late: rows.length - at.rows.length, lateByEvent,
    order: ordered.slice(0, 200).map((r) => ({ e: r.e, ms: r.ms })), orderTruncated: ordered.length > 200,
    ties, firstMs: ordered.length ? ordered[0].ms : null, lastMs,
    lastMarkAfterExit: lastMs !== null && exitMs !== null ? lastMs > exitMs : null,
    sessionEndFromExitMs: exitMs === null ? [] : ordered.filter((r) => r.e === "SessionEnd").map((r) => r.ms - exitMs),
    fileOrderMatchesTime: rows.every((r, i) => i === 0 || r.ms >= rows[i - 1].ms),
    watchMs,
  };
  // 印と stream の突き合わせ（stream-json で、hook のイベントが 1 件以上あるときだけ）
  if (s.streamHooks && s.streamHooks.total > 0) {
    const names = [...new Set([...Object.keys(byEvent), ...Object.keys(s.streamHooks.response)])].filter((n) => KNOWN_EVENTS.has(n)).sort();
    const match = [];
    const mismatch = [];
    for (const n of names) {
      const a = byEvent[n] ?? 0;
      const b = s.streamHooks.response[n] ?? 0;
      if (a === b) match.push(n);
      else mismatch.push({ e: n, marks: a, response: b });
    }
    s.marksVsStream = { compared: true, match, mismatch };
  } else s.marksVsStream = { compared: false, match: [], mismatch: [] };
  // stderr・JSON でない行（伏せ字にして先頭だけ。text の形式のときは本文なので残さない）
  s.nonJsonHead = format === "text" ? [] : parsed.nonJson.slice(0, 3).map((l) => redact(l).slice(0, 200));
  const errLines = String(stderr).split(/\r?\n/).filter((l) => l.trim());
  s.stderrLines = errLines.length;
  s.stderrHead = errLines.slice(0, 3).map((l) => redact(l).slice(0, 200));
  s.notices = classifyText(parsed.nonJson.join("\n") + "\n" + String(stderr));
  s.leakKinds = scanSecrets(JSON.stringify(s));
  return s;
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  const [f, marksFile] = process.argv.slice(2);
  if (!f) {
    console.log("使い方: node summarize-hooks.mjs <出力ファイル> [印のファイル]");
    process.exit(2);
  }
  const marks = marksFile ? readFileSync(marksFile, "utf8") : "";
  const first = /^[A-Za-z]{1,32}\t(\d{10,16})$/m.exec(marks);
  const s = summarizeHooks({ stdout: readFileSync(f, "utf8"), marksAtExit: marks, startedMs: first ? Number(first[1]) : 0 });
  console.log(JSON.stringify(s, null, 2));
  process.exit(s.leakKinds.length ? 1 : 0);
}
