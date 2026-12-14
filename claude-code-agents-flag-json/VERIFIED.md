# VERIFIED（記事 18 の付属物）

実測日: 2026-12-14（JST）。実行者: PM（`node run-k2.mjs --layer0`・`--run --case L3〜L7`）。台帳 `ledger.jsonl` は git 管理外。ここに写したのは台帳の要約だけです（id・session_id・絶対パス・ユーザー名は入れていません）。

## 環境

| 項目 | 値 |
|---|---|
| OS | Windows 11 |
| Claude Code | 2.1.326（`claude --version`。init の版も同じ） |
| Git Bash | GNU bash 5.3.9（x86_64-pc-cygwin） |
| PowerShell | Windows PowerShell 5.1（5.1.26100.x） |
| Node.js（実行器） | v24.18.0 |
| モデル | `--model haiku`（init は claude-haiku-5-5。子のモデルも claude-haiku-5-5） |
| 起動回数 | 7 / 8（L1〜L7。予備 L8 は使っていない）。費用の推定は累計 約 0.013 USD（クライアント側の推定値で、Pro の枠消費とは対応しない） |
| 共通の引数 | `-p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --max-budget-usd <0.05 か 0.1> --max-turns <4 か 6> --forward-subagent-text`（L2 の `--help` に `--agents`・`--forward-subagent-text`・`--permission-mode` などがあることを確認。`--max-turns` は `--help` に載らないが指定した） |

## 依頼文について（重要）

**L3 だけ旧い依頼文**（`run_in_background` の指示なし）で実行しました。L3 の結果を見て、L4 以降の依頼文に「`run_in_background` を false にして、終わるのを待つ」を足しました。L3 は集計器が `run_in_background` をまだ記録していなかったので、背景実行だったかは不明です。両方の文面は `commands.md` にあります。

## 結果（1 回ずつの観察。「毎回」とは書かない）

| 起動 | 内容 | 結果 |
|---|---|---|
| L1 | `claude --version` | 2.1.326 |
| L2 | `claude --help` | `--agents`・`--forward-subagent-text`・`--max-budget-usd`・`--no-session-persistence`・`--permission-mode` などすべてあり。`--max-turns` は載っていない |
| L3 | Q1（Git Bash、単一引用符、旧い依頼文） | 終了コード 0、success、num_turns 1、費用 約 0.0032 USD。init の agents に `zz-a18-reader` が出た。Agent の tool_use が 1 回（subagent_type が一致）。子のメッセージ 1 件の `parent_tool_use_id` が親の id と一致、子のモデルは haiku。**ただし印（JSON-AGENT-OK-1）は親の tool_result に戻らなかった** |
| L4 | Q4(d)（PowerShell 5.1、公式の here-string、新しい依頼文） | 終了コード 1、モデルを呼ぶ前に停止（費用なし）。標準エラー: `Error: Invalid --agents configuration:` の次の行に `invalid JSON: JSON Parse error: Expected '}'` |
| L5 | Q2 ＋ Q4(c)（PowerShell 5.1、`\"` と、空白を `\u0020` にした JSON） | 終了コード 0、success、num_turns 2、費用 約 0.0026 USD。同名を `.claude/agents/zz-a18-dup.md`（FROM-FILE）にも置いたが、返った印は **FROM-JSON**（`--agents` が使われた）。init の自作の名前 `zz-a18-dup` は 1 つ。`run_in_background: false`。印が親の tool_result（681 文字）と最終 result に戻った |
| L6 | Q3 ＋ Q6（Git Bash、`--agents agents.json`、`--permission-mode acceptEdits`） | 終了コード 0、success、num_turns 5、費用 約 0.0075 USD。Agent 4 回（すべて `run_in_background: false`）、子のメッセージ 14 件すべて親の id と一致。JSON `tools: ["Read"]`（a1）・JSON `disallowedTools: ["Write"]`（a2）・ファイル定義 `tools: Read`（a4）の 3 体は Write を呼ばず WRITE-FAILED と返答、ファイルなし。対照（`tools: ["Read","Write"]`）だけ Write を呼び WROTE-OK、`a3.txt` が作られた。`permission_denials` 0、No such tool 0 件 |
| L7 | Q5（Git Bash、閉じ括弧のない JSON） | 終了コード 1、モデルを呼ぶ前に停止（費用なし）。標準エラーは L4 と同じ 2 行（`Error: Invalid --agents configuration:` と `invalid JSON: JSON Parse error: Expected '}'`）。標準出力に JSON の行なし |

- init の agents: 組み込み 5 つ（claude・Explore・general-purpose・Plan・statusline-setup）と自作に加え、自作・組み込み以外が 1 件ありました（名前は記録していません。`--setting-sources project,local` でも出た。何かは未確認）。
- L4 と L7 のエラー文言は、公式の errors ページの `Invalid --agents configuration` と一致しました（原因の行は 2.1.326 の実測）。
- 子のモデルは JSON の `model: "haiku"` を指定して claude-haiku-5-5 でした（見えただけ。`model` が効いた証拠とは書かない）。

