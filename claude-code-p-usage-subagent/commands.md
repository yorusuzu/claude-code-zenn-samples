# 起動の文字列（記事 20 の付属物）

このファイルは `node run-u.mjs --write-commands` が `fixtures.mjs` から生成します（手で直さない）。`selftest.mjs` が一致を確かめます。

- **（本物で通した）** = 本物の `claude` 2.1.326 で実行し、結果が返った（1 回ずつ）。
- **（本物で失敗を確かめた）** = 本物で実行し、失敗したことを確かめた。
- † = 偽の `claude`（`fake-claude.mjs`）でしか通していない。
- シェルは Git Bash だけです。依頼文は標準入力から渡します（`< prompt.txt`）。`prompt.txt`・`notes.txt`・`agents.json` は使い捨てフォルダに置きます。
- 許可するツールは `Read` だけです（`--allowedTools Read`）。`--permission-mode` は付けません（既定のまま）。

## agents.json（`fixtures/agents.json`）

```json
{
  "zz-a20-reader": {
    "description": "Test agent for article 20. Reads one small text file with the Read tool and reports how many lines it has.",
    "prompt": "You are a test agent. Read only the one file named in the request with the Read tool, one time. Then reply in one short line with the number of lines in that file. Do nothing else and use no other tool.",
    "tools": ["Read"],
    "model": "haiku"
  }
}
```

## notes.txt（`fixtures/notes.txt`、ASCII の 3 行）

```text
alpha
bravo
charlie
```

## 依頼文（ASCII、標準入力）

ファイル名とサブエージェント名は最後の 1 文に置き、名前の直後に句読点を付けていません（記事 19 で、依頼文の末尾の「 .」がコマンドに混ざった失敗があったため）。

```text
U0・U0': Read the file named below yourself with the Read tool, one time, and report the number of lines in it in one line. Do not use any other tool and do not use the Agent tool. The file name is notes.txt
U1・U1'・U1J: Use the Agent tool exactly once to call the subagent named below, with run_in_background set to false. Do not read the file yourself. Tell the subagent to read the file named below with the Read tool and reply with the number of lines in it. Wait for the subagent to finish, then report the number in one line. The subagent name is zz-a20-reader and the file name is notes.txt
U2: Use the Agent tool exactly three times, one call after another, to call the subagent named below each time, with run_in_background set to false for every call. Wait for each call to finish before making the next one. Do not read the file yourself. Each time, tell the subagent to read the file named below with the Read tool and reply with the number of lines in it. At the end, report the three numbers in one line. The subagent name is zz-a20-reader and the file name is notes.txt
```

予備 L8 のやり直しで 1 回だけ使える言い換え:

```text
U0: Use only the Read tool, exactly one time, to open the file named below, and then write how many lines it has in one line. Do not call any other tool. The file name is notes.txt
U1: Call the Agent tool one time with subagent_type set to the subagent named below and run_in_background set to false, asking it to open the file named below with the Read tool and say how many lines it has. Do not open the file yourself. After it returns, write the number in one line. The subagent name is zz-a20-reader and the file name is notes.txt
U2: Call the Agent tool three separate times, waiting for each to return before the next, each time with subagent_type set to the subagent named below and run_in_background set to false, asking it to open the file named below with the Read tool and say how many lines it has. Do not open the file yourself. At the end, write the three numbers in one line. The subagent name is zz-a20-reader and the file name is notes.txt
```

## L1: 版の確認（本物で通した）

```bash
claude --version
```

## L2: U0（基準。サブエージェントなし。メインが notes.txt を Read する）（本物で通した）

```bash
claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --allowedTools Read --max-budget-usd 0.02 --max-turns 4 < prompt.txt
```

## L3: U1（サブエージェント 1 回）（本物で通した）

```bash
claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --allowedTools Read --max-budget-usd 0.03 --max-turns 8 --forward-subagent-text --agents agents.json < prompt.txt
```

## L4: U2（サブエージェント 3 回（同じ 1 体を順に））（本物で通した）

```bash
claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --allowedTools Read --max-budget-usd 0.04 --max-turns 12 --forward-subagent-text --agents agents.json < prompt.txt
```

## L5: U0'（U0 の 2 回目（揺れを見る））（本物で通した）

```bash
claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --allowedTools Read --max-budget-usd 0.02 --max-turns 4 < prompt.txt
```

## L6: U1'（U1 の 2 回目（揺れを見る））（本物で通した）

```bash
claude -p --model haiku --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --allowedTools Read --max-budget-usd 0.03 --max-turns 8 --forward-subagent-text --agents agents.json < prompt.txt
```

## L7: U1J（U1 を --output-format json（単一の JSON）で。形（フィールドの有無）を見る）（本物で通した）

```bash
claude -p --model haiku --output-format json --no-session-persistence --setting-sources project,local --allowedTools Read --max-budget-usd 0.03 --max-turns 8 --agents agents.json < prompt.txt
```

## L8: 予備（無効になった起動のやり直し。1 回だけ）

やり直すケースと同じ文字列です（依頼文を言い換えるのは 1 回まで）。

## 起動を伴わないもの（回数に数えない）

```bash
bash --version
```
