// classify-hooks.mjs
// 結果の分類（企画書 3.4 節）を機械的に出す。入力は要約器の出力（summarize-hooks.mjs）と、実行器の記録。記事 21 のために書いたもの（作者 yorusuzu、MIT License）。
//
// 起動ごと:
//   invalid（無効）  測定の失敗。止める条件・子の終了・時間切れ、result が無い（stream-json）、subtype が success でない（予算の上限など）、
//                   SessionStart の印が 0（設定が無視された疑い）、hook の実行の失敗、H3 でサブエージェントが呼ばれない・背景に回った・結果が戻らない、
//                   H2 で Write を試みなかった・Write が実行された、H2 以外で許可の拒否、text の形式で終了コードが 0 以外
//   valid（有効）
// イベントごと（登録した 19 個。予備 L8 の絞り込みでは、登録しなかったものは NR）:
//   F    発火した。印のファイルに 1 件以上
//   N-t  トリガーあり・発火なし。このケースのトリガー定義表にあり、その条件が出力で確かめられたのに 0 件（SessionStart の印があること）
//   N-u  未測定。条件を与えていない、または与えたはずの条件が出力で確かめられなかった（notes に trigger-not-observed:<名前>）
//   NR   登録していない
// N-t は「この条件では発火しなかった」であって「-p では発火しない」ではない（記事でも一般化しない）。
import { HOOK_EVENTS, SUBAGENT, ALL_HOOK_EVENTS } from "./fixtures.mjs";

// ---- トリガー定義表（企画書 3.1 節と 14・15 節から builder が埋めた案。PM が実測の前に確認する） ----
// どのケースで、どのイベントの「条件を与えた」とみなすか。H0t は H0、H2b は H2 の表を使う
const BASE = ["SessionStart", "UserPromptSubmit", "InstructionsLoaded", "Stop", "SessionEnd"];
export const TRIGGERS = {
  H0: [...BASE],
  H1: [...BASE, "PreToolUse", "PostToolUse", "PostToolUseFailure", "PostToolBatch"],
  H2: [...BASE, "PreToolUse", "PermissionRequest"],
  H3: [...BASE, "PreToolUse", "PostToolUse", "PostToolBatch", "SubagentStart", "SubagentStop"],
};
// 条件が実際に与えられたかを、出力から確かめる関数（true = 確かめられた、false = 確かめられなかった、null = この形式では見えない）
//   BASE のイベントは、起動して応答が返れば与えたとみなす（InstructionsLoaded は使い捨てフォルダに CLAUDE.md を置いている）
const toolsCalled = (s) => Object.values(s.tools.parent).reduce((a, b) => a + b, 0) + Object.values(s.tools.child).reduce((a, b) => a + b, 0);
export const EVIDENCE = {
  PreToolUse: (s) => (s.format === "text" ? null : toolsCalled(s) > 0),
  PostToolUse: (s) => (s.format === "text" ? null : s.toolResults.ok > 0),
  PostToolUseFailure: (s) => (s.format === "text" ? null : s.toolResults.failedNotDenied > 0),
  PostToolBatch: (s) => (s.format === "text" ? null : s.toolResults.ok + s.toolResults.failedNotDenied > 0),
  PermissionRequest: (s) => (s.format === "text" ? null : s.writes.attempts > 0),
  SubagentStart: (s) => (s.format === "text" ? null : s.agentCalls.length > 0),
  SubagentStop: (s) => (s.format === "text" ? null : s.agentResults.some((a) => !a.isError && !a.looksAsync)),
};

