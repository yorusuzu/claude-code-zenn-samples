// check-files.mjs
// Q3 で書かれるはずのファイル（a1.txt ほか）の有無を出す。
// 「無い」が意味を持つのは、起動が最後まで進んだとき（result がある）だけ。--stream を渡すと summarize-stream.mjs で確かめ、
// 最後まで進んでいなければ、「無い」を「未確認」と表示する（記事 A の README と同じ注意）。
// 使い方: node check-files.mjs <フォルダ> [--present a3.txt ...] [--absent a1.txt a2.txt a4.txt] [--stream <出力ファイル>]
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { summarizeStream } from "./summarize-stream.mjs";

export function checkFiles(dir, { present = [], absent = [], completed = null } = {}) {
  const names = [...present, ...absent];
  if (names.some((n) => !/^[A-Za-z0-9._-]{1,40}$/.test(n))) throw new Error("ファイル名は英数字・ . _ - だけです（相対パスの区切りは使わない）");
  const exists = Object.fromEntries(names.map((n) => [n, existsSync(join(dir, n))]));
  const rows = names.map((n) => {
    const expected = present.includes(n);
    const has = exists[n];
    // 「無い」は、最後まで進んだことが確かめられたときだけ意味を持つ
    const meaningful = has || completed === true;
    return { name: n, expected: expected ? "あり" : "なし", actual: has ? "あり" : meaningful ? "なし" : "未確認（起動が最後まで進んだか不明）", matches: meaningful ? has === expected : null };
  });
  return { completed, rows };
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  const a = process.argv.slice(2);
  const dir = a[0];
  if (!dir) {
    console.log("使い方: node check-files.mjs <フォルダ> [--present 名前...] [--absent 名前...] [--stream <出力ファイル>]");
    process.exit(2);
  }
  const grab = (flag) => {
    const i = a.indexOf(flag);
    if (i < 0) return [];
    const out = [];
    for (let j = i + 1; j < a.length && !a[j].startsWith("--"); j += 1) out.push(a[j]);
    return out;
  };
  const sf = grab("--stream")[0];
  const completed = sf ? summarizeStream(readFileSync(sf, "utf8")).result !== null : null;
  const r = checkFiles(dir, { present: grab("--present"), absent: grab("--absent"), completed });
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.rows.every((x) => x.matches === true) ? 0 : 1);
}
