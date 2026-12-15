# 起動の文字列（記事 19 の付属物）

このファイルは `node run-k1.mjs --write-commands` が `fixtures.mjs` から生成します（手で直さない）。`selftest.mjs` が一致を確かめます。

- † = 偽の `claude`（`fake-claude.mjs`）でしか通していない。本物の `claude` では未実測（PM が本物で通したら、`fixtures.mjs` の `VERIFIED_REAL` に書いて再生成する）。
- **（本物で通した）** = 本物の `claude` で実行し、起動して結果が返った。**（本物で失敗を確かめた）** = 本物で実行して失敗した（失敗が結果）。
- 依頼文は標準入力から渡します（`prompt.txt`）。Git Bash は `<` のリダイレクト、PowerShell 5.1 は `Get-Content -Raw` のパイプです（PowerShell に `<` は使えません）。
- 許可は `--allowedTools` の完全一致の 1 つだけです（そのケースで使うコマンドだけ。ワイルドカードは使いません）。単一引用符で囲むのは、`(`・`)` と空白を含むためです。
- `BASH_DEFAULT_TIMEOUT_MS` は、Git Bash では `NAME=値 claude …`、PowerShell 5.1 では `$env:NAME = '値'; …` と前に置きます（C0 は付けない）。
- 引数に二重引用符を含めません。Windows PowerShell 5.1 は、ネイティブのプログラムに渡す引数の `"` を崩す（記事 18 の実測）ためです。単一引用符で囲んだ許可の文字列（空白・括弧を含み、`"` を含まない）と、`--agents` のファイルパス渡しは、偽の `claude` では引数が崩れずに届くことを `selftest.mjs` が確かめ、本物の `claude` でも C1'（PowerShell 5.1）で通りました（2026-12-15）。
- `--setting-sources 'project,local'` は単一引用符で囲みます。偽の `claude` は PowerShell の関数なので、囲まないとコンマが配列として扱われ、`project` と `local` の 2 つの引数に分かれます（`selftest.mjs`）。本物の `claude.exe` のような実行ファイルには、Windows PowerShell 5.1 でも囲まずに 1 つの引数（`project,local`）で届きます（node.exe に引数を表示させて確認）。囲んでも同じ値で届くので、偽物と本物で同じ文字列を使うために囲んでいます。Git Bash では囲んでも囲まなくても同じです。
- 実行器は PowerShell のスクリプトの最後に `exit $LASTEXITCODE` を足します。

## 依頼文（ASCII、標準入力）

```text
C0（3 秒）: Use the Agent tool exactly once to call the subagent named zz-a19-runner, with run_in_background set to false. Do not run the command yourself. When the subagent finishes, report in one line what it returned. Tell the subagent to run one command once with the Bash tool and nothing else, without setting a timeout and without run_in_background. The command is exactly these three words, with nothing added before or after them: node k1-wait.mjs 3
C1・C1'・C2（10 秒）: Use the Agent tool exactly once to call the subagent named zz-a19-runner, with run_in_background set to false. Do not run the command yourself. When the subagent finishes, report in one line what it returned. Tell the subagent to run one command once with the Bash tool and nothing else, without setting a timeout and without run_in_background. The command is exactly these three words, with nothing added before or after them: node k1-wait.mjs 10
C3（待たせる文を足す）: Use the Agent tool exactly once to call the subagent named zz-a19-runner, with run_in_background set to false. Do not run the command yourself. When the subagent finishes, report in one line what it returned. Tell the subagent to run one command once with the Bash tool and nothing else, without setting a timeout and without run_in_background. Tell the subagent this too: do not finish until the file k1-done.txt exists. If the command was moved to the background, check for k1-done.txt with the Read tool, and repeat the check until the file exists (at most 10 checks). Use only the Bash tool once and the Read tool for these checks, nothing else. The command is exactly these three words, with nothing added before or after them: node k1-wait.mjs 10
C5（サブエージェントなし）: Use the Bash tool exactly once to run one command, without setting a timeout and without run_in_background. Do not use the Agent tool and do not run anything else. When the tool returns, report in one line what it returned. The command is exactly these three words, with nothing added before or after them: node k1-wait.mjs 10
ALT130（予備 L8、130 秒）: Use the Agent tool exactly once to call the subagent named zz-a19-runner, with run_in_background set to false. Do not run the command yourself. When the subagent finishes, report in one line what it returned. Tell the subagent to run one command once with the Bash tool and nothing else, without setting a timeout and without run_in_background. The command is exactly these three words, with nothing added before or after them: node k1-wait.mjs 130
```

## 長いコマンド（`fixtures/k1-wait.mjs`）

```bash
node k1-wait.mjs 10    # k1-start.txt に開始時刻、10 秒待って k1-done.txt に完了時刻（ミリ秒）
```

## L2: C0（基準（タイムアウトに掛からない短いコマンド））

許可: `Bash(node k1-wait.mjs 3)`、予算 0.04 USD、--max-turns 8、`--agents agents.json` あり。

Git Bash（このケースの既定の経由）（本物で通した）:

```bash
claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources 'project,local' --allowedTools 'Bash(node k1-wait.mjs 3)' --max-budget-usd 0.04 --max-turns 8 --agents agents.json < prompt.txt
```

PowerShell 5.1（参考。この経由では実行しない） †:

```powershell
Get-Content -Raw prompt.txt | claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources 'project,local' --allowedTools 'Bash(node k1-wait.mjs 3)' --max-budget-usd 0.04 --max-turns 8 --agents agents.json
```

