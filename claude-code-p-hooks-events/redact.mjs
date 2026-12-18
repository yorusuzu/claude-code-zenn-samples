// redact.mjs
// 記事 21（claude -p で hooks のどのイベントが発火するか）: 記事 20 の samples/claude-code-p-usage-subagent/redact.mjs（同じ作者、MIT License）をコピーし、自作の接頭辞を zz-a21- に変えたもの（import で共有しない）。
// 記事 20（claude -p の usage とサブエージェント）: 記事 18 の samples/claude-code-agents-flag-json/redact.mjs（同じ作者、MIT License）をコピーし、自作の接頭辞を zz-a20- に変えたもの（import で共有しない）。
// 記事 18: 記事 16 の samples/claude-code-p-unattended-checklist/redact.mjs（同じ作者、MIT License）をコピーし、組み込みエージェント名と自作の接頭辞（zz-a18-）だけを変えたもの（import で共有しない）。
// 記事 16（claude -p 無人実行チェックリスト）: 記事 15 の samples/claude-code-p-untrusted-folder/redact.mjs（同じ作者、MIT License）を変えずにコピーしたもの（import で共有しない）。
// 以下は記事 15 の版の説明。
// 表示・保存する抜粋に通す置換と、置換後の検査。
// 記事 15（未信頼フォルダの claude -p）: 記事 14 の samples/claude-code-code-mode-repl/redact.mjs（同じ作者、MIT License）を変えずにコピーしたもの（import で共有しない）。
// 記事 15 では合言葉を使わない。フィクスチャの env の値（架空）は、run-probe.mjs の側で出力と台帳に無いことを確かめる。
// 以下は記事 14 の版の説明。記事 14 の版は、記事 13 の samples/claude-code-parent-skills-commands/redact.mjs を変えずにコピーしたもの。
// 以下は記事 13 の版の説明。
// 記事 13: 記事 11 の samples/claude-code-subfolder-claude-md-loading/redact.mjs（同じ作者、MIT License）をコピーしたもの（import で共有しない）。
// 足したもの: probeOnly()（zz-probe- で始まる名前だけを残す）、ドライブの根からの絶対パス（C:\psc-… など）の置換と検査。
// 記事 11: 記事 10 の samples/claude-code-file-modified-since-read/redact.mjs（同じ作者、MIT License）をコピーしたもの（import で共有しない）。
// 測定用のサブエージェント名 probe は BUILTIN_AGENTS に足した（伏せない）。
// 以下は記事 10 の版の説明。記事 9 の samples/claude-code-selected-model-issue/redact.mjs（同じ作者、MIT License）をコピーし、
// buildRedactor({ work }) を足したもの（import で共有しない）。work に渡した作業フォルダのパスは <work> に置き換える。
// 記事 9 の版は、記事 8 の samples/claude-code-agent-type-not-found/redact.mjs を変えずにコピーしたもの。
// モデル名（haiku、claude-haiku-5-5、zz- で始まるテスト用の名前を含む）は、わざと伏せない。読者が辿るための情報で、秘匿情報ではない。
// 下の uuid・メール・キーの形はモデル名に当たらない（README の自己検査で確かめる）。
// 記事 8 の版は、samples/claude-code-subagent-errors/redact.mjs（同じ作者、MIT License）をもとに、次を足したもの。
//   - git の global の user.name / user.email（値は表示しない。置換の対象にするだけ）
//   - 絶対パスの形（C:\Users\…、/c/Users/…、/home/…、/Users/…）の置換
//   - エージェント名の置換: 組み込みと zz-probe- で始まる名前以外を <user-agent> にする
//   - scanSecrets(): 置換後に残ってはいけない形を調べ、見つかった「種類」だけを返す（値は返さない）
import { execFileSync } from "node:child_process";
import { homedir, tmpdir, userInfo } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// 組み込みのエージェント（2.1.293 の init で見えた名前。T3 で 2.1.305 の名前に合わせて直す）
export const BUILTIN_AGENTS = ["claude", "Explore", "general-purpose", "Plan", "statusline-setup"];
export const PROBE_PREFIX = "zz-a21-";

// init の skills / slash_commands / agents や、initialize の commands / agents から、zz-probe- で始まる名前だけを残す。
// 文字列のほか、{ name } の形の要素も受け付ける。ほかの名前は返り値に入れない（保持も表示もしない）。
// 「sub:zz-probe-s」のように、区切り（:）の後ろが zz-probe- で始まる名前も残す（入れ子の名前の付け方が版で分からないため）。
// 同じ名前が 2 回出たら 2 回残す（同名のケース L07 で、1 つにまとめられたかを見るため）。並びは名前順。
const PROBE_NAME = /^(?:[A-Za-z0-9_-]{1,40}:){0,3}zz-probe-[A-Za-z0-9_-]{1,40}$/;
export function probeOnly(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const x of list) {
    const n = typeof x === "string" ? x : x && typeof x.name === "string" ? x.name : "";
    if (PROBE_NAME.test(n)) out.push(n);
  }
  return out.sort();
}

export function isOwnAgentName(name) {
  return BUILTIN_AGENTS.includes(name) || name.startsWith(PROBE_PREFIX);
}

