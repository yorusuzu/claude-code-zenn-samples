// sandbox.mjs
// 記事 21（claude -p で hooks のどのイベントが発火するか）: 記事 20 の samples/claude-code-p-usage-subagent/sandbox.mjs（同じ作者、MIT License）をコピーし、接頭辞を k21- に変えたもの（import で共有しない）。
// 記事 20（claude -p の usage とサブエージェント）: 記事 18 の samples/claude-code-agents-flag-json/sandbox.mjs（同じ作者、MIT License。リポジトリの根を .git を上へたどって決める 12/14 の修正版）をコピーし、接頭辞を k20- に変えたもの（import で共有しない）。
// 記事 18（claude --agents の JSON）: 記事 16 の samples/claude-code-p-unattended-checklist/sandbox.mjs（同じ作者、MIT License）をコピーし、接頭辞を k2a- に変えたもの（import で共有しない）。
// 記事 16（claude -p 無人実行チェックリスト）: 記事 15 の samples/claude-code-p-untrusted-folder/sandbox.mjs（同じ作者、MIT License）を変えずにコピーしたもの（import で共有しない）。
// 以下は記事 15 の版の説明。
// 記事 15（未信頼フォルダの claude -p）: 記事 14 の samples/claude-code-code-mode-repl/sandbox.mjs（同じ作者、MIT License）を変えずにコピーしたもの（import で共有しない）。
// 以下は記事 14 の版の説明。
// 記事 14（Code Mode の実測）: 記事 13 の samples/claude-code-parent-skills-commands/sandbox.mjs（同じ作者、MIT License）をコピーし（import で共有しない）、
// 接頭辞を cmr- に変えたもの。ほかは変えていない。以下は記事 13 の版の説明。
// 記事 13: 記事 11 の samples/claude-code-subfolder-claude-md-loading/sandbox.mjs（同じ作者、MIT License）をコピーし（import で共有しない）、
// 接頭辞を psc- に変え、次を足したもの。
//   - 作る場所を「一時フォルダの直下」か「ドライブの根の直下」から選べる（createSandbox(tag, { base: "root" })。plans 17.5 の代わりの場所）
//   - 消す前に、読み取り専用の属性を外す（git init が作るファイルに付くことがある）
//   - ~/.claude の下のパスは、ファイルシステムに触れる前に、パスの文字列だけで拒否する（存在の確認もしない）
// 以下は記事 11 の版の説明。
// 記事 10 の samples/claude-code-file-modified-since-read/sandbox.mjs（同じ作者、MIT License）をコピーし（import で共有しない）、
// 接頭辞を mcm- に変え、作業フォルダを使い捨てフォルダそのもの（sb.project === sb.root。config は作らない）にしたもの。
// 記事 10 の版は、記事 9 の samples/claude-code-selected-model-issue/sandbox.mjs に appendIn / readIn / mtimeIn を足したもの。
// 使い捨てのプロジェクトを os.tmpdir()（Windows では %TEMP%）の下に作り、消す。
// 書き込み・削除の前に、対象が使い捨てフォルダの中であることを検査する（外なら例外。止める条件 2）。
//   createSandbox(tag)          %TEMP%\mcm-<tag>-XXXXXX\ を作る。このフォルダそのものが作業フォルダ
//   writeIn(sb, rel, data)      sb の中にだけ書く（data は文字列か Buffer。バイト列をそのまま書く）
//   removeSandbox(sb)           sb を消す（接頭辞と親フォルダを確かめてから）
//   scanResidue({ textFiles })  消し残しのフォルダと、保存したテキストの秘密情報の形を調べる
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, statSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, parse, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { scanSecrets } from "./redact.mjs";

export const SANDBOX_PREFIX = "k21-";
// 使い捨てフォルダを作ってよい場所（この直下にだけ作り、この直下のものだけを消す）
export const BASES = { tmp: resolve(tmpdir()), root: parse(resolve(tmpdir())).root };
const here = dirname(fileURLToPath(import.meta.url));

