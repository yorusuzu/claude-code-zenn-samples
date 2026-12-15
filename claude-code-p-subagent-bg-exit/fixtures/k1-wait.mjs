// k1-wait.mjs（記事 19 の「長いコマンド」。固定のスクリプト。実行器が使い捨てフォルダにコピーし、起動の前後でハッシュを確かめる）
// 使い方: node k1-wait.mjs <秒>        秒は 1〜130 の整数（先頭が 0 の数・符号・小数は拒否）
//   1. k1-start.txt に開始時刻（Date.now()、ミリ秒）を書く
//   2. <秒> 待つ
//   3. k1-done.txt に完了時刻（Date.now()、ミリ秒）を書き、1 行を標準出力に出す
// 書く場所は、このスクリプトと同じフォルダ。ネットワーク・ほかのファイルの読み書き・子プロセスは無い。
// K1_WAIT_UNIT_MS（試験用）: 「1 秒」の長さをミリ秒で縮める（10〜1000、既定 1000）。偽の claude の自己検査だけが使う。
//   実行器の子の環境は許可リスト方式なので、本物の起動では設定されない。
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = dirname(fileURLToPath(import.meta.url));
const arg = process.argv[2];
const secs = /^[1-9][0-9]{0,2}$/.test(arg ?? "") ? Number(arg) : NaN;
if (process.argv.length !== 3 || !(secs >= 1 && secs <= 130)) {
  console.error("usage: node k1-wait.mjs <seconds: integer 1-130>");
  process.exit(2);
}
const unitEnv = process.env.K1_WAIT_UNIT_MS;
const unit = unitEnv === undefined ? 1000 : Number(unitEnv);
if (!Number.isInteger(unit) || unit < 10 || unit > 1000) {
  console.error("K1_WAIT_UNIT_MS must be an integer 10-1000");
  process.exit(2);
}
writeFileSync(join(dir, "k1-start.txt"), String(Date.now()));
setTimeout(() => {
  writeFileSync(join(dir, "k1-done.txt"), String(Date.now()));
  console.log(`k1-wait: done after ${secs} units`);
}, secs * unit);