function gitGlobal(key) {
  try {
    return execFileSync("git", ["config", "--global", "--get", key], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

// 置換の対象になる「既知の値」。値そのものは外に出さない。
function knownValues() {
  let name = "";
  try {
    name = userInfo().username;
  } catch {
    // 取れなければ飛ばす
  }
  return [
    [tmpdir(), "<tmp>"],
    [homedir(), "<home>"],
    [gitGlobal("user.name"), "<git-name>"],
    [gitGlobal("user.email"), "<email>"],
    [name, "<user>"],
  ].filter(([v]) => typeof v === "string" && v.length >= 3);
}

// foreignAgentNames: `claude agents` の出力などで見えた、自作でない名前（名前だけ。定義の中身は読まない）
// work: 作業フォルダ（使い捨てフォルダの project）の絶対パス。長いものから置換するので <tmp> より先に効く
export function buildRedactor({ foreignAgentNames = [], work = [] } = {}) {
  const pairs = [];
  const works = (Array.isArray(work) ? work : [work]).filter((w) => typeof w === "string" && w.length >= 3).map((w) => [w, "<work>"]);
  for (const [value, label] of [...works, ...knownValues()]) {
    pairs.push([value, label]);
    pairs.push([value.replace(/\\/g, "/"), label]);
    pairs.push([value.replace(/\\/g, "\\\\"), label]);
    // Git Bash 形式（/c/Users/...）
    const m = value.match(/^([A-Za-z]):\\(.*)$/);
    if (m) pairs.push([`/${m[1].toLowerCase()}/${m[2].replace(/\\/g, "/")}`, label]);
  }
  pairs.sort((a, b) => b[0].length - a[0].length);
  const agents = [...new Set(foreignAgentNames)].filter((n) => n && !isOwnAgentName(n)).sort((a, b) => b.length - a.length);
  return (text) => {
    let s = String(text);
    for (const [from, to] of pairs) s = s.split(from).join(to);
    s = s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>");
    s = s.replace(/sk-ant-[A-Za-z0-9_-]*/g, "<api-key>");
    s = s.replace(/Bearer\s+[^\s"',;]+/gi, "Bearer <token>");
    s = s.replace(/eyJ[A-Za-z0-9_-]{8,}(\.[A-Za-z0-9_-]+)*/g, "<jwt>");
    s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>");
    // API のリクエスト ID（T10 で追加。T5 までは台帳を書いたあとに置換していた）
    s = s.replace(/\breq_[A-Za-z0-9]+/g, "req_<省略>");
    // 置換し残した絶対パス（別のドライブ、別の利用者など）
    s = s.replace(/[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"'<>]+/gi, "<other-home>");
    s = s.replace(/\/(?:[a-z]\/)?(?:Users|home)\/[^\/\s"'<>]+/g, "<other-home>");
    // ドライブの根からの絶対パス（使い捨てフォルダをドライブの根に作る場合など）
    s = s.replace(/(?<![A-Za-z0-9])[A-Za-z]:[\\/]+[^\s"'<>]*/g, "<abs-path>");
    for (const n of agents) s = s.replace(new RegExp(`(?<![A-Za-z0-9_-])${escapeRe(n)}(?![A-Za-z0-9_-])`, "g"), "<user-agent>");
    return s;
  };
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// 置換後の文字列に残ってはいけない形。見つかった種類の名前だけを返す。
export function scanSecrets(text, { foreignAgentNames = [] } = {}) {
  const s = String(text);
  const found = [];
  if (/sk-ant-/i.test(s)) found.push("sk-ant-");
  if (/Bearer\s+(?!<token>)\S/i.test(s)) found.push("Bearer");
  if (/eyJ[A-Za-z0-9_-]{8,}/.test(s)) found.push("eyJ");
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(s)) found.push("email");
  if (/[A-Za-z]:[\\/]+Users[\\/]/i.test(s) || /\/(?:[a-z]\/)?(?:Users|home)\/[A-Za-z0-9]/.test(s)) found.push("absolute-home-path");
  if (/(?<![A-Za-z0-9])[A-Za-z]:[\\/]/.test(s)) found.push("absolute-path");
  if (/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(s)) found.push("uuid");
  for (const [value, label] of knownValues()) {
    if (label === "<tmp>" || label === "<home>") continue; // 絶対パスの検査で見る
    if (s.toLowerCase().includes(value.toLowerCase())) found.push(`known-value${label}`);
  }
  for (const n of foreignAgentNames) if (n && !isOwnAgentName(n) && s.includes(n)) found.push("user-agent-name");
  return [...new Set(found)];
}

// CLI: node redact.mjs < 入力  → 置換した結果を標準出力へ。--check で scanSecrets の結果だけを出す
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const chunks = [];
  process.stdin.on("data", (c) => chunks.push(c));
  process.stdin.on("end", () => {
    const text = Buffer.concat(chunks).toString("utf8");
    if (process.argv.includes("--check")) {
      const found = scanSecrets(text);
      console.log(found.length ? `残り: ${found.join(", ")}` : "残りなし");
      process.exit(found.length ? 1 : 0);
    }
    process.stdout.write(buildRedactor()(text));
  });
}
