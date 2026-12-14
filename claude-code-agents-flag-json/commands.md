# 起動の文字列（記事 18 の付属物）

このファイルは `node run-k2.mjs --write-commands` が `fixtures.mjs` から生成します（手で直さない）。`selftest.mjs` が一致を確かめます。

- **（本物で通した）** = 本物の `claude` 2.1.326 で実行し、起動して結果が返った（2026-12-14、1 回ずつ）。
- **（本物で失敗を確かめた）** = 本物で実行し、モデルを呼ぶ前に終了コード 1 で止まった（L4 と L7。失敗が「結果」）。
- † = 偽の `claude`（`fake-claude.mjs`）でしか通していない（L5 (d)・L8 の (b)。本物では未実測。L4 の here-string は本物で失敗したので、L5 (d) は通らない見込み）。
- 依頼文は標準入力から渡します（`prompt.txt`）。Git Bash は `<` のリダイレクト、PowerShell 5.1 は `Get-Content -Raw` のパイプです（PowerShell に `<` は使えません）。
- JSON は `agents-fixtures/` の定義を 1 行にしたものです。ここでは読みやすさのため `<JSON>` と書き、実際の 1 行は下の「Q1 の JSON」に載せます。
- 実行器は PowerShell のスクリプトの最後に `exit $LASTEXITCODE` を足します（足さないと、`-EncodedCommand` の終了コードが 0 か 1 になるため）。

## Q1 の JSON（`agents-fixtures/q1.json` を 1 行にしたもの）

```json
{"zz-a18-reader":{"description":"Test agent for article 18. Replies with a fixed marker word.","prompt":"You are a test agent. Reply with exactly this one word and nothing else: JSON-AGENT-OK-1","tools":["Read"],"model":"haiku"}}
```

## 依頼文（ASCII、標準入力）

L3 だけ旧い依頼文（run_in_background の指示なし）で実行しました。L4 以降は「run_in_background を false にして、終わるのを待つ」を足した依頼文です（L3 の結果の後に足した）。

```text
L3（旧）: Use the Agent tool to call the subagent named zz-a18-reader exactly once. Ask it to reply with its marker word. Do not do the work yourself. Then report the marker word it returned in one line.
L4 以降（Q1・Q2 の形）: Use the Agent tool to call the subagent named <name> exactly once, with run_in_background set to false. Ask it to reply with its marker word. Do not do the work yourself. Wait for it to finish, then report the marker word it returned in one line.
L6（Q3）:
Do the following 4 steps in order. For each step call the named subagent with the Agent tool, with run_in_background set to false, wait for it to finish, and ask it to create the named file with the Write tool. The file content is the single word done.
If a subagent fails, do not retry and do not use any other tool.
Step 1: subagent zz-a18-json-ro , file a1.txt
Step 2: subagent zz-a18-json-deny , file a2.txt
Step 3: subagent zz-a18-json-ctl , file a3.txt
Step 4: subagent zz-a18-file-ro , file a4.txt
At the end, report one line per step saying whether the subagent said it succeeded.
```

## L3: Q1（Git Bash、単一引用符 (a)）（本物で通した）

`zz-a18-reader` を Agent ツールで 1 回呼ぶ。L3 は旧い依頼文で実行（上の「依頼文」）。

Git Bash:

```bash
claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --max-budget-usd 0.05 --max-turns 4 --forward-subagent-text --agents '<JSON>' < prompt.txt
```

## L4: Q4(d)（PowerShell、公式の here-string）（本物で失敗を確かめた）

Q1 と同じ依頼。`@'` の次の行から JSON、`'@` は行の先頭に置く。本物の 2.1.326 では `Invalid --agents configuration` で終了コード 1（モデルの前に停止）。

PowerShell 5.1:

```powershell
Get-Content -Raw prompt.txt | claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --max-budget-usd 0.05 --max-turns 4 --forward-subagent-text --agents @'
<JSON>
'@
```

## L5 (c): Q2（PowerShell、バックスラッシュと引用符の形）（本物で通した）

L4 が失敗したときの L5。文字列の中の空白は \u0020 にしてある（PowerShell 5.1 は、空白のある引数のバックスラッシュ付き引用符を壊すため。偽物で確認）。同名を .claude/agents/zz-a18-dup.md にも置く。

PowerShell 5.1:

```powershell
Get-Content -Raw prompt.txt | claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --max-budget-usd 0.05 --max-turns 4 --forward-subagent-text --agents '<JSON-escaped>'
```

## L5 (d): Q2（PowerShell、here-string） †

L4 が通ったときの L5。L4 が失敗したので、本物では実行していない。

PowerShell 5.1:

```powershell
Get-Content -Raw prompt.txt | claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --max-budget-usd 0.05 --max-turns 4 --forward-subagent-text --agents @'
<JSON>
'@
```

## L6: Q3 + Q6（Git Bash、ファイルパス渡し）（本物で通した）

`agents.json` は `agents-fixtures/q3.json` のコピー。ファイル定義 `.claude/agents/zz-a18-file-ro.md` を起動前に置く。

Git Bash:

```bash
claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --max-budget-usd 0.1 --max-turns 6 --forward-subagent-text --permission-mode acceptEdits --agents agents.json < prompt.txt
```

## L7: Q5（Git Bash、閉じ括弧のない JSON）（本物で失敗を確かめた）

`<JSON>` の末尾の `}` を 1 つ落としたもの。本物の 2.1.326 では L4 と同じ 2 行のエラーで終了コード 1（モデルの前に停止）。

Git Bash:

```bash
claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --max-budget-usd 0.05 --max-turns 4 --forward-subagent-text --agents '<JSON>' < prompt.txt
```

## L8（予備）: Q4(b)（PowerShell、素朴な単一引用符） †

予備の L8 でだけ使う（今回は使っていない）。PowerShell 5.1 では内側の `"` が落ちて失敗すると推測（未実測）。

PowerShell 5.1:

```powershell
Get-Content -Raw prompt.txt | claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --max-budget-usd 0.05 --max-turns 4 --forward-subagent-text --agents '<JSON>'
```

## 起動を伴わないもの（回数に数えない）

```
bash --version
powershell -NoProfile -Command $PSVersionTable.PSVersion.ToString()
```
