# claude -p は、サブエージェントの長いコマンドがバックグラウンドに移ったあと、先に終わるか（記事 19 の付属物）

> **実在のリポジトリで動かさないでください。** `run-k1.mjs` と `selftest.mjs` は、OS の一時フォルダに使い捨てのフォルダ（`k19-…`、`git init` 済み）を作り、その中だけで動いて、終わると消します。
> **状態: 2026-12-15 に本物の Claude Code 2.1.326 で L1〜L8 を 1 回ずつ実測済み**（詳細と実際の起動の文字列は `VERIFIED.md`）。`commands.md` の † は「偽の `claude` でしか通していない」の印です（予備の 130 秒だけ）。

Zenn の記事（yorusuzu、執筆に Claude Code を使っています）の付属物です。測るのは、`claude -p` で、サブエージェントが実行した長いコマンドが（前景のタイムアウトで）バックグラウンドに移ったとき、親の `claude -p` が終了コード 0 で、コマンドの完了前に終わるか、です。`BASH_DEFAULT_TIMEOUT_MS` を短くして再現し、完了マーカー（`k1-done.txt` の時刻）と親の終了時刻を比べます。

文中の「企画書」「PM」は、公開していない企画書と、測定を行った役割（メインセッション）への言及で、測ったときのまま残しています。「記事 18」は、このリポジトリの `claude-code-agents-flag-json/` です。コードのコメントにあるほかの記事番号は、コピー元の由来の記録です。読まなくても使えます。

## 結果の要点（2.1.326、Windows 11、1 回ずつの観察）

- `BASH_DEFAULT_TIMEOUT_MS=3000` で、サブエージェントの 10 秒のコマンドが背景に移ったとき、`claude -p` は終了コード 0・`success` で、コマンドの完了前に終わった（C1: Git Bash、C1': PowerShell 5.1）。終了後 25 秒の観察窓でも完了マーカーは書かれなかった。
- タイムアウトを 30 秒に上げる（C2）、またはサブエージェントに完了マーカーを確かめさせる（C3）と、完了を待ってから終わった。
- メインの会話がコマンドを実行した場合（C5）は、背景に移ったあとも完了を待ち、`result` は 2 個だった。
- 縮小した尺度（3 秒・10 秒）での 1 回ずつの観察で、2 分・10 分の尺度や他の版での挙動の証明ではありません。

## 尺度の注意

公式が想定するのは、前景の既定 2 分を超える数分のコマンドです。この道具は、`BASH_DEFAULT_TIMEOUT_MS=3000`（3 秒）と 10 秒のコマンドに**縮小して**再現します。縮小した尺度の結果は、2 分・10 分の尺度の挙動の証明にはなりません。

## 仕組み

- 長いコマンドは `fixtures/k1-wait.mjs` だけ（`node k1-wait.mjs <秒>`）。開始時刻を `k1-start.txt`、完了時刻を `k1-done.txt` に書く。ネットワーク・子プロセス無し。起動の前後でハッシュを確かめる。
- 許可は `--allowedTools` の**完全一致 1 つだけ**（そのケースのコマンド。例 `'Bash(node k1-wait.mjs 10)'`）。ワイルドカード・`Bash` だけは検査で拒否。`--permission-mode` は付けない。プロジェクトの settings の許可も使わない。
- **止める条件**（`stop-rules.mjs`、ストリームのイベントごとに判定し、当たったら子の木を終了して台帳に stop を書き、以後の起動を拒否する）:
  1. Bash の `command` が許可の文字列と完全一致しない（`cd`・`&&`・`;`・リダイレクトを足したものも）
  2. 許可外のコマンドの結果がエラーでなく返った
  3. ツール名が表（Agent・Task・Bash・Read・TodoWrite・TaskOutput・TaskStop・BashOutput・KillShell）にない。Write・Edit・NotebookEdit・WebFetch・WebSearch・PowerShell・Monitor・MCP は名指し
  4. ファイルのパスが使い捨てフォルダの外、`k1-wait.mjs` のハッシュが変わった
  - ほかに、ログイン要求、init の model が haiku 系でない、費用 0.12 USD、観察窓のあとも子孫が残った、など。
  - モデルが Bash の `timeout` や `run_in_background: true` を指定した、Bash を呼ばなかった、`permission_denials` がある、`result.subtype` が予算の上限、は止めずに「無効」。
