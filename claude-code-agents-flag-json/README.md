# claude --agents の JSON で渡したサブエージェントを claude -p で呼べるか（記事 18 の付属物）

> **実在のリポジトリで動かさないでください。** `run-k2.mjs` と `selftest.mjs` は、OS の一時フォルダに使い捨てのフォルダ（`k2a-…`、`git init` 済み）を作り、その中だけで動いて、終わると消します。
> **状態: 2026-12-14 に本物の Claude Code 2.1.326 で L1〜L7 を 1 回ずつ実測済み**（詳細と実際の起動の文字列は `VERIFIED.md`）。`commands.md` は、本物で通したもの・本物で失敗を確かめたもの（L4・L7）・偽の `claude` でしか通していないもの（† L5 の here-string と L8 の素朴な単一引用符）を区別しています。

Zenn の記事（yorusuzu、執筆に Claude Code を使っています）の付属物です。測るのは、`claude --agents '<JSON>'` で渡したサブエージェントが `claude -p` で Agent ツールから呼べるか、同名を `.claude/agents/` にも置いたときの優先、JSON 側の `tools` / `disallowedTools` が効くか、PowerShell と Git Bash の引用符です（企画書 `plans/free-articles-18.md`）。

文中の「企画書」「PM」「記事 16」は、公開していない企画書、測定を行った役割（メインセッション）、別の記事の付属物（`samples/claude-code-p-unattended-checklist/`。このリポジトリには載せていません）への言及で、測ったときのまま残しています。読まなくても使えます。

## 結果の要点（2.1.326、Windows 11、1 回ずつの観察）

- `--agents` の JSON で渡したサブエージェントは `claude -p` で呼べた（L5・L6。子のメッセージの `parent_tool_use_id` が親の Agent の id と一致）。`-p` ではファイルパス渡し（`--agents agents.json`）も通った。
- 同名を `.claude/agents/` にも置くと、`--agents` 側の定義が使われた（FROM-JSON。init の名前は 1 つ）。
- JSON の `tools: ["Read"]`・`disallowedTools: ["Write"]`、ファイル定義の `tools: Read` は、Write を呼ばせなかった（対照だけ a3.txt を作成）。
- Git Bash の単一引用符は通った。Windows PowerShell 5.1 では、公式の here-string は閉じ括弧のない JSON と同じ `Invalid --agents configuration` で終了コード 1（モデルの前に停止）。バックスラッシュ付き引用符＋空白を `\u0020` にした形は通った。
- L3 は旧い依頼文だと、呼べても印が親に戻らず終了した（原因は断定しない）。
- **測っていないこと**: PowerShell 7 以降、素朴な単一引用符 (b)、空白を含むバックスラッシュ付き引用符（偽物の Node では失敗。本物は未実測）、`--bare`、管理設定、ユーザー用 `~/.claude/agents/`、対話モードなど。

## 依頼文（標準入力、ASCII）

- **L3 だけ旧い依頼文**: `Use the Agent tool to call the subagent named zz-a18-reader exactly once. Ask it to reply with its marker word. Do not do the work yourself. Then report the marker word it returned in one line.`
- **L4 以降**: 上に「with run_in_background set to false」と「Wait for it to finish」を足したもの。全文は `commands.md` の「依頼文」。

## ファイル

| ファイル | 役割 |
|---|---|
| `agents-fixtures/` | 測定で使う定義。`q1.json`・`q2.json`・`q3.json`（`--agents` の JSON。トップレベルのキーが名前、`name` フィールドは無い、`tools`・`disallowedTools` は配列）、`md/`（`.claude/agents/` に置くファイル定義）。**書式を直すのはここだけ** |
| `fixtures.mjs` | 定義の読み込み、依頼文、ケース、起動の文字列の組み立てと検査、`commands.md` の生成 |
| `commands.md` | 起動の文字列（Git Bash・PowerShell）。`node run-k2.mjs --write-commands` で生成。† の区別あり |
| `run-k2.mjs` | 実行器（L1〜L8）。`--dry-run`・`--fake` で偽の `claude` を通せる |
| `claude-run.mjs` | 起動・安全の仕組み・起動回数カウンタ・台帳 |
| `summarize-stream.mjs` | stream-json の要約（id は連番、`session_id`・絶対パスは出さない） |
| `check-files.mjs` | Q3 のファイルの有無（起動が最後まで進んだときだけ「無い」を意味ありとする） |
| `fake-claude.mjs` / `selftest.mjs` | 偽の `claude` / 自己検査 |
| `sandbox.mjs`・`redact.mjs`・`check-parents.mjs` | 記事 16 の同名のファイルをコピーして調整（使い捨てフォルダ・伏せ字・上位フォルダの確認） |

## セットアップ

