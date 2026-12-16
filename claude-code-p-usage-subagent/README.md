# claude -p の usage にサブエージェント分は入るか（記事 20 の付属物）

> **実在のリポジトリで動かさないでください。** `run-u.mjs` と `selftest.mjs` は、OS の一時フォルダに使い捨てのフォルダ（`k20-…`、`git init` 済み）を作り、その中だけで動いて、終わると消します。
> **状態: 2026-12-16 に本物の Claude Code 2.1.326 で 7 回起動して実測済み**（L8 の予備は未使用。詳細は `VERIFIED.md`）。`commands.md` の † は「偽の `claude` でしか通していない」の印です（予備の言い換えだけ）。

## 結果の要点（2.1.326、Windows 11、haiku、1 回ずつの観察）

- サブエージェントを呼ぶと、`result.usage` の入力側には親の分だけが入り、子の分は入っていなかった。`modelUsage` の入力側は親＋子と一致した（公式の Agent SDK の cost-tracking の記述と同じ向き）。
- `total_cost_usd` は `modelUsage` の `costUSD` の合計と一致した（推定値で、枠や請求とは対応しない）。
- stream の `assistant` メッセージには同じ `message.id` の重複があり、重複を除かずに足すと合わなかった。メッセージごとの `output_tokens` の合計は `result` よりずっと小さかった。

Zenn の記事（yorusuzu、執筆に Claude Code を使っています）の付属物です。`claude -p` の出力の `result` にある 3 つの数字、`usage`（トークン数）、`modelUsage`（モデル別のトークン数と `costUSD`）、`total_cost_usd` のうち、**サブエージェントの分が入っているのはどれか**を、同じ実行の stream-json の**メッセージごとの usage の合計**と突き合わせて確かめます。

- **Pro・Max の枠の残りや消費を測る道具ではありません。** `total_cost_usd` と `costUSD` は、公式の文書で「クライアント側の推定で、請求の根拠データではない」とされている値です。ドル額から枠の消費や請求額は分かりません。
- 文中の「企画書」「PM」は、公開していない企画書と、測定を行う役割（メインセッション）への言及です。「記事 18」「記事 19」は、このリポジトリの `claude-code-agents-flag-json/`・`claude-code-p-subagent-bg-exit/` です。コードのコメントにあるほかの記事番号は、コピー元の由来の記録です。読まなくても使えます。

## 測り方

同じ作業（使い捨てフォルダの `notes.txt`、ASCII の 3 行を Read で読んで、行数を 1 行で答える）を、サブエージェントなし・1 回・3 回で行います。

| 起動 | ケース | 内容 | 予算（USD） | `--max-turns` |
|---|---|---|---|---|
| L1 | — | `claude --version`（起動に数える） | — | — |
| L2 | U0 | 基準。メインが `notes.txt` を Read する | 0.02 | 4 |
| L3 | U1 | サブエージェント `zz-a20-reader` を 1 回呼ぶ | 0.03 | 8 |
| L4 | U2 | 同じサブエージェントを 3 回、順に呼ぶ | 0.04 | 12 |
| L5 | U0' | U0 の 2 回目 | 0.02 | 4 |
| L6 | U1' | U1 の 2 回目 | 0.03 | 8 |
| L7 | U1J | U1 を `--output-format json`（単一の JSON）で | 0.03 | 8 |
| L8 | 予備 | 無効・S-3 になった起動のやり直し（1 回だけ） | 0.04 まで | — |

- 共通: `-p --model haiku --no-session-persistence --setting-sources project,local --allowedTools Read`。stream-json のケースは `--output-format stream-json --verbose`、サブエージェントのケースは `--forward-subagent-text --agents agents.json`（ファイルパス渡し）。`--permission-mode` は付けません。
- U1J は `--output-format json` で、`--verbose` と `--forward-subagent-text` を付けません（よく使われる「result の単一の JSON」の形を見るため）。`--verbose` を付けると、すべてのイベントの配列が出ると考えられます（偽物はそう振る舞います。本物では未確認）。要約器はどちらの形も読めます。
- 依頼文は ASCII の英語で、標準入力から渡します（`< prompt.txt`）。ファイル名とサブエージェント名は最後の 1 文に置き、名前の直後に句読点を付けません（記事 19 で、依頼文の末尾の「 .」がコマンドに混ざった失敗があったため）。
- 起動の文字列は `commands.md` にあります。

## 突き合わせ（`summarize-usage.mjs`）