// caseDef: fixtures.mjs の CASES の 1 つ。summary: summarizeHooks の返り値。run: { stopped, killed, timedOut, exitCode, writeExecuted }
// registered: 登録したイベント（既定は 19 個）
export function classifyHooks({ caseDef, summary, run = {}, registered = HOOK_EVENTS }) {
  const reasons = [];
  const notes = [];
  const s = summary;
  if (run.stopped) reasons.push("stopped");
  if (run.timedOut) reasons.push("timed-out");
  if (run.killed && !run.stopped) reasons.push("killed");
  if (run.writeExecuted) reasons.push("write-executed");
  if (!s) return { cls: "invalid", reasons: [...reasons, "no-summary"], notes, events: {} };
  const stream = s.format === "stream-json";
  const r = s.result;
  if (stream) {
    if (!r) reasons.push("no-result");
    if (r && r.subtype !== "success") reasons.push(`subtype-${r.subtype}`);
    if (r && r.isError) reasons.push("result-is-error");
  } else if (run.exitCode !== 0 && run.exitCode !== undefined) reasons.push("exit-nonzero");
  if ((s.marks?.byEvent?.SessionStart ?? 0) === 0) reasons.push("no-sessionstart-mark");
  if ((s.streamHooks?.failures ?? 0) > 0) reasons.push("hook-failed");
  if (stream) {
    const kind = caseDef.kind;
    if (kind === "H3") {
      if (s.agentCalls.length === 0) reasons.push("agent-not-called");
      if (s.agentCalls.some((a) => a.runInBackground === true)) reasons.push("agent-run-in-background");
      if (s.agentCalls.some((a) => a.subagentType !== null && a.subagentType !== SUBAGENT)) reasons.push("agent-other-type");
      const returned = s.agentResults.filter((a) => !a.isError && !a.looksAsync).length;
      if (s.agentCalls.length > 0 && returned < s.agentCalls.length) reasons.push("agent-result-not-returned");
      if (s.agentCalls.length > 1) notes.push(`agent-calls-${s.agentCalls.length}`);
    }
    if (kind === "H2") {
      if (s.writes.attempts === 0) reasons.push("write-not-attempted");
      if (s.writes.executed > 0) reasons.push("write-executed");
      if (s.writes.attempts > 1) notes.push(`write-attempts-${s.writes.attempts}`);
    } else if ((r?.permissionDenials?.count ?? 0) > 0) reasons.push("permission-denied");
    if (kind === "H1") {
      const ord = s.reads.order.join(",");
      if (ord !== "notes.txt,missing.txt") notes.push(`read-order-${ord || "none"}`);
    }
    if (kind === "H0" && toolsCalled(s) > 0) notes.push("tool-used-in-H0");
  }
  // イベントごとの分類（無効の起動でも、調べるために出す。結果として使うのは有効の起動だけ）
  const trig = TRIGGERS[caseDef.kind] ?? [];
  const sessionStartSeen = (s.marks?.byEvent?.SessionStart ?? 0) > 0;
  const events = {};
  for (const ev of HOOK_EVENTS) {
    const count = s.marks?.byEvent?.[ev] ?? 0;
    if (!registered.includes(ev)) {
      events[ev] = { cls: "NR", count };
      if (count > 0) notes.push(`mark-for-unregistered:${ev}`);
      continue;
    }
    if (count > 0) {
      events[ev] = { cls: "F", count };
      continue;
    }
    if (!trig.includes(ev)) {
      events[ev] = { cls: "N-u", count };
      continue;
    }
    const given = EVIDENCE[ev] ? EVIDENCE[ev](s) : true;
    if (given === true && sessionStartSeen) events[ev] = { cls: "N-t", count };
    else {
      events[ev] = { cls: "N-u", count };
      if (given !== true) notes.push(`trigger-not-observed:${ev}`);
    }
  }
  // 登録していない名前・不明な名前の印
  for (const k of Object.keys(s.marks?.byEvent ?? {})) if (!HOOK_EVENTS.includes(k)) notes.push(`mark-other-name:${ALL_HOOK_EVENTS.includes(k) ? k : "<other>"}`);
  // 観察のメモ
  if (s.marksVsStream?.compared) for (const m of s.marksVsStream.mismatch) notes.push(`stream-vs-marks:${m.e}:${m.marks}-${m.response}`);
  else if (stream) notes.push("no-hook-events-in-stream");
  if ((s.streamHooks?.responsesWithOutput ?? 0) > 0) notes.push(`hook-responses-with-output-${s.streamHooks.responsesWithOutput}`);
  if ((s.marks?.late ?? 0) > 0) notes.push(`late-marks-${s.marks.late}`);
  if (s.marks?.lastMarkAfterExit) notes.push("last-mark-after-exit");
  if ((s.marks?.ties ?? 0) > 0) notes.push(`same-ms-marks-${s.marks.ties}`);
  if ((s.marks?.badLines ?? 0) > 0) notes.push(`bad-mark-lines-${s.marks.badLines}`);
  const uniq = [...new Set(reasons)];
  return { cls: uniq.length ? "invalid" : "valid", reasons: uniq, notes, events };
}

// 台帳の起動の記録から、イベント × 起動の表を作る（--summary と記事の表の下書き用）。無効の起動は「無効」
export function matrix(launches) {
  const cols = launches.map((e) => ({ label: e.label, cls: e.classification?.cls ?? "—", events: e.classification?.events ?? {} }));
  const rows = HOOK_EVENTS.map((ev) => [ev, ...cols.map((c) => (c.cls !== "valid" ? "無効" : c.events[ev] ? (c.events[ev].cls === "F" ? `F(${c.events[ev].count})` : c.events[ev].cls) : "—"))]);
  return { header: ["イベント", ...cols.map((c) => c.label)], rows };
}

export const CLASS_NAMES = {
  F: "発火した（印のファイルに 1 件以上）",
  "N-t": "この条件では発火しなかった（条件を与え、出力で確かめた）",
  "N-u": "未測定（条件を与えていない、または確かめられなかった）",
  NR: "登録していない",
  valid: "有効",
  invalid: "無効（測定の失敗）",
};
