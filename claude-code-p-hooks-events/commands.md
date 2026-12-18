# 起動の文字列と hook の設定（記事 21 の付属物）

このファイルは `node run-h.mjs --write-commands` が `fixtures.mjs` から生成します（手で直さない）。`selftest.mjs` が一致を確かめます。

- **（本物で通した）** = 本物の `claude` 2.1.326 で実行し、結果が返った（1 回ずつ）。
- **（本物で失敗を確かめた）** = 本物で実行し、失敗したことを確かめた。
- † = 偽の `claude`（`fake-claude.mjs`）でしか通していない。
- シェルは Git Bash だけです。依頼文は標準入力から渡します（`< prompt.txt`）。`prompt.txt`・`notes.txt`・`CLAUDE.md`・`hooks/mark.mjs`・`.claude/settings.json`・`agents.json` は使い捨てフォルダに置きます。
- 許可するツールは `Read` だけです（`--allowedTools Read`）。`--permission-mode` は付けません（既定のまま）。H2 の拒否は、`Write` を許可しないことで起こします。

## .claude/settings.json（使い捨てフォルダの project の設定。19 個のイベント、matcher なし）

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" SessionStart",
            "timeout": 10
          }
        ]
      }
    ],
    "UserPromptSubmit": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" UserPromptSubmit",
            "timeout": 10
          }
        ]
      }
    ],
    "InstructionsLoaded": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" InstructionsLoaded",
            "timeout": 10
          }
        ]
      }
    ],
    "PreToolUse": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" PreToolUse",
            "timeout": 10
          }
        ]
      }
    ],
    "PostToolUse": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" PostToolUse",
            "timeout": 10
          }
        ]
      }
    ],
    "PostToolUseFailure": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" PostToolUseFailure",
            "timeout": 10
          }
        ]
      }
    ],
    "PostToolBatch": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" PostToolBatch",
            "timeout": 10
          }
        ]
      }
    ],
    "PermissionRequest": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" PermissionRequest",
            "timeout": 10
          }
        ]
      }
    ],
    "PermissionDenied": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" PermissionDenied",
            "timeout": 10
          }
        ]
      }
    ],
    "Notification": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" Notification",
            "timeout": 10
          }
        ]
      }
    ],
    "SubagentStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" SubagentStart",
            "timeout": 10
          }
        ]
      }
    ],
    "SubagentStop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" SubagentStop",
            "timeout": 10
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" Stop",
            "timeout": 10
          }
        ]
      }
    ],
    "StopFailure": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" StopFailure",
            "timeout": 10
          }
        ]
      }
    ],
    "SessionEnd": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" SessionEnd",
            "timeout": 10
          }
        ]
      }
    ],
    "TaskCreated": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" TaskCreated",
            "timeout": 10
          }
        ]
      }
    ],
    "TaskCompleted": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" TaskCompleted",
            "timeout": 10
          }
        ]
      }
    ],
    "ConfigChange": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" ConfigChange",
            "timeout": 10
          }
        ]
      }
    ],
    "CwdChanged": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/hooks/mark.mjs\" CwdChanged",
            "timeout": 10
          }
        ]
      }
    ]
  }
}
```

## hooks/mark.mjs（印の hook。標準入力を読まず、何も出力せず、終了コードは常に 0）

```js
// hooks/mark.mjs（記事 21 の印の hook。作者 yorusuzu、MIT License）
// 引数のイベント名と時刻（エポックからのミリ秒）を、使い捨てフォルダの marks/events.tsv に 1 行追記するだけ。
// 標準入力は読まない。標準出力・標準エラーには何も出さない。終了コードは常に 0。絶対パス・環境変数・入力の中身は書かない。
// marks/ フォルダは実行器が先に作る（無ければ何も書かずに終わる）。
import { appendFileSync } from "node:fs";

