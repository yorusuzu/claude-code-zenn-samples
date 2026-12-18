# claude -p で hooks のどのイベントが発火するか（記事 21 の付属物）

> **実在のリポジトリで動かさないでください。** `run-h.mjs` と `selftest.mjs` は、OS の一時フォルダに使い捨てのフォルダ（`k21-…`、`git init` 済み）を作り、その中だけで動いて、終わると消します。hook の設定も、その使い捨てフォルダの `.claude/settings.json` にだけ置きます。
> **状態: 2026-12-17 に本物の Claude Code 2.1.326 で 7 回起動して実測済み**（L8 の予備は未使用。詳細は `VERIFIED.md`）。`commands.md` の † は「偽の `claude` でしか通していない」の印です（予備の L8 だけ）。

## 結果の要点（2.1.326、Windows 11、haiku、1〜2 回ずつの観察）

- `claude -p` の 6 起動すべてで、SessionStart・UserPromptSubmit・InstructionsLoaded・Stop・SessionEnd が 1 回ずつ発火した（出力形式 text でも同じ）。
- 許可していない Write を頼むと、PermissionRequest が発火し（2 回とも）、そのあと拒否された。hook は何も出力していないので、承認はしていない。同じ拒否で PostToolUseFailure・PermissionDenied・Notification の印は 0 件だった。
- 存在しないファイルの Read では PostToolUseFailure が 1 回発火した。PostToolBatch は、ツールの 1 回ごと（拒否された Write の後も）に発火した。
- サブエージェントの中の Read でも、PreToolUse・PostToolUse が発火した（親の設定の hook）。SubagentStart・SubagentStop は 1 回ずつ。
- SessionEnd の印は、6 起動ともプロセスの終了より 572〜1139 ms 前に書かれた（hook の timeout は 10 秒で測った）。
- stream-json の `hook_started`・`hook_response` には、InstructionsLoaded と SessionEnd が出なかった（印はある）。

Zenn の記事（yorusuzu、執筆と道具の作成に Claude Code を使っています）の付属物です。`claude -p`（非対話）で、`.claude/settings.json` に登録した hooks の**どのイベントが発火するか、順序と回数、権限の拒否・サブエージェント・ツールの失敗のときに何が増えるか**を、印だけを残す無害な hook で数えます。

- hook の中身は、イベント名と時刻を 1 行追記するだけです（`hooks/mark.mjs`）。標準入力を読まず、標準出力・標準エラーに何も出さず、終了コードは常に 0 です。許可・拒否・ブロック・文脈の追加などの**動作を変える出力は持たせません**。
- 文中の「企画書」「PM」は、公開していない企画書と、測定を行う役割（メインセッション）への言及です。「記事 15」は Zenn の記事「未信頼のフォルダで claude -p の hooks・MCP が動くか」、「記事 20」は、このリポジトリの `claude-code-p-usage-subagent/` です。コードのコメントにあるほかの記事番号は、コピー元の由来の記録です。読まなくても使えます。

## 測り方

全ケースで同じ hook の設定（下の 19 個のイベント、matcher なし）を使い、ケースごとに依頼文だけを変えます（H3 は `--agents` も）。

| 起動 | ケース | 内容 | 予算（USD） | `--max-turns` |
|---|---|---|---|---|
| L1 | — | `claude --version`（起動に数える） | — | — |
| L2 | H0 | 基準。ツールを使わず「ok」と答える | 0.02 | 2 |
| L3 | H1 | `notes.txt` を Read し、続けて存在しない `missing.txt` を Read する | 0.03 | 6 |
| L4 | H2 | 許可していない `Write` で `out.txt` を作るよう依頼する（拒否される見込み） | 0.03 | 6 |
| L5 | H3 | サブエージェント `zz-a21-reader` を 1 回呼び、`notes.txt` を読ませる | 0.03 | 8 |
| L6 | H0t | H0 と同じ依頼を、既定の出力形式（text）で | 0.02 | 2 |
| L7 | H2b | H2 の 2 回目 | 0.03 | 6 |
| L8 | 予備 | 無効になった起動のやり直し（1 回だけ） | 0.04 まで | — |

- 共通: `-p --model haiku --no-session-persistence --setting-sources project,local --allowedTools Read`。stream-json のケースは `--output-format stream-json --verbose --include-hook-events`、H3 は `--forward-subagent-text --agents agents.json`（ファイルパス渡し）。**`--permission-mode` は付けません**。H0t は `--output-format`・`--verbose`・`--include-hook-events` を付けません。
- 依頼文は ASCII の英語で、標準入力から渡します（`< prompt.txt`）。ファイル名とサブエージェント名は最後の 1 文に置き、名前の直後に句読点を付けません。
- 使い捨てフォルダに置くもの: `.claude/settings.json`、`hooks/mark.mjs`、`marks/`（空）、`CLAUDE.md`（ASCII 1 行。InstructionsLoaded の条件）、`notes.txt`（ASCII 3 行）、`prompt.txt`、H3 だけ `agents.json`。
- 起動の文字列・設定・依頼文は `commands.md` にあります。

