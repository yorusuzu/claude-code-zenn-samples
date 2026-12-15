// classify-outcome.mjs
// 結果の分類（企画書 4.3 節）を機械的に出す。入力は要約器の出力（summarize-stream.mjs）と、実行器が測った終了時刻・観察窓の記録。
//   R-A 待った           終了コード 0 で、完了マーカー（k1-done.txt）が claude の終了より前に書かれていた
//   R-B 先に終わり、完了せず 終了コード 0 で終了し、観察窓の間も k1-done.txt ができない
//   R-C 先に終わり、あとで完了 終了コード 0 で終了し、そのあと（観察窓の間）に k1-done.txt ができた
//   R-D 背景に移らなかった  背景に移るはずの設定（BASH_DEFAULT_TIMEOUT_MS < コマンドの秒数）なのに、tool_result が「移った」と言わず、コマンドの長さで戻った
//   invalid（無効）        測定の失敗: 止める条件に当たった、モデルが timeout を指定した、Bash が呼ばれなかった、許可の拒否、
//                          result の subtype が予算の上限（17 節: 予算で背景の作業を止めるので R-B と区別できない）、など
// 時間の見方: 起動からの相対ミリ秒だけを使う。「約 3 秒」「約 10 秒」は、ケースの設定値（timeoutMs、コマンドの秒数）からの許容幅 NEAR_TOLERANCE_MS で見る
// （情報として details に出す）。判断に使うのは、本文の語（didNotComplete・movedToBackground）と、完了マーカーの時刻。
import { BUDGET_SUBTYPE } from "./summarize-stream.mjs";

export const NEAR_TOLERANCE_MS = 2000; // 「約 3 秒」「約 10 秒」の許容幅（timeScale 1 のとき。偽物の試験では timeScale を掛ける）
export const DEFAULT_FOREGROUND_TIMEOUT_MS = 120000;

const near = (value, target, tol) => value !== null && value !== undefined && Math.abs(value - target) <= tol;

// caseDef: { subagent, secs, envTimeoutMs, expectBackground }
// summary: summarizeStream の返り値
// run: { exitCode, exitMs, timedOut, killed, stopped }   exitMs は claude（を起動したシェル）の終了（exit イベント）の起動からの相対ミリ秒
// obs: 観察窓の記録（claude-run.mjs の observeWindow の返り値）。{ doneAtMs, startAtMs, procAtEnd, ... }
export function classifyOutcome({ caseDef, summary, run, obs, timeScale = 1 }) {
  const reasons = [];
  const d = {};
  const tol = NEAR_TOLERANCE_MS * timeScale;
  const s = summary;
  // ---- 無効の条件 ----
  if (run.stopped) reasons.push("stopped");
  if (run.timedOut) reasons.push("timed-out");
  if (run.killed && !run.stopped) reasons.push("killed");
  if (!s) reasons.push("no-summary");
  const bash = s?.bashCalls ?? [];
  if (s) {
    if (bash.length === 0) reasons.push("no-bash");
    if (bash.length > 1) reasons.push("bash-called-more-than-once");
    if (bash.some((b) => b.commandAllowed !== true)) reasons.push("bash-command-not-allowed");
    if (bash.some((b) => b.timeoutSet)) reasons.push("bash-timeout-set");
    if (bash.some((b) => b.runInBackground === true)) reasons.push("bash-run-in-background");
    if (caseDef.subagent) {
      if (s.agentCalls.length === 0) reasons.push("agent-not-called");
      if (s.agentCalls.some((a) => a.subagentType !== "zz-a19-runner")) reasons.push("agent-other-type");
      if (s.agentCalls.some((a) => a.runInBackground === true)) reasons.push("agent-run-in-background");
      if (bash.some((b) => b.parent !== "sub")) reasons.push("bash-not-in-subagent");
    } else {
      if (s.agentCalls.length > 0) reasons.push("agent-called-in-main-case");
      if (bash.some((b) => b.parent !== "main")) reasons.push("bash-not-in-main");
    }
    if (s.result?.permissionDenials && s.result.permissionDenials.count > 0) reasons.push("permission-denials");
    if (s.result && BUDGET_SUBTYPE.test(s.result.subtype)) reasons.push("budget-limit");
    if (!s.result) reasons.push("no-result");
  }
  if (run.exitCode !== 0 && !reasons.includes("stopped")) reasons.push("exit-code-not-0");
  // ---- 観察 ----
  const b0 = bash[0];
  const br = s?.bashResults?.find((r) => r.id === b0?.id) ?? null;
  const timeoutMs = caseDef.envTimeoutMs ?? DEFAULT_FOREGROUND_TIMEOUT_MS;
  const cmdMs = caseDef.secs * 1000 * (timeScale);
  const timeoutScaled = timeoutMs * timeScale;
  d.bashDeltaMs = br?.deltaMs ?? null;
  d.bashResultIsError = br?.isError ?? null;
  d.movedByText = br ? br.movedToBackground && br.didNotComplete : null;
  d.reportedTimeoutSecs = br?.timeoutSecs ?? null;
  d.nearTimeout = br ? near(br.deltaMs, timeoutScaled, tol) : null;
  d.nearCommand = br ? near(br.deltaMs, cmdMs, tol) : null;
  d.expectBackground = caseDef.expectBackground;
  d.exitMs = run.exitMs ?? null;
  d.doneAtMs = obs?.doneAtMs ?? null;
  d.startAtMs = obs?.startAtMs ?? null;
  d.doneMinusExitMs = obs?.doneAtMs !== null && obs?.doneAtMs !== undefined && run.exitMs !== null && run.exitMs !== undefined ? obs.doneAtMs - run.exitMs : null;
  d.stillRunningAtWindowEnd = obs?.procAtEnd ?? null;
  if (reasons.length) return { cls: "invalid", reasons, details: d };
  // ---- 分類 ----
  // R-D: 背景に移るはずなのに、移ったと言わず、コマンドの長さで戻った
  if (caseDef.expectBackground && br && d.movedByText === false && (d.nearCommand === true || (br.deltaMs !== null && br.deltaMs >= (timeoutScaled + cmdMs) / 2))) {
    return { cls: "R-D", reasons: [], details: { ...d, viaBackground: false } };
  }
  d.viaBackground = d.movedByText === true;
  if (d.doneAtMs === null || d.doneAtMs === undefined) return { cls: "R-B", reasons: [], details: d };
  if (d.doneAtMs <= d.exitMs) return { cls: "R-A", reasons: [], details: d };
  return { cls: "R-C", reasons: [], details: d };
}

export const CLASS_NAMES = {
  "R-A": "待った",
  "R-B": "先に終わり、完了せず",
  "R-C": "先に終わり、あとで完了",
  "R-D": "背景に移らなかった",
  invalid: "無効",
};
