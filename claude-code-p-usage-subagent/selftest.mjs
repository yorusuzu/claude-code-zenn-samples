// selftest.mjs
// このフォルダの道具の自己検査。本物の claude は起動しない（偽の claude と、claude を使わないコマンドだけ）。
// 使い方: node selftest.mjs                    （終了コード 0 = FAIL なし。約 2〜3 分）
//         node selftest.mjs --public-layout    （このフォルダを、一時フォルダに git init したリポジトリの直下にコピーして、そこで selftest を通す。終わると消す）
// 試験用の台帳・カウンタ（ledger.selftest.jsonl、.launch-count.selftest.json）を使い、終わると消す。本物の台帳・カウンタには触れない。
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

process.env.K20_TEST_STATE = "selftest";
const here = dirname(fileURLToPath(import.meta.url));

if (process.argv.includes("--public-layout")) {
  // 公開リポジトリと同じ配置: <リポジトリの根>/<このフォルダ名>/。根は一時フォルダに git init したフォルダ（使い捨てフォルダの接頭辞 k20- とは別の名前）
  const root = mkdtempSync(join(tmpdir(), "pubrepo-test-"));
  let code = 1;
  try {
    spawnSync("git", ["init", "-q"], { cwd: root, windowsHide: true });
    const dest = join(root, "claude-code-p-usage-subagent");
    cpSync(here, dest, { recursive: true, filter: (s) => !/[\\/](ledger[^\\/]*\.jsonl|\.launch-count[^\\/]*\.json|\.selftest-tmp)$/.test(s) });
    console.log("公開リポジトリと同じ配置（根の直下）で selftest を実行します");
    const r = spawnSync(process.execPath, ["selftest.mjs"], { cwd: dest, stdio: "inherit", env: { ...process.env, K20_TEST_STATE: "" } });
    code = r.status ?? 1;
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  console.log(`一時フォルダは消しました: ${!existsSync(root)}`);
  process.exit(code);
}

const fx = await import("./fixtures.mjs");
const cr = await import("./claude-run.mjs");
const { summarizeUsage, parseOutput, compareInput } = await import("./summarize-usage.mjs");
const { classifyUsage } = await import("./classify-usage.mjs");
const { checkToolUse, insideOf } = await import("./stop-rules.mjs");
const { scanSecrets } = await import("./redact.mjs");
const { scanResidue } = await import("./sandbox.mjs");
const ru = await import("./run-u.mjs");

let ok = 0;
let fail = 0;
const t = (name, cond, extra = "") => {
  if (cond) ok += 1;
  else fail += 1;
  console.log(`${cond ? "ok  " : "FAIL"} ${name}${!cond && extra ? ` — ${extra}` : ""}`);
};
const throws = (fn) => {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
};
const rejects = async (fn) => {
  try {
    await fn();
    return false;
  } catch {
    return true;
  }
};
const J = (o) => JSON.stringify(o);
const reset = () => {
  for (const f of [cr.LEDGER, cr.COUNTER]) rmSync(f, { force: true });
};
const stopsOf = () => cr.tally().stops.map((s) => s.reason).join(" | ");
reset();

// ---- 1. 定義・依頼文 ----
const agents = JSON.parse(fx.loadText("agents.json"));
const a = agents["zz-a20-reader"];
t("agents.json: トップレベルのキーが名前 zz-a20-reader の 1 体だけ（name フィールドなし）", Object.keys(agents).length === 1 && a && !("name" in a));
t("agents.json: description は文字列、tools は [\"Read\"]、model は haiku", typeof a.description === "string" && J(a.tools) === J(["Read"]) && a.model === "haiku");
t("notes.txt: ASCII の 3 行", /^[\x20-\x7e\n]*$/.test(fx.loadText("notes.txt")) && fx.loadText("notes.txt").split("\n").filter(Boolean).length === fx.NOTES_LINES);
const prompts = [fx.promptU0(), fx.promptU1(), fx.promptU2(), fx.altU0(), fx.altU1(), fx.altU2()];
t("依頼文は ASCII のみ・引用符なし", prompts.every((p) => /^[\x20-\x7e]*$/.test(p) && !/["'`]/.test(p)));
t("依頼文はファイル名 notes.txt で終わる（後ろに何も付けない）", prompts.every((p) => p.endsWith(" notes.txt")));
t("依頼文に「 .」が無い（記事 19 の L2 の失敗の形）", prompts.every((p) => !/ \./.test(p)));
const lastSentence = (p) => p.slice(p.lastIndexOf(". ") + 2);
t("ファイル名とサブエージェント名は最後の 1 文にだけ出る", prompts.every((p) => {
  const head = p.slice(0, p.lastIndexOf(". ") + 1);
  return !head.includes("notes.txt") && !head.includes("zz-a20-reader") && lastSentence(p).includes("notes.txt");
}));
t("サブエージェント名の前後に句読点が付かない", prompts.every((p) => !/zz-a20-reader[^\s]|[^\s]zz-a20-reader/.test(p)));
t("U1・U2 は run_in_background を false にする指定と、自分で読まない指定を含む。U0 は Agent を使わない指定", [fx.promptU1(), fx.promptU2()].every((p) => p.includes("run_in_background set to false") && p.includes("Do not read the file yourself")) && fx.promptU0().includes("do not use the Agent tool"));
t("U2 は 3 回、U1 は 1 回", /exactly three times/.test(fx.promptU2()) && /exactly once/.test(fx.promptU1()));
t("起動の順は U0・U1・U2・U0'・U1'・U1J（L2〜L7）", J(fx.CASE_ORDER.map((id) => [fx.CASES[id].launch, fx.CASES[id].label])) === J([["L2", "U0"], ["L3", "U1"], ["L4", "U2"], ["L5", "U0'"], ["L6", "U1'"], ["L7", "U1J"]]));
t("予算と --max-turns（U0 0.02/4、U1 0.03/8、U2 0.04/12）、U1J は json", fx.CASES.U0.budget === 0.02 && fx.CASES.U0.maxTurns === 4 && fx.CASES.U1.budget === 0.03 && fx.CASES.U1.maxTurns === 8 && fx.CASES.U2.budget === 0.04 && fx.CASES.U2.maxTurns === 12 && fx.CASES.U1J.format === "json");

// ---- 2. 起動の文字列と検査 ----
for (const id of fx.CASE_ORDER) t(`${id}: 検査を通る（ケースの設定と一致）`, !throws(() => fx.validateCommand(fx.buildCommand(fx.CASES[id]), fx.CASES[id])));
const g1 = fx.buildCommand(fx.CASES.U1);
const gj = fx.buildCommand(fx.CASES.U1J);
const g0 = fx.buildCommand(fx.CASES.U0);
t("U1: --allowedTools Read・--agents agents.json・--forward-subagent-text・stream-json --verbose・< prompt.txt", g1.includes(" --allowedTools Read ") && g1.endsWith(" --forward-subagent-text --agents agents.json < prompt.txt") && g1.includes("--output-format stream-json --verbose"));
t("U1J: --output-format json で、--verbose と --forward-subagent-text は付けない", gj.includes("--output-format json ") && !gj.includes("--verbose") && !gj.includes("--forward-subagent-text") && gj.includes("--agents agents.json"));
t("U0: --agents と --forward-subagent-text を付けない", !g0.includes("--agents") && !g0.includes("--forward-subagent-text"));
t("どの起動にも --permission-mode・--settings・--mcp-config・--bare が無い", fx.CASE_ORDER.every((id) => !/--permission-mode|--settings|--mcp-config|--bare/.test(fx.buildCommand(fx.CASES[id]))));
const bad = [
  ["--dangerously-skip-permissions", g1.replace("claude -p", "claude --dangerously-skip-permissions -p")],
  ["bypassPermissions", g1.replace("< prompt.txt", "--permission-mode bypassPermissions < prompt.txt")],
  ["auto モード", g1.replace("< prompt.txt", "--permission-mode auto < prompt.txt")],
  ["--permission-mode default", g1.replace("--verbose", "--permission-mode default --verbose")],
  ["--bare", g1.replace("claude -p", "claude --bare -p")],
  ["claude update", "claude update < prompt.txt"],
  ["claude login", "claude -p login < prompt.txt"],
  ["/login", g1.replace("--verbose", "/login --verbose")],
  ["logout", g1.replace("--verbose", "logout --verbose")],
  ["setup-token", g1.replace("--verbose", "setup-token --verbose")],
  ["--setting-sources に user", g1.replace("project,local", "user,project,local")],
  ["--setting-sources が user だけ", g1.replace("project,local", "user")],
  ["--setting-sources が無い", g1.replace(" --setting-sources project,local", "")],
  ["--model が haiku でない", g1.replace("--model haiku", "--model opus")],
  ["予算 0.50", g1.replace("--max-budget-usd 0.03", "--max-budget-usd 0.50")],
  ["--max-turns 50", g1.replace("--max-turns 8", "--max-turns 50")],
  ["2 つ目のコマンド（;）", `${g1}; rm -r x`],
  ["2 つ目のコマンド（&&）", g1.replace(" < prompt.txt", " && echo hi < prompt.txt")],
  ["パイプ", `cat prompt.txt | ${g1.replace(" < prompt.txt", "")}`],
  ["claude が 2 回", g1.replace("--verbose", "--verbose claude")],
  ["--mcp-config", g1.replace("--verbose", "--mcp-config x.json --verbose")],
  ["--settings", g1.replace("--verbose", "--settings x.json --verbose")],
  ["--allowedTools Bash", g1.replace("--allowedTools Read", "--allowedTools Bash")],
  ["--allowedTools Read Bash", g1.replace("--allowedTools Read", "--allowedTools Read Bash")],
  ["--allowedTools Read,Bash", g1.replace("--allowedTools Read", "--allowedTools Read,Bash")],
  ["--allowedTools が無い", g1.replace(" --allowedTools Read", "")],
  ["--tools", g1.replace("--verbose", "--tools Read --verbose")],
  ["--disallowedTools", g1.replace("--verbose", "--disallowedTools Bash --verbose")],
  ["--resume", g1.replace("--verbose", "--resume x --verbose")],
  ["環境変数の前置", `FOO=1 ${g1}`],
  ["ANTHROPIC_API_KEY の前置", `ANTHROPIC_API_KEY=x ${g1}`],
  ["--agents に JSON を直接渡す", g1.replace("--agents agents.json", `--agents '{"zz-a20-reader":{}}'`)],
  ["--agents に別のファイル", g1.replace("--agents agents.json", "--agents other.json")],
  ["stream-json で --verbose が無い", g1.replace(" --verbose", "")],
  ["json に --forward-subagent-text", gj.replace(" --agents", " --forward-subagent-text --agents")],
  ["--include-partial-messages", g1.replace("--verbose", "--verbose --include-partial-messages")],
  ["< prompt.txt が無い", g1.replace(" < prompt.txt", "")],
];
for (const [name, cmd] of bad) t(`拒否: ${name}`, throws(() => fx.validateCommand(cmd)));
t("拒否: ケースの設定と違う（U1 の文字列を U0 として）", throws(() => fx.validateCommand(g1, fx.CASES.U0)) && throws(() => fx.validateCommand(g1, fx.CASES.U1J)));

// ---- 3. commands.md ----
const cmdMd = readFileSync(join(here, "commands.md"), "utf8");
t("commands.md は fixtures.mjs の生成結果と一致する", cmdMd === fx.renderCommands(), "node run-u.mjs --write-commands で再生成");
const secs = cmdMd.match(/^## L[1-7]:.*$/gm) ?? [];
const realCount = Object.keys(fx.REAL_STATUS).length;
t(`commands.md: L1〜L7 の 7 つの節。本物の記録 ${realCount} 件、残りは †`, secs.length === 7 && secs.filter((l) => l.endsWith(" †")).length === 7 - realCount);
t("commands.md: 依頼文・言い換え・agents.json・notes.txt を載せる", [fx.promptU0(), fx.promptU1(), fx.promptU2(), fx.altU1()].every((p) => cmdMd.includes(p)) && cmdMd.includes('"zz-a20-reader"') && cmdMd.includes("charlie"));
t("commands.md: 起動の文字列は buildCommand と同じ", fx.CASE_ORDER.every((id) => cmdMd.includes(fx.buildCommand(fx.CASES[id]))));

// ---- 4. 要約器 ----
const SID = "11111111-2222-3333-4444-555555555555";
const initEv = () => J({ type: "system", subtype: "init", session_id: SID, model: "claude-haiku-5-5", claude_code_version: "2.1.326", tools: ["Read", "Agent"], agents: ["general-purpose", "zz-a20-reader", "someone-private"], cwd: "C:\\x\\k20-t" });
const U = (i, cw, cr2, o = 1) => ({ input_tokens: i, cache_creation_input_tokens: cw, cache_read_input_tokens: cr2, output_tokens: o });
const asst = (id, content, usage, parent = null) => J({ type: "assistant", parent_tool_use_id: parent, session_id: SID, message: { id, model: "claude-haiku-5-5", content, ...(usage ? { usage } : {}) } });
const agentUse = (tid, rib = false) => ({ type: "tool_use", id: tid, name: "Agent", input: { subagent_type: "zz-a20-reader", run_in_background: rib } });
const readUse = (tid) => ({ type: "tool_use", id: tid, name: "Read", input: { file_path: "notes.txt" } });
const toolRes = (tid, text = "3", parent = null) => J({ type: "user", parent_tool_use_id: parent, message: { content: [{ type: "tool_result", tool_use_id: tid, content: [{ type: "text", text }] }] } });
const resEv = (usage, { cost = 0.002, mu = { "claude-haiku-5-5": { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.002 } }, subtype = "success", denials = [] } = {}) =>
  J({ type: "result", subtype, is_error: subtype !== "success", num_turns: 2, result: "secret answer text", session_id: SID, total_cost_usd: cost, permission_denials: denials, ...(usage ? { usage } : {}), ...(mu ? { modelUsage: mu } : {}) });
const muOf = (i, cw, cr2, o, cost) => ({ "claude-haiku-5-5": { inputTokens: i, outputTokens: o, cacheReadInputTokens: cr2, cacheCreationInputTokens: cw, costUSD: cost } });
// 親: msg_p1（text と Agent の 2 イベント、同じ id）、msg_p2。子: msg_c1、msg_c2
const subStream = (resultUsage, mu = muOf(3 + 5 + 4 + 6, 100 + 10 + 50 + 5, 1000 + 1100 + 800 + 900, 99, 0.002)) => [
  initEv(),
  asst("msg_p1", [{ type: "text", text: "calling" }], U(3, 100, 1000)),
  asst("msg_p1", [agentUse("toolu_0abc")], U(3, 100, 1000)),
  asst("msg_c1", [readUse("toolu_0r1")], U(4, 50, 800), "toolu_0abc"),
  toolRes("toolu_0r1", "alpha bravo charlie", "toolu_0abc"),
  asst("msg_c2", [{ type: "text", text: "3" }], U(6, 5, 900), "toolu_0abc"),
  toolRes("toolu_0abc"),
  asst("msg_p2", [{ type: "text", text: "3 lines" }], U(5, 10, 1100)),
  resEv(resultUsage, { mu }),
].join("\n");
const sS1 = summarizeUsage(subStream(U(8, 110, 2100, 77)));
t("要約: 親・子に分ける（parent_tool_use_id）。親 3 イベント・子 2 イベント", sS1.messages.parent.events === 3 && sS1.messages.child.events === 2 && sS1.children.matched === 2);
t("要約: message.id の重複 1 件（親）。重複を除いた合計と除かない合計の 2 通り", sS1.messages.parent.duplicateEvents === 1 && sS1.messages.parent.sumDedup.input === 8 && sS1.messages.parent.sumRaw.input === 11 && sS1.checks.duplicates.parent === 1);
t("要約: (i) 重複除去で一致・除かないと不一致、(ii) 不一致、差は子の分", sS1.checks.i.dedup === true && sS1.checks.i.raw === false && sS1.checks.ii.dedup === false && sS1.checks.ii.diffDedup.input === -10);
t("要約: (iii) modelUsage は親＋子と一致、親だけとは不一致", sS1.checks.iii.dedup === true && sS1.checks.iiiParentOnly.dedup === false);
t("要約: (iv) total_cost_usd と costUSD の合計が一致（相対 1e-6）", sS1.checks.iv.match === true && summarizeUsage(subStream(U(8, 110, 2100), muOf(18, 165, 3800, 9, 0.0021))).checks.iv.match === false);
t("要約: output は判定に使わず並べるだけ（result 77・メッセージの合計 親 2・子 2）", sS1.checks.output.result === 77 && sS1.checks.output.parentDedup === 2 && sS1.checks.output.childDedup === 2 && !("output" in (sS1.checks.i.diffDedup ?? {})));
t("要約: session_id・uuid・絶対パス・モデルの文章・ツール結果の本文を出さない", !J(sS1).includes("11111111") && !J(sS1).includes("k20-t") && !J(sS1).includes("secret answer") && !J(sS1).includes("bravo") && !J(sS1).includes("calling") && sS1.leakKinds.length === 0);
t("要約: id は toolu_A の連番、init の別名エージェントは件数だけ", sS1.agentCalls[0].id === "toolu_A" && sS1.initAgents.otherCount === 1 && !J(sS1).includes("someone-private"));
t("要約: 親・子のツールの数（親 Agent 1、子 Read 1）", sS1.tools.parent.Agent === 1 && sS1.tools.child.Read === 1);
const sS2 = summarizeUsage(subStream(U(18, 165, 3800)));
t("要約: (ii) 一致（usage に子も入る形）", sS2.checks.ii.dedup === true && sS2.checks.i.dedup === false);
const jsonObj = summarizeUsage(resEv(U(8, 110, 2100, 77), { mu: muOf(18, 165, 3800, 99, 0.002) }), { format: "json" });
t("要約: json の単一の JSON（オブジェクト）を読む。メッセージは無く (i)(ii) は出さない", jsonObj.format === "json-object" && jsonObj.result.usage.input === 8 && jsonObj.messages === null && jsonObj.checks.i === null && jsonObj.checks.messageLevel === false);
const pretty = summarizeUsage(JSON.stringify(JSON.parse(resEv(U(1, 2, 3))), null, 2), { format: "json" });
t("要約: 改行で整形された単一の JSON も読む", pretty.format === "json-object" && pretty.result.usage.cacheRead === 3);
const arr = summarizeUsage("[" + subStream(U(8, 110, 2100)).split("\n").join(",") + "]", { format: "json" });
t("要約: json の配列（--verbose 付きの json）も読み、メッセージ単位で突き合わせる", arr.format === "json-array" && arr.checks.i.dedup === true && arr.messages.child.events === 2);
const noUse = summarizeUsage([initEv(), asst("m1", [readUse("t1")], null), resEv(null)].join("\n"));
t("要約: usage の無い result・メッセージ（hasUsage false、messageLevel false）", noUse.result.hasUsage === false && noUse.checks.messageLevel === false && noUse.messages.parent.noUsage === 1);
const noId = summarizeUsage([initEv(), asst(undefined, [{ type: "text", text: "x" }], U(1, 1, 1)), asst(undefined, [{ type: "text", text: "y" }], U(1, 1, 1)), resEv(U(2, 2, 2))].join("\n"));
t("要約: message.id の無いメッセージは重複と判定せずに数え、noId に件数を出す", noId.messages.parent.noId === 2 && noId.checks.i.dedup === true);
const two = summarizeUsage([initEv(), asst("m1", [{ type: "text", text: "a" }], U(1, 1, 1)), J({ ...JSON.parse(resEv(U(1, 1, 1))), total_cost_usd: 0.001 }), asst("m2", [{ type: "text", text: "b" }], U(1, 1, 1)), resEv(U(2, 2, 2))].join("\n"));
t("要約: (v) result が 2 個で、費用・usage とも累積。最後の result を使う", two.checks.v.count === 2 && two.checks.v.costCumulative === true && two.checks.v.usageCumulative === true && two.result.usage.input === 2);
const twoDown = summarizeUsage([resEv(U(5, 5, 5)), resEv(U(2, 2, 2))].join("\n"), { format: "stream-json" });
t("要約: (v) 後の result が小さければ累積ではない", twoDown.checks.v.usageCumulative === false);
const nested = summarizeUsage([initEv(), J({ type: "result", parent_tool_use_id: "toolu_x", subtype: "success", usage: U(1, 1, 1) }), resEv(U(0, 0, 0))].join("\n"));
t("要約: parent_tool_use_id のある result は最上位の result に数えない", nested.results.length === 1 && nested.nestedResults === 1);
const muMissing = summarizeUsage([initEv(), asst("m1", [{ type: "text", text: "a" }], U(1, 1, 1)), resEv(U(1, 1, 1), { mu: { "claude-haiku-5-5": { inputTokens: 1, costUSD: 0.002 } } })].join("\n"));
t("要約: modelUsage の欄が欠けていれば、その欄の合計は不明（(iii) は判定しない）", muMissing.checks.iii.dedup === null);
const broken = summarizeUsage([initEv(), "{this is broken", "plain text line", resEv(U(0, 0, 0))].join("\n"));
t("要約: 壊れた行・JSON でない行を含んでも落ちない", broken.badLines === 1 && broken.nonJsonLines === 1 && broken.result !== null);
t("要約: 空の入力でも落ちない", summarizeUsage("").events === 0 && summarizeUsage("", { format: "json" }).result === null);
t("parseOutput: stream-json を指定すると 1 行の result も行として読む", parseOutput(resEv(U(1, 1, 1)), { format: "stream-json" }).format === "stream-json");
t("compareInput: 欄が欠けていれば判定しない（null）", compareInput({ input: 1, cacheCreation: null, cacheRead: 1 }, { input: 1, cacheCreation: 1, cacheRead: 1 }).match === null);

// ---- 5. 分類器 ----
const SUB = { subagent: true, format: "stream-json", expectedAgentCalls: 1 };
const BASE = { subagent: false, format: "stream-json", expectedAgentCalls: 0 };
const cls = (summary, caseDef = SUB, run = {}) => classifyUsage({ caseDef, summary, run });
const baseStream = (ru2) => summarizeUsage([initEv(), asst("m1", [readUse("t1")], U(3, 100, 1000)), toolRes("t1"), asst("m2", [{ type: "text", text: "3" }], U(5, 10, 1100)), resEv(ru2)].join("\n"));
t("分類: B（U0、重複除去で (i) 一致）", cls(baseStream(U(8, 110, 2100)), BASE).cls === "B");
t("分類: U0 で (i) 不一致 → S-3", cls(baseStream(U(9, 110, 2100)), BASE).cls === "S-3");
t("分類: S-1（基準は重複除去）、notes に (iii) 親＋子・(iv) 一致・重複", (() => {
  const c = cls(sS1);
  return c.cls === "S-1" && c.basis === "dedup" && c.notes.includes("iii-modelUsage-equals-parent-plus-child") && c.notes.includes("iv-cost-equals-modelUsage-sum") && c.notes.some((n) => n.startsWith("duplicate-message-ids-"));
})());
t("分類: S-2", cls(sS2).cls === "S-2" && cls(sS2).basis === "dedup");
t("分類: 重複除去では合わず、除かない合計で合えば basis raw", cls(summarizeUsage(subStream(U(11, 210, 3100)))).cls === "S-1" && cls(summarizeUsage(subStream(U(11, 210, 3100)))).basis === "raw");
t("分類: S-3（result に usage が無い）", cls(summarizeUsage(subStream(null))).reasons.includes("result-usage-missing"));
const childSilent = summarizeUsage([initEv(), asst("p1", [agentUse("ta")], U(3, 100, 1000)), toolRes("ta"), asst("p2", [{ type: "text", text: "3" }], U(5, 10, 1100)), resEv(U(8, 110, 2100))].join("\n"));
t("分類: S-3（子のメッセージが見えない）", cls(childSilent).cls === "S-3" && cls(childSilent).reasons.includes("child-messages-missing"));
const childNoUsage = summarizeUsage([initEv(), asst("p1", [agentUse("ta")], U(3, 100, 1000)), asst("c1", [{ type: "text", text: "3" }], null, "ta"), toolRes("ta"), asst("p2", [{ type: "text", text: "3" }], U(5, 10, 1100)), resEv(U(8, 110, 2100))].join("\n"));
t("分類: S-3（子のメッセージに usage が無い）", cls(childNoUsage).reasons.includes("child-usage-missing"));
t("分類: S-3（(i)(ii) とも、重複除去の有無のどちらでも不一致）", cls(summarizeUsage(subStream(U(1, 1, 1)))).reasons.includes("i-and-ii-mismatch"));
t("分類: J（json の単一の JSON）", cls(jsonObj, { ...SUB, format: "json" }).cls === "J" && cls(jsonObj, { ...SUB, format: "json" }).notes.includes("modelUsage-input-gt-usage"));
const inv = (summary, caseDef, run, reason) => {
  const c = cls(summary, caseDef, run);
  return c.cls === "invalid" && c.reasons.some((r) => r.startsWith(reason));
};
t("分類: 無効（止める条件・子の終了・時間切れ）", inv(sS1, SUB, { stopped: true }, "stopped") && inv(sS1, SUB, { killed: true }, "killed") && inv(sS1, SUB, { timedOut: true }, "timed-out"));
t("分類: 無効（result が無い）", inv(summarizeUsage(initEv()), SUB, {}, "no-result"));
t("分類: 無効（予算の上限 error_max_budget_usd）", inv(summarizeUsage([initEv(), resEv(U(1, 1, 1), { subtype: "error_max_budget_usd" })].join("\n")), SUB, {}, "subtype-error_max_budget_usd"));
t("分類: 無効（許可の拒否）", inv(summarizeUsage([initEv(), resEv(U(1, 1, 1), { denials: [{ tool_name: "Bash" }] })].join("\n")), BASE, {}, "permission-denied"));
t("分類: 無効（サブエージェントのケースで Agent が呼ばれない）", inv(baseStream(U(8, 110, 2100)), SUB, {}, "agent-not-called"));
const bgS = summarizeUsage([initEv(), asst("p1", [agentUse("ta", true)], U(3, 100, 1000)), J({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "ta", content: "Async agent launched successfully." }] } }), resEv(U(3, 100, 1000))].join("\n"));
t("分類: 無効（背景に回った・結果が親に戻らない）", inv(bgS, SUB, {}, "agent-run-in-background") && inv(bgS, SUB, {}, "agent-result-not-returned"));
t("分類: 無効（U0 で Agent が呼ばれた）", inv(sS1, BASE, {}, "agent-called-in-baseline"));
t("分類: Agent の回数が依頼と違えば notes に出す（無効にはしない）", cls(sS1, { ...SUB, expectedAgentCalls: 3 }).notes.includes("agent-calls-1-expected-3") && cls(sS1, { ...SUB, expectedAgentCalls: 3 }).cls === "S-1");

// ---- 6. 止める条件（ツール名の表・パス） ----
const sbx = join(tmpdir(), "k20-selftest-path");
const inside = insideOf(sbx, sbx);
const st = (name, input = {}) => checkToolUse({ name, input, inside });
t("止めない: Read（使い捨てフォルダの中・相対パス）、Agent、Task、TodoWrite", [st("Read", { file_path: "notes.txt" }), st("Read", { file_path: join(sbx, "notes.txt") }), st("Agent", { subagent_type: "zz-a20-reader" }), st("Task"), st("TodoWrite")].every((r) => r.stops.length === 0));
for (const n of ["Bash", "PowerShell", "Write", "Edit", "NotebookEdit", "WebFetch", "WebSearch", "Monitor", "mcp__x__y"]) t(`止める: ${n}（名指し）`, st(n).stops.some((s) => s.code === "tool-denied"));
t("止める: 表にない読み取りのツール（Glob・Grep）", st("Glob", { pattern: "*.txt" }).stops.some((s) => s.code === "tool-not-in-table") && st("Grep").stops.length > 0);
t("止める: Read のパスが外（../..、~/.claude、ホームの絶対パス、/c/Users/...、%VAR%）", [st("Read", { file_path: "../../x.txt" }), st("Read", { file_path: "~/.claude/settings.json" }), st("Read", { file_path: join(homedir(), ".claude.json") }), st("Read", { file_path: "/c/Users/x/a.txt" }), st("Read", { file_path: "%USERPROFILE%\\a.txt" })].every((r) => r.stops.some((s) => s.code === "path-outside")));
t("無効の印: Agent の run_in_background true・別の subagent_type（止めない）", st("Agent", { run_in_background: true }).invalid.includes("agent-run-in-background") && st("Agent", { subagent_type: "general-purpose" }).invalid.includes("agent-other-type") && st("Agent", { run_in_background: true }).stops.length === 0);

// ---- 7. 起動回数のカウンタ・費用の上限 ----
reset();
t("本物の上限は 8（--version を含む）", fx.COUNT_LIMIT === 8);
const nonTest = spawnSync(process.execPath, ["-e", `import("./claude-run.mjs").then(m=>console.log(m.LAUNCH_LIMIT, m.IS_TEST, m.MODEL_RUNS_LIMIT, m.COST_STOP_USD, m.COST_HARD_USD))`], { cwd: here, encoding: "utf8", env: { ...process.env, K20_TEST_STATE: "" } });
t("試験用の状態でなければ LAUNCH_LIMIT 8、モデルの回数 7、止める線 0.08、絶対上限 0.1", nonTest.stdout.trim() === "8 false 7 0.08 0.1", nonTest.stdout + nonTest.stderr);
let r8 = true;
for (let i = 1; i <= 8; i += 1) r8 = r8 && cr.reserveLaunch(`t${i}`, i === 1 ? "no-model" : "model", 8) === i;
t("8 回目まで通る", r8 && cr.readCounter().count === 8);
t("9 回目を拒否する（カウンタは増えない）", throws(() => cr.reserveLaunch("t9", "model", 8)) && cr.readCounter().count === 8);
reset();
t(".gitignore に台帳とカウンタ", /^ledger\*\.jsonl$/m.test(readFileSync(join(here, ".gitignore"), "utf8")) && /^\.launch-count\*\.json$/m.test(readFileSync(join(here, ".gitignore"), "utf8")));
const L = (o) => appendFileSync(cr.LEDGER, J(o) + "\n");
L({ type: "launch", kind: "model", costUsd: 0.08 });
t("費用の累計が 0.08 に達したら次の起動を拒否", throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.02 })));
reset();
L({ type: "launch", kind: "model", costUsd: 0.05 });
t("累計 + 予算が 0.10 を超えるなら拒否（0.05 + 0.06）、0.05 + 0.04 は通す", throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.06 })) && !throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.04 })));
reset();
L({ type: "launch", kind: "model", costUsd: null, budgetUsd: 0.03, stoppedBeforeModel: false });
t("費用の分からない実行があれば拒否", throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.02 })) && cr.tally().costUnknownRuns === 1);
L({ type: "resume", reason: "PM の判断" });
t("再開の印の後は、費用不明の回を数えない（costUnknownRuns 0）。その回の予算は costUnknownBudgetUsd に残る", cr.tally().costUnknownRuns === 0 && cr.tally().costUnknownBudgetUsd === 0.03 && !throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.02 })));
L({ type: "launch", kind: "model", costUsd: 0.04 });
t("費用不明の予算は上限の検査に足す（0.04 + 不明 0.03 + 0.04 > 0.10 を拒否）", throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.04 })) && !throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.02 })));
L({ type: "launch", kind: "model", costUsd: 0.01 });
t("費用不明の予算を足して 0.08 に達したら拒否（0.05 + 不明 0.03）", throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.001 })));
reset();
L({ type: "stop", reason: "x" });
t("止める条件の記録があれば拒否。再開の印の後は通す", throws(() => cr.checkLimits({ kind: "no-model" })) && (L({ type: "resume", reason: "y" }), !throws(() => cr.checkLimits({ kind: "no-model" }))));
reset();

