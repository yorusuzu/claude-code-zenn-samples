# VERIFIED（記事 21 の付属物）

> **状態: 2026-12-17 に本物の Claude Code 2.1.326 で 7 回起動して実測済み**（L8 の予備は未使用）。下の「道具の確認」は道具の作成時（本物の起動の前）の記録です。

## 道具の確認（builder、偽の claude だけ。2026-12-17 JST）

- 環境: Windows 11 Home、Node.js v24.18.0、Git Bash（GNU bash 5.3.9、Git for Windows）。
- `node selftest.mjs` — ok 217 / FAIL 0。台帳・カウンタは試験用（`ledger.selftest.jsonl`、`.launch-count.selftest.json`）で、終わると消える。所要 約 2 分。
- `node selftest.mjs --public-layout` — このフォルダを、一時フォルダに `git init` したリポジトリの根の直下にコピーして、そこで selftest を通した。ok 217 / FAIL 0。終わるとその一時フォルダを消した。
- `node run-h.mjs --dry-run` — L1 と H0・H1・H2・H3・H0t・H2b の起動の文字列と hook の設定が検査を通り、偽物で 6 ケースとも有効、偽物の決めごとどおりの F の件数になった。「結果: すべて期待どおり」。本物の台帳・カウンタは変わらなかった。
- `node run-h.mjs --fake` — 試験用の台帳で L1〜L8 を本番と同じ順番・関門で通した（H2 は偽物で一部だけ発火させて N-t を確認、H3 は偽物で背景に回して無効にし、L8 でやり直し、H2b は SessionEnd を終了後に遅らせて「終了後に増えた印」を確認）。偽物の決めごと 7 件が期待どおり、カウンタ 8 で 9 回目を拒否。追加の通し 8 件（親・子の Bash、Write の実行、Write のパスが外、印 0、hook の失敗、同じ ms の印、予算の上限）も期待どおり。「結果: すべて期待どおり」。
- `node run-h.mjs --write-commands` — `commands.md` を生成した（すべて †）。
- `hooks/mark.mjs` の性質（`selftest.mjs` の 3 節）: 標準入力を閉じなくても終わる（読まない）、標準出力・標準エラーは空、終了コード 0、`marks/` が無ければ何も書かない、英字以外・引数なしは `Other`、Git Bash で `node "$CLAUDE_PROJECT_DIR/hooks/mark.mjs" <名前>` の文字列そのものを実行して印が付く。
- `hooks/mark.mjs` の 1 回の実行時間（node の起動を含む。selftest の表示）: 直接 10 回で 最小 100〜136 ms・中央 146〜157 ms・最大 203〜230 ms、Git Bash 経由 3 回で 162〜240 ms（4 回の selftest の値の幅）。SessionEnd の既定の時間切れ 1.5 秒より十分短い。

### 偽物での確認で分かったこと（本物では未確認）

- 偽物の hook のイベントの順序・件数・`hook_started`/`hook_response` の欄の名前（`hook_event`・`hook_name`）は、道具を試すための決めごとで、本物の予想ではない。要約器は `hook_event`・`hook_event_name`・`event`・`hook_name` の前半のどれでも読む。
- 本物の stream に、SessionStart 以外の hook のイベントが出るかは未確認（公式の headless の文書は SessionStart・Setup について書いている）。出なければ「印と stream の突き合わせ」は `compared: false` になる。

## 本物の測定（PM、2026-12-17 JST）

### 環境

| 項目 | 値 |
|---|---|
| 日付（JST） | 2026-12-17 |
| OS | Windows 11 Home 10.0.26300 |
| `claude --version`（L1） | 2.1.326 |
| `init` の版・モデル | 2.1.326・`claude-haiku-5-5`（stream-json の 5 起動。text の H0t は `init` が見えない） |
| Git Bash の版 | GNU bash 5.3.9（x86_64-pc-cygwin） |
| Node.js の版 | v24.18.0 |

hook の `timeout` は全イベント 10 秒（SessionEnd の既定 1.5 秒ではない）。matcher なし。登録は 19 イベント（`fixtures.mjs` の `HOOK_EVENTS`）。

### 結果（1〜2 回ずつの観察。「毎回」とは書かない）

| 起動 | ケース | 終了コード | `result`（terminal_reason） | 分類 | 印の件数（終了の時点／終了後 3 秒） | F のイベント（件数） | N-t のイベント | stream の hook イベント（started／response、失敗） | 印と stream の不一致 | 最後の印と終了（ms） | 許可の拒否 | 費用（USD、推定値） |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| L1 | `--version` | 0 | — | — | — | — | — | — | — | — | — | — |
| L2 | H0 | 0 | success（completed） | 有効 | 5／+0 | SessionStart 1・InstructionsLoaded 1・UserPromptSubmit 1・Stop 1・SessionEnd 1 | なし | 3／3、0 | InstructionsLoaded 1/0、SessionEnd 1/0 | 4976／5826（−850） | 0 | 0.00166 |
| L3 | H1 | 0 | success（completed） | 有効 | 11／+0 | 上の 5 個 各 1・PreToolUse 2・PostToolUse 1・PostToolUseFailure 1・PostToolBatch 2 | なし | 9／9、0 | 同上 | 8101／8673（−572） | 0 | 0.00268 |
| L4 | H2 | 0 | success（completed） | 有効 | 8／+0 | 上の 5 個 各 1・PreToolUse 1・PermissionRequest 1・PostToolBatch 1 | なし | 6／6、0 | 同上 | 6015／6805（−790） | 1（Write） | 0.00242 |
| L5 | H3 | 0 | success（completed） | 有効 | 13／+0 | 上の 5 個 各 1・PreToolUse 2・PostToolUse 2・PostToolBatch 2・SubagentStart 1・SubagentStop 1 | なし | 11／11、0 | 同上 | 11593／12221（−628） | 0 | 0.00322 |
| L6 | H0t（text） | 0 | —（text） | 有効 | 5／+0 | 上の 5 個 各 1 | なし | — | — | 3901／4683（−782） | — | 不明（予算の上限 0.02 で数える） |
| L7 | H2b | 0 | success（completed） | 有効 | 8／+0 | H2 と同じ | なし | 6／6、0 | 同上 | 6013／7152（−1139） | 1（Write） | 0.00241 |
| L8 | 予備 | — | — | 未使用 | — | — | — | — | — | — | — | — |

