# VERIFIED（記事 19 の付属物）

> **状態: 2026-12-15（JST）に、本物の Claude Code 2.1.326 で 8 回起動して実測済み**（下の「環境」以降）。道具の作成中は、本物の `claude` を 1 回も起動していません。

## 道具の確認（builder、偽の claude だけ。2026-12-15）

- 環境: Windows 11、Node.js v24.18.0、Git Bash（GNU bash 5.3.9、cygwin 版の Git for Windows）、Windows PowerShell 5.1（5.1.26100）。
- `node selftest.mjs` — 結果は ok 194 / FAIL 0（通常の配置と、公開リポジトリと同じ配置の両方）。台帳・カウンタは試験用（`ledger.selftest.jsonl`、`.launch-count.selftest.json`）で、終わると消える。
- `node selftest.mjs --public-layout` — このフォルダを、一時フォルダに `git init` したリポジトリの根の直下にコピーして、そこで selftest を通した（終わるとその一時フォルダを消した）。
- `node run-k1.mjs --dry-run`・`node run-k1.mjs --fake` — 偽の `claude` で、C0・C1・C2・C3・C1'（PowerShell）・C5・予備の 130 秒を通し、偽物の決めごとが期待どおりになった。
- 偽の `claude` で分かったこと（本物では未確認）:
  - 偽の `claude`（PowerShell の関数）には、引用符なしの `project,local` がコンマの配列として 2 つの引数（`project` と `local`）に分かれて届く。単一引用符で囲むと 1 つで届く。なお、実行ファイル（node.exe で確認）には、Windows PowerShell 5.1 でも囲まずに 1 つの引数で届く（PM が 2026-12-15 に確認）。この道具の起動の文字列は、両方のシェルで囲んでいる。
  - 単一引用符で囲んだ許可の文字列（`'Bash(node k1-wait.mjs 10)'`。空白と括弧を含み、二重引用符を含まない）と、`--agents agents.json`（ファイルパス渡し）は、PowerShell 5.1 から、Git Bash と同じ引数の数・同じ値で届いた。`$env:BASH_DEFAULT_TIMEOUT_MS = '3000'; ` の前置も届き、C0 では親の環境変数が子に渡らない。
  - 偽物の Node の引数の解釈での観察で、本物の `claude.exe` が同じとは限らない（`commands.md` では †）。

## 環境（PM、2026-12-15）

| 項目 | 値 |
|---|---|
| 日付（JST） | 2026-12-15（1 時台〜2 時台） |
| OS | Windows 11 Home |
| `claude --version`（L1） | 2.1.326（`init` の版も 2.1.326、モデルは `claude-haiku-5-5`） |
| Git Bash の版 | GNU bash 5.3.9（Git for Windows） |
| PowerShell の版 | Windows PowerShell 5.1.26100 |
| Node.js の版 | v24.18.0 |

## 結果（PM。1 回ずつの観察。「毎回」とは書かない）

時間は、起動からのミリ秒です（台帳の要約。`tool_result` までは、Bash の `tool_use` の到着からの差）。「完了マーカー」は `k1-done.txt` に書かれた時刻で、「なし」は終了後の観察窓 25 秒の間にも書かれなかったことを意味します。

| 起動 | ケース | 経由 | 環境変数 | コマンド | 分類 | `tool_result` まで | 背景に移った旨 | 終了 | 完了マーカー | 終了コード | `result` | 費用（USD） |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| L1 | `--version` | Git Bash | — | — | — | — | — | — | — | 0 | — | — |
| L2 | C0（旧い依頼文） | Git Bash | なし | （`node k1-wait.mjs 3 .` を試みた） | 無効 | 495 ms（エラー） | なし | 6118 | なし | 1（道具が止めた） | なし | 不明（予算の上限 0.04） |
| L3 | C0（やり直し、L8 の予備を使用） | Git Bash | なし | `node k1-wait.mjs 3` | R-A | 3695 ms | なし | 12035 | 7290 | 0 | success 1 個 | 0.0035 |
| L4 | C1 | Git Bash | 3000 | `node k1-wait.mjs 10` | **R-B** | 3568 ms | あり（3s） | 12960 | **なし** | 0 | success 1 個 | 0.0063 |
| L5 | C2 | Git Bash | 30000 | `node k1-wait.mjs 10` | R-A | 10585 ms | なし | 19831 | 14515 | 0 | success 1 個 | 0.0063 |
| L6 | C3 | Git Bash | 3000 | `node k1-wait.mjs 10` | R-A | 3370 ms | あり（3s） | 18056 | 14403 | 0 | success 1 個 | 0.0040 |
| L7 | C1' | PowerShell 5.1 | 3000 | `node k1-wait.mjs 10` | **R-B** | 3488 ms | あり（3s） | 13005 | **なし** | 0 | success 1 個 | 0.0032 |
| L8 | C5（メインの会話） | Git Bash | 3000 | `node k1-wait.mjs 10` | R-A | 3412 ms | あり（3s） | 14758 | 12249 | 0 | success **2 個** | 0.0029 |