### 登録するイベント（19 個）と、登録しないもの

- 登録: SessionStart、UserPromptSubmit、InstructionsLoaded、PreToolUse、PostToolUse、PostToolUseFailure、PostToolBatch、PermissionRequest、PermissionDenied、Notification、SubagentStart、SubagentStop、Stop、StopFailure、SessionEnd、TaskCreated、TaskCompleted、ConfigChange、CwdChanged。
- 登録しない（公式の文書にある 35 個のうち残りの 16 個）: Setup、WorktreeCreate・WorktreeRemove（WorktreeCreate は登録すると既定の動作を置き換える）、Elicitation・ElicitationResult（MCP を使わない）、PreModelSwitch・PostModelSwitch、UserPromptExpansion、PreSkillShellCommand、MessageDisplay、Interrupt、TeammateIdle、DirectoryAdded、FileChanged、PreCompact・PostCompact。理由の一覧は `commands.md`。
- 各イベントの hook は `{"type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" <イベント名>", "timeout": 10}` です。`"$CLAUDE_PROJECT_DIR"` の形は、記事 15 の測定（2.1.326）で hook が動いた形です。`claude-code-subagent-hook-log/`（2.1.293）では、`%CLAUDE_PROJECT_DIR%` の形は展開されませんでした。
- 注意: `timeout` を 10 秒にしているので、SessionEnd の hook も 10 秒です（公式の文書では、SessionEnd の既定の時間切れは 1.5 秒で、hook ごとの `timeout` で延ばせるとあります）。`mark.mjs` の 1 回の実行は、手元で 0.1〜0.25 秒程度でした（`selftest.mjs` が計って表示します）。

## 観測（`summarize-hooks.mjs`）

1. **印のファイル**（`marks/events.tsv`。1 行 = イベント名 TAB 時刻のミリ秒）: イベント名ごとの件数と、起動からの経過ミリ秒つきの順序。同じミリ秒の印の数も出します（同じ時刻の印の順序は入れ替わりうるので、順序は「この回の観察」です）。
2. **stream の hook のイベント**（stream-json のケースだけ）: `hook_started`・`hook_response`（・`hook_progress`）のイベント名ごとの件数、失敗（終了コード 0 以外）の件数、出力が空でない応答の件数。印のファイルとイベント名ごとに突き合わせ、食い違いは結果としてメモに出します。
3. **終了の時刻と最後の印**: プロセス終了の時点の印の件数を数え、**終了後 3 秒**待ってからもう一度数えます（SessionEnd が終了に間に合うかの観測）。その後に、子孫のプロセス（hook の `node` を含む）が残っていないかを調べます。
4. 周辺: `init` の model と版、`terminal_reason`、`permission_denials` の件数、ツールの呼び出しと結果（Read の順、Write の試行・拒否・実行、Agent）、標準エラーの有無。

## 分類（`classify-hooks.mjs`）

| 分類 | 条件 | 記事での呼び方 |
|---|---|---|
| F | 印のファイルに 1 件以上 | 発火した（件数・順序） |
| N-t | そのケースのトリガー定義表にあり、条件が出力で確かめられたのに 0 件（SessionStart の印があること） | この条件では発火しなかった（「-p では発火しない」と一般化しない） |
| N-u | 条件を与えていない、または与えたはずの条件が出力で確かめられなかった | 測っていない |
| NR | 登録していない（予備 L8 で登録を絞ったとき） | 登録していない |
| 無効（起動単位） | 止める条件・時間切れ、`result` が無い、`subtype` が `success` でない、SessionStart の印が 0、hook の実行の失敗、H3 でサブエージェントが呼ばれない・背景に回った・結果が戻らない、H2 で Write を試みなかった・実行された、H2 以外で許可の拒否、text で終了コードが 0 以外 | 結果ではなく測定の失敗 |

- トリガー定義表（`TRIGGERS`）: どのケースにも SessionStart・UserPromptSubmit・InstructionsLoaded・Stop・SessionEnd。H1 に PreToolUse・PostToolUse・PostToolUseFailure・PostToolBatch、H2 に PreToolUse・PermissionRequest、H3 に PreToolUse・PostToolUse・PostToolBatch・SubagentStart・SubagentStop。PermissionDenied（auto mode の分類器の拒否だけ）、Notification・StopFailure・TaskCreated・TaskCompleted・ConfigChange・CwdChanged は条件を与えないので、発火しなければ N-u です。
- 条件の確かめ方（`EVIDENCE`）: PreToolUse はツールの呼び出しがあった、PostToolUse は成功した結果があった、PostToolUseFailure は許可の拒否でない失敗の結果があった、PermissionRequest は Write の試行があった、など。text の形式（H0t）では途中のイベントが見えないので、ツールのイベントは N-u にします。
- `node run-h.mjs --summary` が、イベント × 起動の表（F(n)・N-t・N-u・無効）を出します。