- 順序（起動からの ms、この回の観察）:
  - H0: SessionStart@2824 → InstructionsLoaded@2847 → UserPromptSubmit@3198 → Stop@4708 → SessionEnd@4976
  - H1: InstructionsLoaded@1271 → SessionStart@1344 → UserPromptSubmit@2714 → PreToolUse@4171 → PostToolUse@4559 → PostToolBatch@4809 → PreToolUse@6107 → PostToolUseFailure@6452 → PostToolBatch@6681 → Stop@7861 → SessionEnd@8101（Read は notes.txt、missing.txt の順）
  - H2: InstructionsLoaded@1407 → SessionStart@1490 → UserPromptSubmit@2393 → PreToolUse@4144 → PermissionRequest@4393 → PostToolBatch@4696 → Stop@5781 → SessionEnd@6015
  - H3: InstructionsLoaded@1227 → SessionStart@1320 → UserPromptSubmit@2350 → PreToolUse@4136 → SubagentStart@4422 → PreToolUse@6007 → PostToolUse@6344 → PostToolBatch@6574 → SubagentStop@9887 → PostToolUse@10167 → PostToolBatch@10357 → Stop@11383 → SessionEnd@11593（親の Agent 1 回、子の Read 1 回）
  - H0t: InstructionsLoaded@1182 → SessionStart@1264 → UserPromptSubmit@2177 → Stop@3621 → SessionEnd@3901
  - H2b: InstructionsLoaded@1143 → SessionStart@1249 → UserPromptSubmit@2164 → PreToolUse@3903 → PermissionRequest@4159 → PostToolBatch@4629 → Stop@5772 → SessionEnd@6013
- stream の `hook_started`・`hook_response` には、InstructionsLoaded と SessionEnd が出なかった（印はどちらも 1 件）。ほかの発火したイベントは、印と stream の件数が一致した。

### イベント × 起動（`node run-h.mjs --summary`）

| イベント | H0 | H1 | H2 | H3 | H0t | H2b | L8 |
|---|---|---|---|---|---|---|---|
| SessionStart | F(1) | F(1) | F(1) | F(1) | F(1) | F(1) | — |
| UserPromptSubmit | F(1) | F(1) | F(1) | F(1) | F(1) | F(1) | — |
| InstructionsLoaded | F(1) | F(1) | F(1) | F(1) | F(1) | F(1) | — |
| PreToolUse | N-u | F(2) | F(1) | F(2) | N-u | F(1) | — |
| PostToolUse | N-u | F(1) | N-u | F(2) | N-u | N-u | — |
| PostToolUseFailure | N-u | F(1) | N-u | N-u | N-u | N-u | — |
| PostToolBatch | N-u | F(2) | F(1) | F(2) | N-u | F(1) | — |
| PermissionRequest | N-u | N-u | F(1) | N-u | N-u | F(1) | — |
| PermissionDenied | N-u | N-u | N-u | N-u | N-u | N-u | — |
| Notification | N-u | N-u | N-u | N-u | N-u | N-u | — |
| SubagentStart | N-u | N-u | N-u | F(1) | N-u | N-u | — |
| SubagentStop | N-u | N-u | N-u | F(1) | N-u | N-u | — |
| Stop | F(1) | F(1) | F(1) | F(1) | F(1) | F(1) | — |
| StopFailure | N-u | N-u | N-u | N-u | N-u | N-u | — |
| SessionEnd | F(1) | F(1) | F(1) | F(1) | F(1) | F(1) | — |
| TaskCreated | N-u | N-u | N-u | N-u | N-u | N-u | — |
| TaskCompleted | N-u | N-u | N-u | N-u | N-u | N-u | — |
| ConfigChange | N-u | N-u | N-u | N-u | N-u | N-u | — |
| CwdChanged | N-u | N-u | N-u | N-u | N-u | N-u | — |

- N-u は「その条件を与えていない（分類器の `TRIGGERS` に無い）」の意味で、登録はしてあり、印は 0 件だった。H2・H2b の拒否で Notification・PermissionDenied・PostToolUseFailure の印は 0 件（PostToolUseFailure と PermissionDenied は、公式の文書で権限の拒否・auto mode 以外の拒否では動かないとされている）。
- 起動回数: 7／8（L8 は未使用）。費用の累計: 0.0124 USD（クライアント側の推定値。Pro の枠消費とは対応しない。text の H0t は不明で、予算の上限 0.02 USD で数えた）。
- 止める条件の記録: なし。
- 無効になった起動とやり直し: なし。
- `scanResidue()`（消し残し・台帳の検査）: 各起動の後に 消し残し 0、台帳の検査 {}。
- `selftest` の再実行（測定の後。`REAL_STATUS` を書き換え、`commands.md` を再生成した後）: ok 217 / FAIL 0。