一致の判定は**入力側**（`input_tokens`・`cache_creation_input_tokens`・`cache_read_input_tokens`）だけで行います。公式の文書によると、メッセージごとの `output_tokens` は応答の開始時の仮の値なので、output は判定に使わず、メッセージごとの合計と `result` の値を並べて記録するだけにしています。

- メッセージは `parent_tool_use_id` で親（null）と子（null でない）に分けて合計します。
- 合計は、`message.id` の重複を除いた版（dedup。最初に現れた分を使う）と、除かない版（raw）の 2 通りを出し、重複の件数も出します。
- (i) 最後の `result.usage` と親の合計、(ii) 最後の `result.usage` と親＋子の合計、(iii) `modelUsage` のトークン数（全モデルの合計）と親＋子の合計（参考に親だけとも）、(iv) `total_cost_usd` と `costUSD` の合計（相対 1e-6 の幅）、(v) `result` が 2 個以上のとき累積か。

## 分類（`classify-usage.mjs`）

| 分類 | 条件 |
|---|---|
| B | U0（サブエージェントなし）で (i) が一致（基準） |
| S-1 | (i) が一致し、(ii) が不一致（`usage` に子の分が入っていない） |
| S-2 | (ii) が一致（`usage` に子の分も入っている） |
| S-3 | `result` に `usage` が無い、メッセージ単位の usage が取れない、子のメッセージや usage が見えない、または (i)(ii) とも、重複除去の有無のどちらでも不一致 |
| J | `--output-format json` の単一の JSON（メッセージが無いので、フィールドの有無だけを記録） |
| 無効 | 止める条件・時間切れ、`result` が無い、`subtype` が `success` でない（予算の上限など）、許可の拒否、Agent が呼ばれない・背景に回った・結果が親に戻らない、U0 で Agent が呼ばれた |

- 判定は重複除去の合計（dedup）を先に見て、だめなら除かない合計（raw）を見ます。どちらで決まったか（basis）も残します。
- (iii)(iv) は分類の条件にせず、メモ（notes）に出します。

## 安全の仕組み

- 子の `claude` の環境変数は許可リスト方式です。`ANTHROPIC_*`・`CLAUDE_CODE_OAUTH*`・`CLAUDE_CONFIG_DIR` などは渡さず、`DISABLE_AUTOUPDATER=1` を足します。
- 起動の文字列は、シェルに渡す前に検査します（`fixtures.mjs` の `validateCommand`）。`claude -p` の 1 つだけ、`--allowedTools` は `Read` だけ、`--agents` は `agents.json` だけ、環境変数の前置なし。`--permission-mode`・`--settings`・`--mcp-config`・`--bare`・`--dangerously-skip-permissions`・認証・更新の語は拒否します。`--setting-sources` は `project,local` の明示が必須で、`user` は拒否します。
- `~/.claude` と `~/.claude.json` は、読むことも書くことも一覧することもしません（`sandbox.mjs` は、パスの文字列だけで拒否します）。
- **止める条件**（`stop-rules.mjs`。stream のイベントごとに判定し、当たったら子の木を終了して、台帳に stop を書き、以後の起動を拒否します）:
  1. ツール名の表（`Read`・`Agent`・`Task`・`TodoWrite`）にない `tool_use`。`Bash`・`PowerShell`・`Write`・`Edit`・`NotebookEdit`・`WebFetch`・`WebSearch`・`Monitor`・MCP は名指しで止めます。表にない読み取りのツール（`Glob` など）も止めます。
  2. Read などのパスが使い捨てフォルダの外（`..`・`~`・ホームの絶対パスを含む）。
  - ほかに、ログインの要求、`init` の model や `modelUsage` が haiku 系でない、`result` が無く費用が分からない、子孫のプロセスが残った、測定の途中で版が変わった、費用の累計が 0.08 USD に達した。
  - `--output-format json` は途中のイベントが見えないので、終わった後に、出力にある `tool_use`（配列の形のとき）と `permission_denials` で同じ検査をします。