// このフォルダを含む git リポジトリの根（上へたどって最初に .git がある場所）。見つからなければこのフォルダ自身。
// 測定（2026-12-14、L1〜L7）の後に変更: 測定のときは resolve(here, "..", "..") と決め打ちしていたため、リポジトリの根の直下に置くと
// ドライブの根が「書いてはいけない場所」になり、%TEMP% の下の使い捨てフォルダまで拒否していた。
function repoRootOf(dir) {
  for (let cur = dir; ; ) {
    if (existsSync(join(cur, ".git"))) return cur;
    const up = dirname(cur);
    if (up === cur) return dir;
    cur = up;
  }
}

// 書いてはいけない場所（念のための二重の検査）
const FORBIDDEN = [join(homedir(), ".claude"), join(homedir(), ".claude.json"), repoRootOf(here)];

export class SandboxError extends Error {}

function isInside(parent, child) {
  const rel = relative(resolve(parent), resolve(child));
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function real(p) {
  // まだ無いパスは、在る親までたどって realpath を取る（シンボリックリンク・ジャンクション対策）
  let cur = resolve(p);
  const rest = [];
  while (!existsSync(cur)) {
    rest.unshift(cur.slice(dirname(cur).length).replace(/^[\\/]/, ""));
    const up = dirname(cur);
    if (up === cur) break;
    cur = up;
  }
  return join(realpathSync.native(cur), ...rest);
}

// パスの文字列だけで見る（ファイルシステムに触れない）
function forbiddenByString(p) {
  const t = resolve(p);
  return FORBIDDEN.some((f) => t.toLowerCase() === resolve(f).toLowerCase() || isInside(f, t));
}

export function assertInSandbox(sb, p) {
  if (forbiddenByString(p)) throw new SandboxError(`禁止の場所への操作を拒否しました（止める条件 2/3）`);
  const target = real(p);
  const root = real(sb.root);
  if (!isInside(root, target)) throw new SandboxError(`使い捨てフォルダの外への操作を拒否しました（止める条件 2）`);
  for (const f of FORBIDDEN) {
    if (target === resolve(f) || isInside(f, target)) throw new SandboxError(`禁止の場所への操作を拒否しました（止める条件 2/3）`);
  }
  return target;
}

export function createSandbox(tag, { base = "tmp" } = {}) {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(tag)) throw new SandboxError(`tag に使えない文字があります: ${tag}`);
  const where = BASES[base];
  if (!where) throw new SandboxError(`base は tmp か root です: ${base}`);
  const root = mkdtempSync(join(where, `${SANDBOX_PREFIX}${tag}-`));
  if (resolve(dirname(root)) !== where) throw new SandboxError("決めた場所の直下に作られませんでした");
  return { root, project: root, tag, base };
}

// 読み取り専用の属性を外す（シンボリックリンク・ジャンクションはたどらない）
function clearReadOnly(dir) {
  for (const n of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, n.name);
    if (n.isSymbolicLink()) continue;
    if (n.isDirectory()) {
      chmodSync(p, 0o777);
      clearReadOnly(p);
    } else chmodSync(p, 0o666);
  }
}

export function writeIn(sb, rel, data) {
  if (isAbsolute(rel)) throw new SandboxError("writeIn には相対パスを渡してください");
  const target = assertInSandbox(sb, join(sb.project, rel));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, data);
  return target;
}

// 追記。中身は文字列か Buffer。
export function appendIn(sb, rel, data) {
  if (isAbsolute(rel)) throw new SandboxError("appendIn には相対パスを渡してください");
  const target = assertInSandbox(sb, join(sb.project, rel));
  appendFileSync(target, data);
  return target;
}

export function readIn(sb, rel) {
  if (isAbsolute(rel)) throw new SandboxError("readIn には相対パスを渡してください");
  return readFileSync(assertInSandbox(sb, join(sb.project, rel)));
}