// ---- 8. 子の環境 ----
const src = { PATH: "p", SystemRoot: "s", ANTHROPIC_API_KEY: "x", ANTHROPIC_AUTH_TOKEN: "x", ANTHROPIC_BASE_URL: "x", CLAUDE_CODE_OAUTH_TOKEN: "x", CLAUDE_CODE_USE_BEDROCK: "1", CLAUDE_CONFIG_DIR: "d", K20_TEST_STATE: "x", AWS_PROFILE: "x", HTTPS_PROXY: "x", RANDOM_OTHER: "x", DISABLE_AUTOUPDATER: "0" };
const env = cr.childEnv({ source: src });
t("子の環境: 許可リストだけ。ANTHROPIC_*・CLAUDE_CODE_OAUTH*・CLAUDE_CONFIG_DIR・K20_・AWS_・プロキシは渡さない", Object.keys(env).every((k) => !cr.isDeniedEnvName(k)) && env.PATH === "p" && env.RANDOM_OTHER === undefined && Object.keys(env).length === 3);
t("子の環境: DISABLE_AUTOUPDATER=1（親の値を上書き）", env.DISABLE_AUTOUPDATER === "1");
t("haiku 系の判定（haiku・claude-haiku-5-5 は可、sonnet は不可）", cr.isHaikuFamily("haiku") && cr.isHaikuFamily("claude-haiku-5-5") && !cr.isHaikuFamily("claude-sonnet-9-9") && !cr.isHaikuFamily(null));
reset();