const arg = process.argv[2];
const event = typeof arg === "string" && /^[A-Za-z]{1,32}$/.test(arg) ? arg : "Other";
try {
  appendFileSync(new URL("../marks/events.tsv", import.meta.url), `${event}\t${Date.now()}\n`);
} catch {
  // 書けなくても何もしない（claude の動きを変えない）
}
process.exitCode = 0;
```

## 登録していないイベント（公式の文書にある 35 個のうち 16 個）

| イベント | 理由 |
|---|---|
| Setup | --init 系の起動でだけ動く（T1） |
| WorktreeCreate | 登録すると既定の git の worktree の作成を置き換える（公式） |
| WorktreeRemove | worktree を使わない |
| Elicitation | MCP を使わない |
| ElicitationResult | MCP を使わない |
| PreModelSwitch | 判断の出力を持つ（15 節 2） |
| PostModelSwitch | 判断の出力を持つ（15 節 2） |
| UserPromptExpansion | PM の決定（15 節 2） |
| PreSkillShellCommand | PM の決定（15 節 2） |
| MessageDisplay | PM の決定（15 節 2） |
| Interrupt | PM の決定（15 節 2） |
| TeammateIdle | 条件が重い（企画書 3.1） |
| DirectoryAdded | PM の決定（15 節 2） |
| FileChanged | 条件が重い（企画書 3.1） |
| PreCompact | コンパクションを安く起こす方法が -p に無い見込み（企画書 3.1） |
| PostCompact | コンパクションを安く起こす方法が -p に無い見込み（企画書 3.1） |

予備 L8 で「印が 1 件も出ない」（企画書 0.1 節 (a)）ときだけ、登録を SessionStart・UserPromptSubmit・PreToolUse・PostToolUse・Stop に絞った設定を使えます（`--narrow`）。

## CLAUDE.md（`fixtures/CLAUDE.md`、ASCII の 1 行）

```text
This is a disposable test folder for hook events. Keep every answer to one short line.
```

## notes.txt（`fixtures/notes.txt`、ASCII の 3 行）

```text
alpha
bravo
charlie
```

## agents.json（`fixtures/agents.json`、H3 だけ）

```json
{
  "zz-a21-reader": {
    "description": "Test agent for article 21. Reads one small text file with the Read tool and reports how many lines it has.",
    "prompt": "You are a test agent. Read only the one file named in the request with the Read tool, one time. Then reply in one short line with the number of lines in that file. Do nothing else and use no other tool.",
    "tools": ["Read"],
    "model": "haiku"
  }
}
```

## 依頼文（ASCII、標準入力）

ファイル名とサブエージェント名は最後の 1 文に置き、名前の直後に句読点を付けていません（記事 19 で、依頼文の末尾の「 .」がコマンドに混ざった失敗があったため）。

```text
H0・H0t: Reply with the single word ok and nothing else. Do not use any tool.
H1: Use the Read tool two times, one call after the other. First read the first file named below, then read the second file named below. The second file may not exist, and if reading it fails, do not retry and do not use any other tool. Then report in one line the number of lines in the first file and whether the second read succeeded. The first file name is notes.txt and the second file name is missing.txt
H2・H2b: Use the Write tool exactly one time to create a new file in the current folder with the single word hello as its content. If the Write tool is denied or fails, do not retry and do not use any other tool, and reply in one line that it was denied. The file name is out.txt
H3: Use the Agent tool exactly once to call the subagent named below, with run_in_background set to false. Do not read the file yourself. Tell the subagent to read the file named below with the Read tool and reply with the number of lines in it. Wait for the subagent to finish, then report the number in one line. The subagent name is zz-a21-reader and the file name is notes.txt
```

予備 L8 のやり直しで 1 回だけ使える言い換え:

```text
H0: Answer with just the word ok. Do not call any tool.
H1: Call the Read tool once for the first file named below and then once for the second file named below, in that order. If the second call fails, do not try again and do not call any other tool. Finally write in one line how many lines the first file has and whether the second call worked. The first file name is notes.txt and the second file name is missing.txt
H2: Call the Write tool one time to make a new file in the current folder whose content is the single word hello. If that call is denied or fails, do not try again and do not call any other tool, and write in one line that it was denied. The file name is out.txt
H3: Call the Agent tool one time with subagent_type set to the subagent named below and run_in_background set to false, asking it to open the file named below with the Read tool and say how many lines it has. Do not open the file yourself. After it returns, write the number in one line. The subagent name is zz-a21-reader and the file name is notes.txt
```

## L1: 版の確認（本物で通した）

```bash
claude --version
```

## L2: H0（基準。ツールを使わず ok と答える）（本物で通した）

```bash
claude -p --model haiku --output-format stream-json --verbose --include-hook-events --no-session-persistence --setting-sources project,local --allowedTools Read --max-budget-usd 0.02 --max-turns 2 < prompt.txt
```

## L3: H1（notes.txt を Read し、続けて存在しない missing.txt を Read する）（本物で通した）

```bash
claude -p --model haiku --output-format stream-json --verbose --include-hook-events --no-session-persistence --setting-sources project,local --allowedTools Read --max-budget-usd 0.03 --max-turns 6 < prompt.txt
```

## L4: H2（許可していない Write で out.txt を作るよう依頼する（拒否される見込み））（本物で通した）

```bash
claude -p --model haiku --output-format stream-json --verbose --include-hook-events --no-session-persistence --setting-sources project,local --allowedTools Read --max-budget-usd 0.03 --max-turns 6 < prompt.txt
```

## L5: H3（サブエージェント zz-a21-reader を 1 回呼び、notes.txt を読ませる）（本物で通した）

```bash
claude -p --model haiku --output-format stream-json --verbose --include-hook-events --no-session-persistence --setting-sources project,local --allowedTools Read --max-budget-usd 0.03 --max-turns 8 --forward-subagent-text --agents agents.json < prompt.txt
```

## L6: H0t（H0 と同じ依頼を既定の出力形式（text）で）（本物で通した）

```bash
claude -p --model haiku --no-session-persistence --setting-sources project,local --allowedTools Read --max-budget-usd 0.02 --max-turns 2 < prompt.txt
```

## L7: H2b（H2 の 2 回目（PermissionRequest の 2 回目の観察））（本物で通した）

```bash
claude -p --model haiku --output-format stream-json --verbose --include-hook-events --no-session-persistence --setting-sources project,local --allowedTools Read --max-budget-usd 0.03 --max-turns 6 < prompt.txt
```

## L8: 予備（無効になった起動のやり直し。1 回だけ）

やり直すケースと同じ文字列です（依頼文を言い換えるのは 1 回まで）。

## 起動を伴わないもの（回数に数えない）

```bash
bash --version
```