## 実際に実行した文字列（台帳の `command`）

依頼文は `prompt.txt`（使い捨てフォルダの中）から標準入力で渡しました。PowerShell は `-EncodedCommand` で、末尾に `exit $LASTEXITCODE` を足して実行しています（下の文字列には含まれません）。

### L3（Git Bash）
```bash
claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --max-budget-usd 0.05 --max-turns 4 --forward-subagent-text --agents '{"zz-a18-reader":{"description":"Test agent for article 18. Replies with a fixed marker word.","prompt":"You are a test agent. Reply with exactly this one word and nothing else: JSON-AGENT-OK-1","tools":["Read"],"model":"haiku"}}' < prompt.txt
```

### L4（PowerShell 5.1、here-string。`@'` の次の行から JSON、`'@` は行の先頭）
```powershell
Get-Content -Raw prompt.txt | claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --max-budget-usd 0.05 --max-turns 4 --forward-subagent-text --agents @'
{"zz-a18-reader":{"description":"Test agent for article 18. Replies with a fixed marker word.","prompt":"You are a test agent. Reply with exactly this one word and nothing else: JSON-AGENT-OK-1","tools":["Read"],"model":"haiku"}}
'@
```

### L5（PowerShell 5.1、バックスラッシュ付き引用符。空白は \u0020）
```powershell
Get-Content -Raw prompt.txt | claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --max-budget-usd 0.05 --max-turns 4 --forward-subagent-text --agents '{\"zz-a18-dup\":{\"description\":\"Duplicate-name\u0020test\u0020agent\u0020defined\u0020by\u0020the\u0020JSON\u0020flag.\",\"prompt\":\"You\u0020are\u0020a\u0020test\u0020agent.\u0020Reply\u0020with\u0020exactly\u0020this\u0020one\u0020word\u0020and\u0020nothing\u0020else:\u0020FROM-JSON\",\"tools\":[\"Read\"],\"model\":\"haiku\"}}'
```

### L6（Git Bash。`agents.json` は `agents-fixtures/q3.json` のコピー）
```bash
claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --max-budget-usd 0.1 --max-turns 6 --forward-subagent-text --permission-mode acceptEdits --agents agents.json < prompt.txt
```

### L7（Git Bash。JSON の末尾の `}` を 1 つ落とした）
```bash
claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --max-budget-usd 0.05 --max-turns 4 --forward-subagent-text --agents '{"zz-a18-reader":{"description":"Test agent for article 18. Replies with a fixed marker word.","prompt":"You are a test agent. Reply with exactly this one word and nothing else: JSON-AGENT-OK-1","tools":["Read"],"model":"haiku"}' < prompt.txt
```

## 測っていないこと

- PowerShell 7 以降（この環境は Windows PowerShell 5.1 だけ）。
- PowerShell の素朴な単一引用符 (b)（予備 L8 は使っていない）。here-string (d) は L4 で失敗、バックスラッシュ付き引用符は空白を \u0020 にした形だけ測った。**空白を含む形は本物では測っていない**（偽物の Node では失敗）。
- `--bare`、管理設定との優先、プラグイン・`~/.claude/agents/` との同名、`--safe-mode`、`permissionMode`・`hooks`・`mcpServers`・`skills` を JSON に書いた場合、対話モード、他の版・OS、孫の起動、同じ条件の繰り返し。
- L3 の「印が戻らなかった」原因（背景実行だったか）は断定しない。
- 「プラグイン読み込み後に `--agents` が消える」不具合の修正は 2.1.327（測定の版 2.1.326 には入っていない）。`--setting-sources project,local` で動かしたので影響は小さい想定だが、確認していない。

## 道具の確認（T3）

- `node selftest.mjs`: ok 106 / FAIL 0。`node run-k2.mjs --dry-run`・`--fake`: すべて期待どおり。
- `scanResidue()`: 使い捨てフォルダの消し残し 0。台帳: 秘密情報・絶対パスの形 0、`session_id` の文字列なし。

## 測定の後の変更（2026-12-14）

- `sandbox.mjs` の「書いてはいけない場所」のうち、リポジトリの根の決め方を変えました。測定のときは、このフォルダの 2 つ上（`resolve(here, "..", "..")`）と決め打ちしていました。そのため、公開リポジトリのようにリポジトリの根の直下に置くとドライブの根が禁止になり、%TEMP% の下の使い捨てフォルダまで拒否して、自己検査が止まりました。いまは、上へたどって最初に `.git` がある場所（無ければこのフォルダ自身）を使います。
- 測定（L1〜L7）に使った版とは、この 1 点だけが違います。変更の後、元の置き場所（2 階層下）と、公開リポジトリと同じ置き場所（1 階層下）の両方で、`node selftest.mjs`（ok 106 / FAIL 0）、`node run-k2.mjs --dry-run`・`--fake`（すべて期待どおり）を確認しました。本物の `claude` は起動していません。
