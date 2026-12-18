// check-parents.mjs
// 記事 21（claude -p で hooks のどのイベントが発火するか）: 記事 20 の samples/claude-code-p-usage-subagent/check-parents.mjs（同じ作者、MIT License）を変えずにコピーしたもの（接頭辞の説明は k21- に読み替える）（import で共有しない）。
// 記事 20（claude -p の usage とサブエージェント）: 記事 18 の samples/claude-code-agents-flag-json/check-parents.mjs（同じ作者、MIT License）を変えずにコピーしたもの（接頭辞の説明は k20- に読み替える）（import で共有しない）。
// 記事 18: 記事 16 の同名のファイル（同じ作者、MIT License）をコピーしたもの（接頭辞の説明だけ k2a- に読み替える）（import で共有しない）。
// 記事 16（claude -p 無人実行チェックリスト）: 記事 15 の samples/claude-code-p-untrusted-folder/check-parents.mjs（同じ作者、MIT License）を変えずにコピーしたもの（import で共有しない）。
// 以下は記事 15 の版の説明。
// 記事 15（未信頼フォルダの claude -p）の 6.3 節の確認の 1 つ。費用 0。claude を使わず、node の fs.existsSync だけで見る。
// 記事 14 の samples/claude-code-code-mode-repl/check-parents.mjs（同じ作者、MIT License）を変えずにコピーしたもの（import で共有しない）。
// 以下は記事 14 の版の説明。記事 14 の版は、記事 13 の samples/claude-code-parent-skills-commands/check-parents.mjs の
// 見る名前と接頭辞を変えたもの。
//
// 使い捨てフォルダ（cmr-…）を作る場所の「上」に、次の名前が「あるか」だけを見る。中身は開かない。
//   .git、CLAUDE.md、.claude
// ホームの階層では .git と CLAUDE.md だけを見る。ホーム直下の .claude は、存在の確認もしない（「見ていない」と出す）。
// フォルダ名・絶対パスは表示しない。階層番号（0 = 使い捨てフォルダを作る場所、1 = その親、…）と真偽だけを出す。
//
// 候補は 2 つ。
//   tmp  一時フォルダ（os.tmpdir()）の直下に cmr- を作る（第一の候補）
//   root ドライブの根の直下に cmr- を作る（tmp の上に .git があるときの代わり）
// どちらの上にも .git があれば「git の外」を作れない。止めて報告する。
//
// 使い方: node check-parents.mjs [--json]
import { existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const LABELS = [".git", "CLAUDE.md", ".claude"];
const HOME_SKIP = new Set([".claude"]);

function same(a, b) {
  return resolve(a).toLowerCase() === resolve(b).toLowerCase();
}

// start から根までを上へたどる。各階層は { level, isHome, found: { ラベル: true | false | null } }。null は「見ていない」。
export function walkUp(start) {
  const home = resolve(homedir());
  const rows = [];
  let dir = resolve(start);
  let level = 0;
  for (;;) {
    const isHome = same(dir, home);
    // ~/.claude の中を始点にしない（念のため。tmpdir がそこにあることはない）
    if (dir.toLowerCase().startsWith(join(home, ".claude").toLowerCase())) throw new Error("~/.claude の下はたどりません（止める条件 3）");
    const found = {};
    for (const label of LABELS) found[label] = isHome && HOME_SKIP.has(label) ? null : existsSync(join(dir, label));
    rows.push({ level, isHome, found });
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
    level += 1;
  }
  return rows;
}

export function summarize(rows) {
  const gitAbove = rows.some((r) => r.found[".git"] === true);
  const claudeDirAbove = rows.some((r) => r.found[".claude"] === true);
  const claudeMdAbove = rows.some((r) => r.found["CLAUDE.md"] === true);
  return { gitAbove, claudeDirAbove, claudeMdAbove, outsideGitPossible: !gitAbove };
}

// 候補を順に見て、使える場所（"tmp" か "root"）を返す。どちらもだめなら null。
export function checkParents() {
  const tmpRows = walkUp(tmpdir());
  const tmp = summarize(tmpRows);
  const driveRoot = parse(resolve(tmpdir())).root;
  const rootRows = walkUp(driveRoot);
  const root = summarize(rootRows);
  let base = null;
  if (tmp.outsideGitPossible) base = "tmp";
  else if (root.outsideGitPossible) base = "root";
  return { tmp: { rows: tmpRows, ...tmp }, root: { rows: rootRows, ...root }, base };
}

function fmt(v) {
  return v === null ? "見ていない" : String(v);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = checkParents();
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(r));
  } else {
    for (const [key, title] of [["tmp", "候補 tmp（一時フォルダの直下に cmr- を作る）"], ["root", "候補 root（ドライブの根の直下に cmr- を作る）"]]) {
      console.log(`${title}。階層 0 = 作る場所、数字が大きいほど上、最後が根`);
      for (const row of r[key].rows) {
        console.log(`  階層 ${row.level}${row.isHome ? "（ホーム）" : ""}: ${LABELS.map((l) => `${l}=${fmt(row.found[l])}`).join(" ")}`);
      }
      console.log(`  上に .git: ${r[key].gitAbove}、上に CLAUDE.md: ${r[key].claudeMdAbove}、上に .claude: ${r[key].claudeDirAbove}`);
    }
    console.log(r.base ? `使う場所: ${r.base}（「git の外」を作れる）` : "どちらの候補の上にも .git がある。「git の外」を作れない（止めて報告する）");
  }
  process.exit(r.base ? 0 : 1);
}