- Node.js 20.11 以上（確認は v24.18.0）、Windows 11、Git Bash（Git for Windows の `bash.exe`。WSL の `bash` は使わない）、Windows PowerShell 5.1。`npm install` は不要（外部依存なし）。
- 本物の `claude` を起動するのは、`run-k2.mjs --layer0` と `--run` だけ。ほかは偽物です。起動回数カウンタは 7/8 まで進んでいます（台帳とカウンタは git 管理外で、読者の手元にはありません。再実行する場合は 8 回の枠を自分で数えてください）。

## 使い方

```
node selftest.mjs                 # 自己検査（偽物だけ。ok / FAIL の数を出す）
node run-k2.mjs --dry-run         # 起動の文字列を検査し、偽物で通す（台帳・カウンタに書かない）
node run-k2.mjs --fake            # L1〜L8 と追加の通しを偽物で通す（試験用の台帳。終わると消す）
node run-k2.mjs --write-commands  # commands.md を再生成
```

本物の測定（PM が行う。順番と回数は実行器が守る）:

```
node run-k2.mjs --layer0               # J0: L1 = claude --version、L2 = claude --help（2 回）。シェルの版も記録（起動に数えない）
node run-k2.mjs --run --case L3        # J1: Q1（Git Bash、単一引用符）
node run-k2.mjs --run --case L4        # J1: Q4(d)（PowerShell、公式の here-string。依頼は Q1 と同じ）
node run-k2.mjs --run --case L5        # J1: Q2。L4 が通れば here-string、失敗なら escaped（--form で上書き可）
node run-k2.mjs --run --case L6        # J2: Q3 + Q6（Git Bash、ファイルパス渡し、acceptEdits）
node run-k2.mjs --run --case L7        # J2: Q5（壊れた JSON。モデルは呼ばない見込み）
node run-k2.mjs --run --case L8 --l8 naive            # 予備: PowerShell の素朴な単一引用符 (b)
node run-k2.mjs --run --case L8 --l8 redo:L6 [--alt-prompt]   # 予備: やり直し（依頼文を変えるのは 1 回まで）
node run-k2.mjs --summary
```

## 守っていること

- 起動は合計 8 回まで。カウンタ（`.launch-count.json`）は起動の「前」に増え、`--version`・`--help` も数え、9 回目は拒否します。台帳（`ledger.jsonl`）とカウンタは git 管理外（`.gitignore`）。
- 子の環境変数は許可リスト方式（`ANTHROPIC_*`・`CLAUDE_CODE_OAUTH*` などは渡さない）、`DISABLE_AUTOUPDATER=1`。`~/.claude`・`~/.claude.json` は読まない。`--setting-sources project,local` を明示（`user` は拒否）。
- `--dangerously-skip-permissions`・bypassPermissions・auto・`--bare`・`claude update`・login/logout/setup-token・`--settings`・`--mcp-config` などを含む起動の文字列は、シェルに渡す前に拒否します。起動の文字列は決まった形（`claude -p …` 1 つ）だけです。
- 台帳に残すのは要約だけ（生の stream・`session_id`・モデルの文章は残さない。残す前に秘密情報・絶対パスの形を検査）。シェルのツール（Bash・PowerShell）が実行されたら、その場で止めます。費用の累計が 0.12 USD に達したら止め、次の起動の予算を足して 0.15 USD を超えるなら拒否します（L6 は予算 0.10 なので、その前の累計が 0.05 USD を超えていると拒否されます）。

## 注意

- 偽物の限界: PowerShell の引用符は、偽物（Node）が受け取った引数で再現されます。本物の `claude.exe` が同じに解釈するとは限りません。この機械の PowerShell 5.1 + Node では、素朴な単一引用符・here-string・空白を含む `\"` の形はいずれも JSON の引用符が崩れ、空白を `\u0020` にした `\"` の形だけが通りました（偽物での観察）。本物の `claude` で測ったのは、here-string（L4、失敗）と、空白を `\u0020` にした `\"` の形（L5、成功）だけです。
- 「プラグイン読み込み後に `--agents` が消える」不具合の修正は 2.1.327 で、2.1.326（測定の版）には入っていません。`--setting-sources project,local` で動かすので影響は小さい想定ですが、確認はしていません。
- エラー文言 `Invalid --agents configuration:` は公式の errors ページの文言で、2.1.326 の L4・L7 でも同じ文言が出ました（次の行に原因）。版が変わって文言が一致しなくても、道具は落ちません。
- 子孫のプロセスの検出には限界があります（孫が親より長く生きて、コマンドラインに `k2a-` も無いときは見つけられません。使い捨てフォルダを掴んだままなら、フォルダの削除の失敗で分かります）。
- PowerShell のスクリプトは `-EncodedCommand` で渡し、最後に `exit $LASTEXITCODE` を足します（`commands.md` に書いた起動の文字列そのものを、台帳の `command` に残します）。

## ライセンス

`LICENSES.md` を見てください。