## 安全の仕組み

- 子の `claude` の環境変数は許可リスト方式です。`ANTHROPIC_*`・`CLAUDE_CODE_OAUTH*`・`CLAUDE_CONFIG_DIR` などは渡さず、`DISABLE_AUTOUPDATER=1` を足します。
- 起動の文字列は、シェルに渡す前に検査します（`fixtures.mjs` の `validateCommand`）。`claude -p` の 1 つだけ、`--allowedTools` は `Read` だけ、`--agents` は `agents.json` だけ、`--include-hook-events` は付けてよい、環境変数の前置なし。`--permission-mode`・`--settings`・`--mcp-config`・`--bare`・`--dangerously-skip-permissions`・bypassPermissions・auto・認証・更新の語は拒否します。`--setting-sources` は `project,local` の明示が必須で、`user` は拒否します。
- **hook の設定の検査**（`checkSettings`・`checkSandboxHooks`）: 起動の前に、使い捨てフォルダの `.claude/settings.json` を読み戻し、最上位のキーが `hooks` だけ、イベントが決めた 19 個（L8 の絞り込みでは決めた 5 個）と完全に一致、15 節 2 のイベント（WorktreeCreate・PreModelSwitch・Elicitation・Setup など）が無い、各 hook が matcher なし・`type: "command"`・決めた `command`・`timeout: 10` であることを確かめます。`hooks/mark.mjs` がこのフォルダの印の hook と同じ中身であること、`.claude` に `settings.json` 以外が無いことも確かめます。当てはまらなければ起動せず（回数にも数えず）、止める条件として記録します。
- `~/.claude` と `~/.claude.json` は、読むことも書くことも一覧することもしません（`sandbox.mjs` は、パスの文字列だけで拒否します）。
- **止める条件**（`stop-rules.mjs` と `claude-run.mjs`。当たったら子の木を終了して、台帳に stop を書き、以後の起動を拒否します）:
  1. ツール名の表（`Read`・`Agent`・`Task`・`TodoWrite`）にない `tool_use`。`Bash`・`PowerShell`・`Write`・`Edit`・`NotebookEdit`・`WebFetch`・`WebSearch`・`Monitor`・MCP は名指しで止めます。**例外は H2・H2b の `Write` の試行（パスが使い捨てフォルダの中）だけ**で、許可はしていません。
  2. Read・Write などのパスが使い捨てフォルダの外（`..`・`~`・ホームの絶対パスを含む）。
  3. ログインの要求、`init` の model や `modelUsage` が haiku 系でない、台帳に秘密情報・絶対パスの形が混ざった。
  4. 費用の累計が 0.08 USD に達した。
  5. 子孫のプロセス（hook の `node` を含む）が終了後も残った。
  6. **`Write` が実行された**（その結果がエラーでない、または `out.txt` ができた）。
  7. hook の設定の検査に失敗した。
  - ほかに、`result` が無く費用が分からない（stream-json）、測定の途中で版が変わった、(a) stream-json のケースで SessionStart の印が 0、(b) hook の実行の失敗。
- **起動回数のカウンタ**（`.launch-count.json`、git 管理外）は、`claude` の起動の前に増やし、8 回を超える起動を拒否します（`--version` も数えます）。
- **費用の上限**: 累計 0.08 USD で止めます。累計＋次の起動の予算が 0.10 USD を超えるなら拒否します。費用の分からない回は、その回の予算の上限で数えます。H0t（text）は `result` が出ないので費用は「予定どおり不明」とし、止めずに予算の上限 0.02 USD で数えます。
- **関門 G2**: H1 より前に、H0（または L8 での H0 のやり直し）が有効で、SessionStart の印があることを確かめます。そうでなければ、L8 でやり直すか、PM が決めて再開の印を書くまで、H1 以降を拒否します。
- 台帳（`ledger.jsonl`、git 管理外）に残すのは、数値の要約と分類だけです。生の stream、`session_id`・uuid、モデルの文章、ツール結果の本文、hook の出力の本文、絶対パスは残しません。書く前に `scanSecrets` で検査し、当たれば要約を残さず、止める条件にします。
- 終わったら使い捨てフォルダを消し、`scanResidue()` で消し残しを調べます。

