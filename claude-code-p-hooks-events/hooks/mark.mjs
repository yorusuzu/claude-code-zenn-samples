// hooks/mark.mjs（記事 21 の印の hook。作者 yorusuzu、MIT License）
// 引数のイベント名と時刻（エポックからのミリ秒）を、使い捨てフォルダの marks/events.tsv に 1 行追記するだけ。
// 標準入力は読まない。標準出力・標準エラーには何も出さない。終了コードは常に 0。絶対パス・環境変数・入力の中身は書かない。
// marks/ フォルダは実行器が先に作る（無ければ何も書かずに終わる）。
import { appendFileSync } from "node:fs";

const arg = process.argv[2];
const event = typeof arg === "string" && /^[A-Za-z]{1,32}$/.test(arg) ? arg : "Other";
try {
  appendFileSync(new URL("../marks/events.tsv", import.meta.url), `${event}\t${Date.now()}\n`);
} catch {
  // 書けなくても何もしない（claude の動きを変えない）
}
process.exitCode = 0;