- 起動回数は 8／8 で、予備は残っていません。費用の累計は約 0.026 USD に、L2 の不明分（予算の上限 0.04 USD）が加わります。いずれもクライアント側の推定値で、Pro の枠消費とは対応しません。
- 共通の観察:
  - Agent の `run_in_background` は、すべて false でした。
  - Bash の `timeout`・`run_in_background` の指定は、どの起動にもありませんでした。
  - 許可の拒否（`permission_denials`）は、L3 以降すべて 0 件でした。
  - 観察窓の間に `node k1-wait.mjs` のプロセスは、どの起動でも 0 でした。
  - stderr の `Waiting for background work to finish` は、どの起動でも出ませんでした。stderr はファイルに保存しており、端末ではありません。
  - `k1-start.txt` は、L3〜L8 のすべてで書かれていました。
- **C1・C1'（R-B）**:
  - コマンドは起動から約 4.4 秒（PowerShell では約 5.1 秒）に始まりました（`k1-start.txt`）。背景に移った旨の `tool_result` は、起動から 7283 ms（PowerShell では 8065 ms）に返りました。Bash の `tool_use` の到着からは約 3.5 秒後です。
  - `claude` は、コマンドの開始から 10 秒たつ前（約 13.0 秒）に、終了コード 0・`success` で終わりました。
  - 終了後 25 秒の観察窓でも、完了マーカーは書かれず、コマンドのプロセスも見つかりませんでした。
  - 公式の記述（前景のサブエージェントが始めたコマンドは、そのサブエージェントの終了とともに止まる）と同じ向きの観察です。止まった時刻と止めた主体は、記録から断定できません。
- **C3**: 背景に移ったあと、サブエージェントが Read で `k1-done.txt` を 5 回確かめました。完了マーカーが書かれてから約 3.7 秒後に終わりました。
- **C5**: 背景に移ったあと、`claude -p` は完了を待ちました（完了マーカーは終了の約 2.5 秒前）。`result` は 2 個でした。公式は、背景の作業の結果で Claude がもう 1 ターン進むと書いています。
- 止める条件の記録: L2 で 1 件（Bash の `command` が許可の文字列と完全一致しない）。PM の判断で再開しました（台帳の `resume`）。
- 無効になった起動:
  - L2（C0）は、旧い依頼文がコマンドの直後に「 .」を置いていたため、サブエージェントが `node k1-wait.mjs 3 .` を実行しようとしました。
  - `--allowedTools 'Bash(node k1-wait.mjs 3)'` と完全一致しないため、Bash の結果はエラーで返りました（約 0.5 秒。実行はされていない）。道具がそこで止めました。
  - 依頼文を直し（コマンドを依頼文の最後に置く。変更はこの 1 回。旧い依頼文は `fixtures.mjs` の `OLD_PROMPT_C0_L2`）、L8 の予備で C0 をやり直しました。
- 版の変化: なし。

## 実際に実行した文字列（台帳の `command`）

依頼文は `prompt.txt`（`fixtures.mjs` の各ケースの `prompt()`）。`agents.json` は `fixtures/agents.json` のコピー、`k1-wait.mjs` は `fixtures/k1-wait.mjs` のコピーです（使い捨てフォルダに置いた）。

```
L2  C0:  claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources 'project,local' --allowedTools 'Bash(node k1-wait.mjs 3)' --max-budget-usd 0.04 --max-turns 8 --agents agents.json < prompt.txt
L3  C0:  （L2 と同じ。依頼文だけ新しいもの）
L4  C1:  BASH_DEFAULT_TIMEOUT_MS=3000 claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources 'project,local' --allowedTools 'Bash(node k1-wait.mjs 10)' --max-budget-usd 0.05 --max-turns 8 --agents agents.json < prompt.txt
L5  C2:  BASH_DEFAULT_TIMEOUT_MS=30000 claude -p （以下 C1 と同じ）
L6  C3:  BASH_DEFAULT_TIMEOUT_MS=3000 claude -p （C1 と同じ。ただし --max-budget-usd 0.08 --max-turns 14）
L7  C1': $env:BASH_DEFAULT_TIMEOUT_MS = '3000'; Get-Content -Raw prompt.txt | claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources 'project,local' --allowedTools 'Bash(node k1-wait.mjs 10)' --max-budget-usd 0.05 --max-turns 8 --agents agents.json
L8  C5:  BASH_DEFAULT_TIMEOUT_MS=3000 claude -p （C1 から --agents agents.json を除いたもの）
```

## 本物で通した書き方

`fixtures.mjs` の `VERIFIED_REAL` に、C0・C1・C2・C3・C5（Git Bash）と C1'（PowerShell 5.1）を書き、`commands.md` を再生成しました。PowerShell 5.1 から、単一引用符で囲んだ `--allowedTools` の値、`--agents agents.json`（ファイルパス渡し）、`$env:` の前置が、本物の `claude` で通りました（L7）。予備の 130 秒（ALT130）は使っていないので † のままです。

## 測っていないこと（企画書 4.5 節）

実際の 2 分／10 分の尺度、10 分の待機上限（`CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS`）、`BASH_MAX_TIMEOUT_MS`、`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS`、SIGTERM での外からの停止、`--output-format text`・`json`、`--input-format stream-json`、PowerShell ツール、背景のサブエージェント（`run_in_background: true` の Agent）、孫のサブエージェント、`--bare`、他の版・OS・モデル、macOS・Linux、同じ条件の繰り返し（C1 は 2 回だけ）。記事 18 の L3 の再測定。
