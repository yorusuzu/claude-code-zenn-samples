# VERIFIED（記事 20 の付属物）

> **状態: 2026-12-16（JST）に、本物の Claude Code 2.1.326 で 7 回起動して実測済み**（L8 の予備は使っていない。下の「本物の測定」）。道具の作成中は、本物の `claude` を 1 回も起動していません。

## 道具の確認（builder、偽の claude だけ。2026-12-16 JST）

- 環境: Windows 11 Home、Node.js v24.18.0、Git Bash（GNU bash 5.3.9、Git for Windows）。
- `node selftest.mjs` — ok 181 / FAIL 0。台帳・カウンタは試験用（`ledger.selftest.jsonl`、`.launch-count.selftest.json`）で、終わると消える。所要 約 1 分半。
- `node selftest.mjs --public-layout` — このフォルダを、一時フォルダに `git init` したリポジトリの根の直下にコピーして、そこで selftest を通した。ok 181 / FAIL 0。終わるとその一時フォルダを消した。
- `node run-u.mjs --dry-run` — L1 と U0・U1・U2・U0'・U1'・U1J の起動の文字列が検査を通り、偽物で、それぞれ B・S-1・S-1・B・S-1・J に分類された（偽物の既定は S-1 型）。「結果: すべて期待どおり」。本物の台帳・カウンタは変わらなかった。
- `node run-u.mjs --fake` — 試験用の台帳で L1〜L8 を本番と同じ順番・関門で通した（U1' は偽物で背景に回して無効にし、L8 で S-2 型・`message.id` の重複ありのやり直し）。偽物の決めごと 7 件が期待どおり、カウンタ 8 で 9 回目を拒否。追加の通し 7 件（親・子の Bash、Write、json の形式の Bash、usage なし、`result` 2 個、予算の上限）も期待どおり。「結果: すべて期待どおり」。
- `node run-u.mjs --write-commands` — `commands.md` を生成した（すべて †）。

### 偽物での確認で分かったこと（本物では未確認）

- `--output-format json` に `--verbose` を付けない形では、途中のツールの呼び出しが出力に出ない（偽物の決めごと）。そのため、止める条件は `permission_denials` から、終わった後にしか判定できない。本物の `-p` で、許可していないツールが `permission_denials` に記録されるかは未確認。
- 偽物の数字（トークン数・ドル額）は、道具を試すための値で、本物の値の予想ではない。

## 本物の測定（PM、2026-12-16）

### 環境

| 項目 | 値 |
|---|---|
| 日付（JST） | 2026-12-16（10 時台） |
| OS | Windows 11 Home |
| `claude --version`（L1） | 2.1.326 |
| `init` の版・モデル | 2.1.326・`claude-haiku-5-5`（stream-json の 5 回。json の L7 は `init` が出ない） |
| Git Bash の版 | GNU bash 5.3.9（Git for Windows） |
| Node.js の版 | v24.18.0 |

### 結果（1 回ずつの観察。「毎回」とは書かない）

入力側 = `input_tokens`・`cache_creation_input_tokens`・`cache_read_input_tokens`。output は判定に使わない（並べて記録するだけ）。

| 起動 | ケース | 終了コード | `result` | 分類（basis） | Agent | 重複（親・子） | (i) dedup/raw | (ii) dedup/raw | (iii) | (iv) | 入力側 result / modelUsage / 親 / 子 | output result / メッセージ | 費用（USD、推定値） | 間隔（秒） |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| L1 | `--version` | 0 | — | — | — | — | — | — | — | — | — | — | — | — |
| L2 | U0 | 0 | success 1 個 | B（dedup） | 0 | 1・0 | 一致／不一致 | 一致／不一致 | 一致 | 一致 | 45975 / 45975 / 45975 / 0 | 545 / 18 | 0.00252 | — |
| L3 | U1 | 0 | success 1 個 | **S-1**（dedup） | 1 | 1・1 | 一致／不一致 | **不一致**／不一致 | 一致（親＋子） | 一致 | 46574 / 52191 / 46574 / 5617 | 278 / 26＋20 | 0.00317 | 7.4 |
| L4 | U2 | 0 | success 1 個 | **S-1**（dedup） | 3 | 1・3 | 一致／不一致 | **不一致**／不一致 | 一致（親＋子） | 一致 | 97933 / 115015 / 97933 / 17082 | 917 / 38＋60 | 0.00479 | 8.6 |
| L5 | U0' | 0 | success 1 個 | B（dedup） | 0 | 1・0 | 一致／不一致 | 一致／不一致 | 一致 | 一致 | 45992 / 45992 / 45992 / 0 | 465 / 20 | 0.00248 | 4.9 |
| L6 | U1' | 0 | success 1 個 | **S-1**（dedup） | 1 | 1・1 | 一致／不一致 | **不一致**／不一致 | 一致（親＋子） | 一致 | 46634 / 52332 / 46634 / 5698 | 519 / 23＋20 | 0.00308 | 5.1 |
| L7 | U1J（json） | 0 | success（単一の JSON） | J | — | — | — | — | — | 一致 | 46630 / 52317 / — / — | 297 / — | 0.00297 | 7.3 |
| L8 | 予備 | 未使用 | — | — | — | — | — | — | — | — | — | — | — | — |

- 起動回数: 7／8（L8 は未使用）。費用の累計: 約 0.0190 USD（クライアント側の推定値。Pro の枠消費とは対応しない）。
- 止める条件の記録: なし。許可外のツールの呼び出しなし（親は Agent だけ、子は Read だけ）。G2 は通過。
- 無効になった起動とやり直し: なし。Agent の `run_in_background` はすべて false。
- `scanResidue()`（消し残し・台帳の検査）: 各起動の後に消し残し 0、台帳の検査で問題なし。
- 読み方の要点（1 回ずつの観察）:
  - サブエージェントを呼んだ U1・U1'・U2 で、`result.usage` の入力側は親のメッセージの合計（`message.id` の重複を除いたもの）と一致し、子の分（5617・5698・17082）は入っていなかった。`modelUsage` の入力側は親＋子と一致した。公式（Agent SDK の cost-tracking）の記述と同じ向き。
  - `total_cost_usd` は、すべての起動で `modelUsage` の `costUSD` の合計と一致した。
  - `message.id` の重複は、どの起動にもあった（親 1、子は Agent の回数と同じ数）。重複を除かずに足すと、どの突き合わせも一致しなかった。
  - メッセージごとの `output_tokens` の合計は、`result` の値よりずっと小さかった（例 U0: 18 と 545）。公式の「メッセージごとの output は仮の値」と同じ向き。
  - `--output-format json`（L7）でも、`usage`・`modelUsage`・`total_cost_usd` があり、`modelUsage` の入力側が `usage` より大きかった。
- `selftest` の再実行（測定の後）: ok 181 / FAIL 0（`REAL_STATUS` を書き換え、`commands.md` を再生成した後）。