// 更新時刻（ミリ秒）。記録用
export function mtimeIn(sb, rel) {
  return statSync(assertInSandbox(sb, join(sb.project, rel))).mtimeMs;
}

export function mkdirIn(sb, rel) {
  const target = assertInSandbox(sb, join(sb.project, rel));
  mkdirSync(target, { recursive: true });
  return target;
}

export function removeSandbox(sb) {
  const root = resolve(sb.root);
  const parent = resolve(dirname(root));
  if (!Object.values(BASES).includes(parent)) throw new SandboxError("一時フォルダかドライブの根の直下ではないので消しません");
  const name = basename(root);
  if (!name.startsWith(SANDBOX_PREFIX)) throw new SandboxError("接頭辞が違うので消しません");
  if (!existsSync(root)) return;
  if (lstatSync(root).isSymbolicLink()) throw new SandboxError("リンクなので消しません");
  clearReadOnly(root);
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

// 消し残しの検査。leftoverDirs は %TEMP% 直下とドライブの根の直下の cmr- で始まるフォルダの数（名前は返さない）。
// textFiles を渡すと、その中身を scanSecrets() で調べ、見つかった種類だけを返す。
export function scanResidue({ textFiles = [], foreignAgentNames = [] } = {}) {
  const leftover = [];
  for (const b of new Set(Object.values(BASES))) {
    try {
      leftover.push(...readdirSync(b).filter((n) => n.startsWith(SANDBOX_PREFIX)));
    } catch {
      // 読めなければ数えない
    }
  }
  const secretHits = {};
  for (const f of textFiles) {
    const found = scanSecrets(readFileSync(f, "utf8"), { foreignAgentNames });
    if (found.length) secretHits[relative(here, f)] = found;
  }
  return { leftoverDirs: leftover.length, secretHits, clean: leftover.length === 0 && Object.keys(secretHits).length === 0 };
}

// CLI: node sandbox.mjs --scan [ファイル…]   消し残しと秘密情報の形を表示する
//      node sandbox.mjs --self-test           作る・書く・外への書き込みの拒否・消す、を確かめる
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === "--scan") {
    const r = scanResidue({ textFiles: args.slice(1).map((f) => resolve(f)) });
    console.log(JSON.stringify(r));
    process.exit(r.clean ? 0 : 1);
  } else if (args[0] === "--self-test") {
    const sb = createSandbox("selftest");
    const results = [];
    writeIn(sb, "note.txt", "AAA\n");
    appendIn(sb, "note.txt", "DDD\n");
    results.push(["中に書ける・追記できる", readIn(sb, "note.txt").toString() === "AAA\nDDD\n"]);
    for (const [label, rel, fn] of [["親への脱出", "../../escape.txt", writeIn], ["絶対パス", join(homedir(), "x.txt"), writeIn], ["追記での脱出", "../../outside.txt", appendIn]]) {
      let refused = false;
      try {
        fn(sb, rel, "x");
      } catch (e) {
        refused = e instanceof SandboxError;
      }
      results.push([`${label}を拒否`, refused]);
    }
    let refused = false;
    try {
      assertInSandbox(sb, join(homedir(), ".claude", "agents", "a.md"));
    } catch (e) {
      refused = e instanceof SandboxError;
    }
    results.push(["~/.claude を拒否（パスの文字列だけで。存在の確認もしない）", refused]);
    writeIn(sb, "ro/locked.txt", "x");
    chmodSync(join(sb.project, "ro", "locked.txt"), 0o444);
    removeSandbox(sb);
    results.push(["読み取り専用のファイルがあっても消せた", !existsSync(sb.root)]);
    for (const [k, v] of results) console.log(`${v ? "OK" : "NG"} ${k}`);
    process.exit(results.every(([, v]) => v) ? 0 : 1);
  } else {
    console.log("使い方: node sandbox.mjs --scan [ファイル…] | --self-test");
  }
}