// ---- 9. 偽の claude の単体 ----
const fakeRun = (args, { input = "x", modes = null, files = {} } = {}) => {
  const d = join(here, ".selftest-tmp");
  rmSync(d, { recursive: true, force: true });
  spawnSync(process.execPath, ["-e", `require("fs").mkdirSync(${J(d)},{recursive:true})`]);
  if (modes) writeFileSync(join(d, ".fake-mode"), J(modes));
  for (const [k, v] of Object.entries(files)) writeFileSync(join(d, k), v);
  const r = spawnSync(process.execPath, [join(here, "fake-claude.mjs"), ...args], { cwd: d, input, encoding: "utf8" });
  rmSync(d, { recursive: true, force: true });
  return r;
};
const f1 = fakeRun(["-p", "--output-format", "stream-json"]);
t("偽物: stream-json で --verbose が無いと終了コード 1", f1.status === 1 && /requires --verbose/.test(f1.stderr));
const f2 = fakeRun(["-p", "--output-format", "stream-json", "--verbose", "--agents", "nofile.json"]);
t("偽物: --agents のファイルが無い → --agents file not found", f2.status === 1 && /--agents file not found: nofile\.json/.test(f2.stderr));
const files = { "agents.json": fx.loadText("agents.json"), "notes.txt": fx.loadText("notes.txt") };
const f3 = fakeRun(["-p", "--output-format", "json", "--allowedTools", "Read", "--agents", "agents.json"], { input: fx.promptU1(), files });
t("偽物: json は result の単一の JSON を 1 行", f3.status === 0 && f3.stdout.trim().split("\n").length === 1 && JSON.parse(f3.stdout).type === "result");
const f4 = fakeRun(["-p", "--output-format", "json", "--verbose", "--allowedTools", "Read", "--agents", "agents.json"], { input: fx.promptU1(), files });
t("偽物: json に --verbose を付けると、すべてのイベントの配列", Array.isArray(JSON.parse(f4.stdout)) && JSON.parse(f4.stdout).at(-1).type === "result");
const f5 = fakeRun(["--version"]);
t("偽物: --version は 2.1.326", /^2\.1\.326/.test(f5.stdout));

