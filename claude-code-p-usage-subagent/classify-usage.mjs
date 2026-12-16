// classify-usage.mjs
// 結果の分類（企画書 4.4 節を、17 節の決定に合わせて直したもの）を機械的に出す。入力は要約器の出力（summarize-usage.mjs）と、実行器の記録。
//
//   B       基準一致（U0: サブエージェントなし）。(i) 最後の result.usage と親のメッセージの合計が、入力側で一致した
//   S-1     usage は親だけ。(i) 一致、(ii) 不一致（子の分だけ足りない）
//   S-2     usage は全部入り。(ii) 一致
//   S-3     突き合わせが成り立たない。result に usage が無い、メッセージ単位の usage が取れない、子のメッセージ・usage が見えない、
//           または (i)(ii) が重複除去の有無のどちらでも一致しない
//   J       形だけ（--output-format json の単一の JSON。メッセージが無いので (i)(ii) は出せない。フィールドの有無を記録する）
//   invalid 測定の失敗（止める条件・子の終了・時間切れ、result が無い、subtype が success でない（予算の上限など）、許可の拒否、
//           サブエージェントの呼ぶケースで Agent が呼ばれない・背景に回った・結果が親に戻らない、U0 で Agent が呼ばれた）
//
// 一致の判定は入力側（input・cache_creation・cache_read）だけ。output_tokens は判定に使わない（メッセージごとの値は仮の値のため）。
// どちらの合計で判定したか（basis）: message.id の重複を除いた合計（dedup。公式の文書の数え方）を先に見て、だめなら除かない合計（raw）を見る。
// (iii)(iv) は分類の条件にせず、notes に「子を含む／含まない」「一致／不一致」を出す。

// caseDef: { subagent, format, expectedAgentCalls }
// summary: summarizeUsage の返り値
// run: { stopped, killed, timedOut, exitCode }
export function classifyUsage({ caseDef, summary, run = {} }) {
  const reasons = [];
  const notes = [];
  const s = summary;
  const c = s?.checks;
  if (run.stopped) reasons.push("stopped");
  if (run.timedOut) reasons.push("timed-out");
  if (run.killed && !run.stopped) reasons.push("killed");
  if (!s) reasons.push("no-summary");
  const r = s?.result ?? null;
  if (s && !r) reasons.push("no-result");
  if (r && r.subtype !== "success") reasons.push(`subtype-${r.subtype}`);
  if (r && r.isError) reasons.push("result-is-error");
  if ((r?.permissionDenials?.count ?? 0) > 0) reasons.push("permission-denied");
  const jsonObject = s?.format === "json-object";
  if (s && !jsonObject) {
    if (caseDef.subagent) {
      if (s.agentCalls.length === 0) reasons.push("agent-not-called");
      if (s.agentCalls.some((a) => a.runInBackground === true)) reasons.push("agent-run-in-background");
      if (s.agentCalls.some((a) => a.subagentType !== null && a.subagentType !== "zz-a20-reader")) reasons.push("agent-other-type");
      const returned = s.agentResults.filter((a) => !a.isError && !a.looksAsync).length;
      if (s.agentCalls.length > 0 && returned < s.agentCalls.length) reasons.push("agent-result-not-returned");
      if (s.agentCalls.length > 0 && s.agentCalls.length !== caseDef.expectedAgentCalls) notes.push(`agent-calls-${s.agentCalls.length}-expected-${caseDef.expectedAgentCalls}`);
    } else {
      if (s.agentCalls.length > 0) reasons.push("agent-called-in-baseline");
      if ((s.tools.parent.Read ?? 0) === 0) notes.push("parent-did-not-read");
    }
  }
  if (reasons.length) return { cls: "invalid", basis: null, reasons, notes };

  // ---- 形だけ（json の単一の JSON） ----
  if (jsonObject) {
    notes.push(`has-usage-${r.usage !== null}`, `has-modelUsage-${r.hasModelUsage}`, `has-total_cost_usd-${r.costUsd !== null}`);
    if (c?.iv?.match !== null && c?.iv?.match !== undefined) notes.push(`iv-${c.iv.match ? "match" : "mismatch"}`);
    // modelUsage の入力側の合計が usage より大きければ、modelUsage に親のループの外（子）の分が入っている可能性（観察として出すだけ）
    if (c?.inputTotals.result !== null && c?.inputTotals.modelUsage !== null) notes.push(c.inputTotals.modelUsage > c.inputTotals.result ? "modelUsage-input-gt-usage" : c.inputTotals.modelUsage === c.inputTotals.result ? "modelUsage-input-eq-usage" : "modelUsage-input-lt-usage");
    return { cls: "J", basis: null, reasons, notes };
  }

  // ---- 突き合わせが成り立つか ----
  const s3 = [];
  if (!c?.resultHasUsage) s3.push("result-usage-missing");
  if (!c?.messageLevel) s3.push("message-usage-missing");
  if (caseDef.subagent && c?.messageLevel) {
    const m = s.messages;
    if (m.child.events === 0) s3.push("child-messages-missing");
    else if (m.withUsage.child === 0) s3.push("child-usage-missing");
    else if ((c.inputTotals.childDedup ?? 0) === 0) s3.push("child-usage-zero");
  }
  if (s3.length) return { cls: "S-3", basis: null, reasons: s3, notes: addNotes(notes, c, caseDef) };

  let cls = null;
  let basis = null;
  if (!caseDef.subagent) {
    for (const b of ["dedup", "raw"]) {
      if (cls === null && c.i?.[b] === true) [cls, basis] = ["B", b];
    }
  } else {
    for (const b of ["dedup", "raw"]) {
      if (cls !== null) break;
      if (c.ii?.[b] === true) [cls, basis] = ["S-2", b];
      else if (c.i?.[b] === true) [cls, basis] = ["S-1", b];
    }
  }
  if (cls === null) return { cls: "S-3", basis: null, reasons: ["i-and-ii-mismatch"], notes: addNotes(notes, c, caseDef) };
  return { cls, basis, reasons, notes: addNotes(notes, c, caseDef, basis) };
}

function addNotes(notes, c, caseDef, basis = "dedup") {
  const out = [...notes];
  if (!c) return out;
  const b = basis ?? "dedup";
  if (c.iii?.[b] === true) out.push(caseDef.subagent ? "iii-modelUsage-equals-parent-plus-child" : "iii-modelUsage-equals-messages");
  else if (c.iiiParentOnly?.[b] === true) out.push("iii-modelUsage-equals-parent-only");
  else if (c.iii) out.push("iii-modelUsage-matches-neither");
  if (c.iv?.match === true) out.push("iv-cost-equals-modelUsage-sum");
  else if (c.iv?.match === false) out.push("iv-cost-differs-from-modelUsage-sum");
  if (c.duplicates && c.duplicates.parent + c.duplicates.child > 0) out.push(`duplicate-message-ids-${c.duplicates.parent + c.duplicates.child}`);
  if (c.duplicates?.usageDiffers) out.push(`duplicate-ids-with-different-usage-${c.duplicates.usageDiffers}`);
  if (c.v?.count >= 2) out.push(`results-${c.v.count}-cost-cumulative-${c.v.costCumulative}-usage-cumulative-${c.v.usageCumulative}`);
  return out;
}

export const CLASS_NAMES = {
  B: "基準一致（usage と親のメッセージの合計が一致）",
  "S-1": "usage は親だけ（子の分が入っていない）",
  "S-2": "usage は全部入り（子の分も入っている）",
  "S-3": "突き合わせが成り立たない",
  J: "形だけ（json の単一の JSON）",
  invalid: "無効（測定の失敗）",
};