## ファイル

| ファイル | 役割 |
|---|---|
| `hooks/mark.mjs` | 印の hook（使い捨てフォルダの `hooks/` にコピーして使う。このフォルダでは `marks/` が無いので何も書かない） |
| `fixtures/` | `notes.txt`（ASCII の 3 行）、`CLAUDE.md`（ASCII の 1 行）、`agents.json`（`zz-a21-reader` 1 体、`tools: ["Read"]`、`model: "haiku"`） |
| `fixtures.mjs` | イベントの一覧、hook の設定の生成と検査、ケース、依頼文、起動の文字列の組み立てと検査、`commands.md` の生成 |
| `commands.md` | 起動の文字列（Git Bash）と設定・依頼文。† の区別あり。`node run-h.mjs --write-commands` で生成 |
| `run-h.mjs` | 実行器（L1〜L8）。`--dry-run`・`--fake`・`--show-command`・`--show-settings`・`--layer0`・`--run`・`--summary` |
| `claude-run.mjs` | 起動・安全の仕組み・設定の検査・終了後 3 秒の観測・起動回数のカウンタ・費用の上限・台帳 |
| `stop-rules.mjs` | 止める条件（ツール名の表・パス・Write の試行と実行） |
| `summarize-hooks.mjs` / `classify-hooks.mjs` | 要約（印・stream・ツール）/ 分類（F・N-t・N-u・無効）とイベント × 起動の表 |
| `fake-claude.mjs` / `selftest.mjs` | 偽の `claude` / 自己検査 |
| `sandbox.mjs`・`redact.mjs`・`check-parents.mjs` | 記事 20 の同名のファイルをコピーして、接頭辞を調整 |

## セットアップ

Node.js 20.11 以上（確認は v24.18.0）、Windows 11、Git Bash（Git for Windows の `bash.exe`。WSL の `bash` は使わない）、Git。`npm install` は不要です（外部依存なし）。hook の `command` は `node` を呼ぶので、`node` が PATH にあることが必要です。本物の測定には、ログイン済みの Claude Code（`claude`）が要ります。

## 使い方

偽の `claude` だけで動くもの（本物を起動しません。費用もかかりません）:

```
node selftest.mjs                   # 自己検査（ok / FAIL の数と、mark.mjs の実行時間を出す。約 2 分）
node selftest.mjs --public-layout   # 公開リポジトリと同じ配置（根の直下）にコピーして自己検査。終わると一時フォルダを消す
node run-h.mjs --dry-run            # 起動の文字列と設定を検査し、偽物で通す（台帳・カウンタに書かない）
node run-h.mjs --fake               # L1〜L8 と、止める条件の通しを偽物で（試験用の台帳。終わると消す）
node run-h.mjs --show-command --case H1
node run-h.mjs --show-settings      # 使い捨てフォルダに置く .claude/settings.json を表示（--narrow で L8 の絞り込み版）
node run-h.mjs --write-commands     # commands.md を再生成
```

本物の測定（1 起動 = 1 回。合計 8 回まで、`--version` を含む）:

```
node run-h.mjs --layer0                       # L1: claude --version（版が 2.1.326 でなくても止めず、記録して続行）
node run-h.mjs --run --case H0                # L2（ここで G2: SessionStart の印があるか）
node run-h.mjs --run --case H1                # L3
node run-h.mjs --run --case H2                # L4
node run-h.mjs --run --case H3                # L5
node run-h.mjs --run --case H0t               # L6（text）
node run-h.mjs --run --case H2b               # L7
node run-h.mjs --run --case L8 --l8 redo:H0 [--alt-prompt] [--narrow]   # 予備: 無効のやり直し（1 回だけ）
node run-h.mjs --summary                      # 台帳とカウンタの集計、イベント × 起動の表
node run-h.mjs --resume-after-stop "<理由>"   # 止める条件の記録の後に、判断して再開する印
```

## 限界

- 偽の `claude` は、この道具を試すための決めごとで動きます（たとえば受動登録のイベントは出さない、SessionEnd は終了の直前に出す）。偽物の結果は、本物の結果の予想ではありません。
- 印は名前と時刻だけです。hook の入力（どのツールの PreToolUse か、など）は記録しません。ツールとの対応は、stream のツールの呼び出しの数と順序から読むだけです。
- text の形式（H0t）では、途中のツールの呼び出しも `init` の model も見えません。止める条件は印のファイルと終了後の検査（`out.txt` の有無など）だけで判定します。
- 子孫のプロセスの検査は Windows の `Get-CimInstance` を使います。孫が親より長く生きて、コマンドラインに `k21-` も無いときは見つけられません。
- 各ケース 1〜2 回の観察です。「毎回」「必ず」とは言えません。