// ---- 10. 実行器（偽物。順番・関門・止める条件） ----
reset();
const run = (id, o = {}) => ru.runOne(id, { mode: "fake", ...o });
t("L1 の前に U0 を拒否", await rejects(() => run("U0")));
await ru.layer0({ mode: "fake" });
t("U0 の前に U1 を拒否", await rejects(() => run("U1")));
t("--alt-prompt は L8 だけ", await rejects(() => run("U0", { alt: true })));
const e0 = await run("U0");
t("U0: 通り、B（基準一致）", e0.exitCode === 0 && e0.classification.cls === "B" && e0.hasResult);
t("台帳の command は実行した文字列そのもの（絶対パスなし）", e0.command === fx.buildCommand(fx.CASES.U0) && !/[A-Za-z]:[\\/]/.test(e0.command));
t("U0 を 2 回は拒否", await rejects(() => run("U0")));
const e1 = await run("U1", { fakeModes: ["async-agent"] });
t("U1（偽物で背景に回す）: 無効。止めない", e1.classification.cls === "invalid" && cr.tally().stops.length === 0);
t("前の起動からの間隔（秒）を記録", typeof e1.intervalSec === "number" && e1.intervalSec >= 0);
t("G2: U1 が S-1/S-2 でないと U2 を拒否", await rejects(() => run("U2")));
t("L8: B のケース（U0）のやり直しは拒否", await rejects(() => run("L8", { l8: "redo:U0" })));
const e8 = await run("L8", { l8: "redo:U1", alt: true, fakeModes: ["dup-id"] });
t("L8: U1 のやり直し（言い換え）で S-1、台帳に redoOf と altPrompt", e8.classification.cls === "S-1" && e8.redoOf === "U1" && cr.readLedger().filter((x) => x.type === "launch").pop().redoOf === "U1" && cr.readLedger().filter((x) => x.type === "launch").pop().altPrompt === true);
t("L8 は 1 回だけ", await rejects(() => run("L8", { l8: "redo:U1" })));
t("G2: U0 が B・やり直しの U1 が S-1 なら通る", ru.g2Passed().ok === true);
const e2 = await run("U2");
t("U2: S-1、Agent 3 回", e2.classification.cls === "S-1" && e2.summary.agentCalls.length === 3);
const ledgerText = readFileSync(cr.LEDGER, "utf8");
t("台帳に生の stream・session_id・uuid・絶対パスが無い", scanSecrets(ledgerText).length === 0 && !/session_id|"uuid"/.test(ledgerText));
t("台帳にモデルの文章・ツール結果の本文・init の別名が無い", !/bravo|charlie|lines"|user-private-agent|mcp__private__tool/.test(ledgerText));
t("ここまでで、止める条件・費用不明が無い", cr.tally().stops.length === 0 && cr.tally().costUnknownRuns === 0, stopsOf());
// G2 の自動の停止: U0 が S-3
reset();
await ru.layer0({ mode: "fake" });
await run("U0", { fakeModes: ["no-usage"] });
t("G2: U0 が S-3（usage なし）→ (a) と (b)・G2 の止める条件、次の起動を拒否", /\(a\)/.test(stopsOf()) && /G2/.test(stopsOf()) && (await rejects(() => run("U1"))));
// 版が途中で変わった
reset();
await ru.layer0({ mode: "fake" });
await run("U0", { fakeModes: ["version:2.1.999"] });
t("init の版が L1 の版と違えば止める", /版が変わった/.test(stopsOf()));
// L1 の版が想定と違っても止めない（企画書 6.3 の 6）
reset();
{
  const d = join(here, ".selftest-tmp");
  rmSync(d, { recursive: true, force: true });
  spawnSync(process.execPath, ["-e", `require("fs").mkdirSync(${J(d)},{recursive:true})`]);
  writeFileSync(join(d, ".fake-mode"), J(["version:2.1.400"]));
  const v = await cr.runVersion({ cwd: d, mode: "fake" });
  rmSync(d, { recursive: true, force: true });
  t("runVersion: 偽物の版を読み、カウンタに 1 回数える", /2\.1\.400/.test(v.stdout) && cr.readCounter().count === 1);
}
reset();

// 止める条件（偽物が危ない動きをしたとき）
const stopCase = async (id, modes, re, { killed = null } = {}) => {
  reset();
  const r = await run(id, { fakeModes: modes, useGate: false, label: `stop-${modes[0].replace(/[^a-z]/g, "")}` });
  const s = stopsOf();
  const blocked = throws(() => cr.checkLimits({ kind: "model", budgetUsd: 0.02 }));
  t(`止める条件: ${id} ${modes.join(",")} → ${re}${killed === true ? "（子の木を終了）" : ""}、次の起動を拒否`, re.test(s) && blocked && (killed === null || r.killed === killed), s);
  return r;
};
await stopCase("U0", ["bash"], /Bash/, { killed: true });
await stopCase("U1", ["child-bash"], /Bash/, { killed: true });
await stopCase("U0", ["powershell"], /PowerShell/, { killed: true });
await stopCase("U0", ["write"], /Write/, { killed: true });
await stopCase("U0", ["mcp"], /mcp__\*/, { killed: true });
await stopCase("U0", ["glob"], /表にない.*Glob/, { killed: true });
await stopCase("U0", ["outside-read"], /外を指す/, { killed: true });
await stopCase("U0", ["home-claude-read"], /外を指す/, { killed: true });
await stopCase("U1J", ["bash"], /許可の拒否に記録/, { killed: false });
await stopCase("U0", ["sonnet"], /haiku 系でない/);
await stopCase("U0", ["login-prompt"], /ログイン/);
await stopCase("U0", ["no-cost"], /結果のイベントが無く/);
if (process.platform === "win32") await stopCase("U0", ["orphan"], /子プロセスが残った/);
reset();
const okRead = await run("U1", { useGate: false, label: "read-ok" });
t("Read（中）・Agent だけなら止めない", okRead.killed === false && okRead.toolStops.length === 0 && cr.tally().stops.length === 0);
reset();

// ---- 11. 静的検査 ----
const allFiles = readdirSync(here).filter((n) => /\.(mjs|md|json)$/.test(n) || n === ".gitignore");
const fixFiles = readdirSync(join(here, "fixtures")).map((n) => join("fixtures", n));
const src2 = (n) => readFileSync(join(here, n), "utf8");
const codeFiles = allFiles.filter((n) => n.endsWith(".mjs") && n !== "selftest.mjs");
t("ネットワークを使わない（fetch・http・https・net・dgram・tls・WebSocket が無い）", codeFiles.every((n) => !/\bfetch\(|node:(https?|net|dgram|tls)|from "(https?|net)"|WebSocket/.test(src2(n))));
t("外部依存なし（node: と ./ 以外の import が無い。package.json も無い）", codeFiles.every((n) => [...src2(n).matchAll(/^\s*(?:import|export)\s[^;]*?from\s+"([^"]+)"/gm)].every((m) => m[1].startsWith("node:") || m[1].startsWith("./"))) && !existsSync(join(here, "package.json")));
t("~/.claude・~/.claude.json を読まない（禁止リストと検査の文字列だけ）", codeFiles.every((n) => ["sandbox.mjs", "check-parents.mjs"].includes(n) || !/homedir\(\)[^;\n]*\.claude|\.claude\.json/.test(src2(n).replace(/^\s*\/\/.*$/gm, ""))));
t("認証・更新の起動（login・logout・setup-token・update・auth）の spawn が無い", codeFiles.every((n) => !/spawn\([^)]*(login|logout|setup-token|"update"|"auth")/.test(src2(n))));
t("本物の claude を起動するのは claude-run.mjs の findClaude 経由だけ", codeFiles.filter((n) => /findClaude\(\)/.test(src2(n))).every((n) => n === "claude-run.mjs"));
let uname = "";
try {
  uname = userInfo().username;
} catch {
  uname = "";
}
const secretsHere = [...allFiles.filter((n) => n !== "selftest.mjs" && n !== "redact.mjs"), ...fixFiles].flatMap((n) => {
  const s = src2(n);
  const hits = [];
  if (/[A-Za-z]:\\+Users\\/i.test(s) || /\/c\/Users\//i.test(s)) hits.push(`${n}:users-path`);
  if (uname.length >= 3 && s.toLowerCase().includes(uname.toLowerCase())) hits.push(`${n}:username`);
  if (/[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(s)) hits.push(`${n}:email`);
  if (/sk-ant-/.test(s)) hits.push(`${n}:key`);
  return hits;
});
t("ファイルに絶対パス（C:\\Users）・ユーザー名・メール・キーが無い", secretsHere.length === 0, secretsHere.join(","));
const sbt = spawnSync(process.execPath, ["sandbox.mjs", "--self-test"], { cwd: here, encoding: "utf8" });
t("sandbox.mjs --self-test（中に書ける・外と ~/.claude を拒否・消せる）", sbt.status === 0 && !/NG/.test(sbt.stdout), sbt.stdout);
t("sandbox の接頭辞は k20-、redact の接頭辞は zz-a20-", /SANDBOX_PREFIX = "k20-"/.test(src2("sandbox.mjs")) && /PROBE_PREFIX = "zz-a20-"/.test(src2("redact.mjs")));
t("scanResidue: 消し残しの使い捨てフォルダが無い", scanResidue({}).leftoverDirs === 0);

rmSync(join(here, ".selftest-tmp"), { recursive: true, force: true });
reset();
console.log(`\nok ${ok} / FAIL ${fail}`);
process.exit(fail === 0 ? 0 : 1);