- **起動回数のカウンタ**（`.launch-count.json`、git 管理外）は、`claude` の起動の前に増やし、8 回を超える起動を拒否します（`--version` も数えます）。
- **費用の上限**: 累計 0.08 USD で止めます。累計（費用の分からない回は、その回の予算の上限で数える）＋次の起動の予算が 0.10 USD を超えるなら拒否します。費用の分からない回が、再開の印（`--resume-after-stop`）より後にあれば、起動しません。
- **関門 G2**: U2 より前に、U0 が B、U1 が S-1 か S-2 であることを確かめます。そうでなければ、L8 でやり直すか、PM が決めて再開の印を書くまで、U2 以降を拒否します。`result` に `usage`・`modelUsage` が無い場合と、S-3 の場合は、止める条件として記録します。
- 台帳（`ledger.jsonl`、git 管理外）に残すのは、数値の要約と分類だけです。生の stream、`session_id`・uuid・request id、モデルの文章、ツール結果の本文、絶対パスは残しません。書く前に `scanSecrets` で検査し、当たれば要約を残さず、止める条件にします。
- 終わったら使い捨てフォルダを消し、`scanResidue()` で消し残しを調べます。

## ファイル

| ファイル | 役割 |
|---|---|
| `fixtures/` | `notes.txt`（ASCII の 3 行）、`agents.json`（`zz-a20-reader` 1 体、`tools: ["Read"]`、`model: "haiku"`） |
| `fixtures.mjs` | ケース、依頼文、起動の文字列の組み立てと検査、`commands.md` の生成 |
| `commands.md` | 起動の文字列（Git Bash）。† の区別あり。`node run-u.mjs --write-commands` で生成 |
| `run-u.mjs` | 実行器（L1〜L8）。`--dry-run`・`--fake`・`--show-command`・`--layer0`・`--run`・`--summary` |
| `claude-run.mjs` | 起動・安全の仕組み・起動回数のカウンタ・費用の上限・台帳 |
| `stop-rules.mjs` | 止める条件（ツール名の表・パス） |
| `summarize-usage.mjs` / `classify-usage.mjs` | 要約（突き合わせ）/ 分類 |
| `fake-claude.mjs` / `selftest.mjs` | 偽の `claude` / 自己検査 |
| `sandbox.mjs`・`redact.mjs`・`check-parents.mjs` | 記事 18 の同名のファイルをコピーして、接頭辞を調整 |

## セットアップ

Node.js 20.11 以上（確認は v24.18.0）、Windows 11、Git Bash（Git for Windows の `bash.exe`。WSL の `bash` は使わない）、Git。`npm install` は不要です（外部依存なし）。本物の測定には、ログイン済みの Claude Code（`claude`）が要ります。

## 使い方

偽の `claude` だけで動くもの（本物を起動しません。費用もかかりません）:

```
node selftest.mjs                   # 自己検査（ok / FAIL の数を出す。約 1 分半）
node selftest.mjs --public-layout   # 公開リポジトリと同じ配置（根の直下）にコピーして自己検査。終わると一時フォルダを消す
node run-u.mjs --dry-run            # 起動の文字列を検査し、偽物で通す（台帳・カウンタに書かない）
node run-u.mjs --fake               # L1〜L8 と、止める条件の通しを偽物で（試験用の台帳。終わると消す）
node run-u.mjs --show-command --case U1
node run-u.mjs --write-commands     # commands.md を再生成
```

本物の測定（1 起動 = 1 回。合計 8 回まで、`--version` を含む）:

```
node run-u.mjs --layer0                       # L1: claude --version（版が 2.1.326 でなくても止めず、記録して続行）
node run-u.mjs --run --case U0                # L2
node run-u.mjs --run --case U1                # L3（ここで G2 を確かめる）
node run-u.mjs --run --case U2                # L4
node run-u.mjs --run --case U0b               # L5（U0'）
node run-u.mjs --run --case U1b               # L6（U1'）
node run-u.mjs --run --case U1J               # L7（json の形式）
node run-u.mjs --run --case L8 --l8 redo:U1 [--alt-prompt]   # 予備: 無効・S-3 のやり直し（1 回だけ）
node run-u.mjs --summary                      # 台帳とカウンタの集計
node run-u.mjs --resume-after-stop "<理由>"   # 止める条件の記録の後に、判断して再開する印
```

## 限界

- 偽の `claude` は、この道具を試すための決めごとで動きます（たとえば既定は S-1 型）。偽物の結果は、本物の結果の予想ではありません。
- 子孫のプロセスの検査は Windows の `Get-CimInstance` を使います。孫が親より長く生きて、コマンドラインに `k20-` も無いときは見つけられません（使い捨てフォルダを掴んだままなら、フォルダの削除の失敗で分かります）。
- `--output-format json` の単一の JSON では、途中のツールの呼び出しが見えません。止める条件は、終わった後に `permission_denials` から判定するだけです（許可していないツールは、`-p` では許可の拒否になる見込みです）。
- 各ケース 1〜2 回の観察です。数字の揺れの大きさは一般化できません。