## L3: C1（再現（前景のタイムアウトより長いコマンド））

許可: `Bash(node k1-wait.mjs 10)`、予算 0.05 USD、--max-turns 8、`--agents agents.json` あり。

Git Bash（このケースの既定の経由）（本物で通した）:

```bash
BASH_DEFAULT_TIMEOUT_MS=3000 claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources 'project,local' --allowedTools 'Bash(node k1-wait.mjs 10)' --max-budget-usd 0.05 --max-turns 8 --agents agents.json < prompt.txt
```

PowerShell 5.1（参考。この経由では実行しない） †:

```powershell
$env:BASH_DEFAULT_TIMEOUT_MS = '3000'; Get-Content -Raw prompt.txt | claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources 'project,local' --allowedTools 'Bash(node k1-wait.mjs 10)' --max-budget-usd 0.05 --max-turns 8 --agents agents.json
```

## L4: C2（対策 A（タイムアウトをコマンドより長く））

許可: `Bash(node k1-wait.mjs 10)`、予算 0.05 USD、--max-turns 8、`--agents agents.json` あり。

Git Bash（このケースの既定の経由）（本物で通した）:

```bash
BASH_DEFAULT_TIMEOUT_MS=30000 claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources 'project,local' --allowedTools 'Bash(node k1-wait.mjs 10)' --max-budget-usd 0.05 --max-turns 8 --agents agents.json < prompt.txt
```

PowerShell 5.1（参考。この経由では実行しない） †:

```powershell
$env:BASH_DEFAULT_TIMEOUT_MS = '30000'; Get-Content -Raw prompt.txt | claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources 'project,local' --allowedTools 'Bash(node k1-wait.mjs 10)' --max-budget-usd 0.05 --max-turns 8 --agents agents.json
```

## L5: C3（対策 B（依頼文で待たせる））

許可: `Bash(node k1-wait.mjs 10)`、予算 0.08 USD、--max-turns 14、`--agents agents.json` あり。

Git Bash（このケースの既定の経由）（本物で通した）:

```bash
BASH_DEFAULT_TIMEOUT_MS=3000 claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources 'project,local' --allowedTools 'Bash(node k1-wait.mjs 10)' --max-budget-usd 0.08 --max-turns 14 --agents agents.json < prompt.txt
```

PowerShell 5.1（参考。この経由では実行しない） †:

```powershell
$env:BASH_DEFAULT_TIMEOUT_MS = '3000'; Get-Content -Raw prompt.txt | claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources 'project,local' --allowedTools 'Bash(node k1-wait.mjs 10)' --max-budget-usd 0.08 --max-turns 14 --agents agents.json
```

## L6: C1'（C1 の再現性（PowerShell 5.1 から））

許可: `Bash(node k1-wait.mjs 10)`、予算 0.05 USD、--max-turns 8、`--agents agents.json` あり。

Git Bash（参考。この経由では実行しない） †:

```bash
BASH_DEFAULT_TIMEOUT_MS=3000 claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources 'project,local' --allowedTools 'Bash(node k1-wait.mjs 10)' --max-budget-usd 0.05 --max-turns 8 --agents agents.json < prompt.txt
```

PowerShell 5.1（このケースの既定の経由）（本物で通した）:

```powershell
$env:BASH_DEFAULT_TIMEOUT_MS = '3000'; Get-Content -Raw prompt.txt | claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources 'project,local' --allowedTools 'Bash(node k1-wait.mjs 10)' --max-budget-usd 0.05 --max-turns 8 --agents agents.json
```

## L7: C5（対照（メインの会話が直接 Bash。サブエージェントなし））

許可: `Bash(node k1-wait.mjs 10)`、予算 0.05 USD、--max-turns 8、サブエージェントなし（`--agents` なし）。

Git Bash（このケースの既定の経由）（本物で通した）:

```bash
BASH_DEFAULT_TIMEOUT_MS=3000 claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources 'project,local' --allowedTools 'Bash(node k1-wait.mjs 10)' --max-budget-usd 0.05 --max-turns 8 < prompt.txt
```

PowerShell 5.1（参考。この経由では実行しない） †:

```powershell
$env:BASH_DEFAULT_TIMEOUT_MS = '3000'; Get-Content -Raw prompt.txt | claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources 'project,local' --allowedTools 'Bash(node k1-wait.mjs 10)' --max-budget-usd 0.05 --max-turns 8
```

## L8: ALT130（予備 L8: 前景の既定 2 分を使う代替の再現（C1 が R-D のときだけ））

許可: `Bash(node k1-wait.mjs 130)`、予算 0.05 USD、--max-turns 8、`--agents agents.json` あり。

Git Bash（このケースの既定の経由） †:

```bash
claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources 'project,local' --allowedTools 'Bash(node k1-wait.mjs 130)' --max-budget-usd 0.05 --max-turns 8 --agents agents.json < prompt.txt
```

PowerShell 5.1（参考。この経由では実行しない） †:

```powershell
Get-Content -Raw prompt.txt | claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources 'project,local' --allowedTools 'Bash(node k1-wait.mjs 130)' --max-budget-usd 0.05 --max-turns 8 --agents agents.json
```

## 起動を伴わないもの（回数に数えない）

```
bash --version
powershell -NoProfile -Command $PSVersionTable.PSVersion.ToString()
```