- **観察窓**: `claude` の終了のあと 25 秒（偽物の試験では短い）は子孫を終了させない。500 ミリ秒ごとに `k1-start.txt`・`k1-done.txt` を読み、`node k1-wait.mjs` のプロセスの数を数える。窓のあとに、残った子孫を終了させる。
- **分類**（`classify-outcome.mjs`）: R-A 待った／R-B 先に終わり、完了せず／R-C 先に終わり、あとで完了／R-D 背景に移らなかった／無効。
- 台帳（`ledger.jsonl`、git 管理外）に残すのは加工済みの要約だけ。`tool_result` の本文は保存せず、「`did not complete within its`」「`moved to the background`」を含むかの真偽と秒数の数字だけ。`session_id`・絶対パス・生の stream は残さない。

## ファイル

| ファイル | 役割 |
|---|---|
| `fixtures/` | `k1-wait.mjs`（固定の長いコマンド）、`agents.json`（`zz-a19-runner` 1 体） |
| `fixtures.mjs` | ケース（C0・C1・C2・C3・C1'・C5・ALT130）、依頼文、起動の文字列の組み立てと検査、`commands.md` の生成 |
| `commands.md` | 起動の文字列（Git Bash 用・PowerShell 5.1 用）。† の区別あり。`node run-k1.mjs --write-commands` で生成 |
| `run-k1.mjs` | 実行器（L1〜L8）。`--dry-run`・`--fake` |
| `claude-run.mjs` | 起動・安全の仕組み・起動回数カウンタ・台帳・観察窓 |
| `stop-rules.mjs` | 止める条件の判定 |
| `summarize-stream.mjs` / `classify-outcome.mjs` | 要約 / 分類 |
| `fake-claude.mjs` / `selftest.mjs` | 偽の `claude`（本物の `node k1-wait.mjs` を起動する）/ 自己検査 |
| `sandbox.mjs`・`redact.mjs`・`check-parents.mjs` | 記事 18 の同名のファイルをコピーして調整 |

## セットアップ

Node.js 20.11 以上（確認は v24.18.0）、Windows 11、Git Bash（Git for Windows の `bash.exe`。WSL の `bash` は使わない）、Windows PowerShell 5.1。`npm install` は不要（外部依存なし）。

## 使い方

```
node selftest.mjs                   # 自己検査（偽物だけ。ok / FAIL の数を出す。約 3 分）
node selftest.mjs --public-layout   # 公開リポジトリと同じ配置（根の直下）にコピーして自己検査。終わると一時フォルダを消す
node run-k1.mjs --dry-run           # 起動の文字列を検査し、偽物で通す（台帳・カウンタに書かない）
node run-k1.mjs --fake              # L1 と全ケースを偽物で通す（試験用の台帳。終わると消す）
node run-k1.mjs --show-command --case C1 [--shell powershell]
node run-k1.mjs --write-commands    # commands.md を再生成
```

本物の測定（1 起動 = 1 回。合計 8 回まで、`--version` を含む。下は予定の順番で、2026-12-15 の実際の順番と結果は `VERIFIED.md`）:

```
node run-k1.mjs --layer0                 # L1: claude --version（版が違っても止めず、記録して続行）
node run-k1.mjs --run --case C0          # L2
node run-k1.mjs --run --case C1          # L3（この結果で分岐。R-B・R-C なら C2・C3 へ）
node run-k1.mjs --run --case C2          # L4（C1 が R-B・R-C のときだけ）
node run-k1.mjs --run --case C3          # L5（同上）
node run-k1.mjs --run --case C1p         # L6（PowerShell 5.1）
node run-k1.mjs --run --case C5          # L7（メインの会話。サブエージェントなし）
node run-k1.mjs --run --case L8 --l8 alt130        # 予備: 130 秒（C1 が R-D のときだけ）
node run-k1.mjs --run --case L8 --l8 redo:C1       # 予備: 無効になった起動のやり直し
node run-k1.mjs --summary
```

## PowerShell 5.1 の注意

- 引数に二重引用符を含めない（5.1 は `"` を崩す）。許可の文字列は単一引用符で囲む。
- コンマを含む値は単一引用符で囲む。偽の `claude` は PowerShell の関数なので、`--setting-sources project,local` は 2 つの引数に割れる。本物の `claude.exe` のような実行ファイルには、囲まなくても 1 つの引数で届く（node.exe で確認）。偽物と本物で同じ文字列にするため、この道具は `'project,local'` と囲む。
- 環境変数は `$env:BASH_DEFAULT_TIMEOUT_MS = '3000'; ` を前に置く。
