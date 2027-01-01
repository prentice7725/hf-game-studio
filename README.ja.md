# hf-game-studio

[한국어](README.md) · [English](README.en.md) · [変更履歴](CHANGELOG.md)

hf-game-studio は、ゲームのアイデアを企画書と作業計画にまとめ、実装した機能が計画どおりに動くかを確かめるための AI コーディング支援スキルです。開発中のゲームなら、画面やルールを一つだけ選んで始められます。

たとえば、Codex でこんなふうに頼んでみてください。

> $hf-game-studio 落とし物を調べて持ち主に返すゲームを作りたい。初日に一つの品物を調べて返すところまでを企画して。作業ごとに完了条件を決めて、実装に入る前に計画を見せてほしい。

まず、ゲーム企画書（GDD）でプレイヤーの行動を確認します。作業カードには変更対象のファイル、完了条件、確認方法がまとまっています。この例なら、初日を最後まで遊べるか、セーブデータを読み込んでも品物を返した記録が残るかを確かめます。

## インストール

Node.js 24 以上と Git に加え、Codex、Claude Code、Antigravity、Gemini CLI のいずれかが必要です。インストール時に外部モデルを呼び出すことはありません。

### 1. 配布フォルダーを準備する

```bash
git clone https://github.com/prentice7725/hf-game-studio.git
cd hf-game-studio
npm run distribute -- ../hf-studio-0.8.1
cd ../hf-studio-0.8.1
```

GitHub Actions から `hf-game-studio` アーティファクトを入手した場合は、中の `tar.gz` を展開して配布フォルダーに移動してください。以降のインストールコマンドはここで実行します。

### 2. ツールごとにインストール方法を一つ選ぶ

**Codex プラグイン**

```bash
codex plugin marketplace add .
codex plugin add hf-game-studio@hf-studio
```

**Claude Code プラグイン**

```bash
claude plugin marketplace add .
claude plugin install hf-game-studio@hf-studio
```

ローカルマーケットプレイスを使い続けるには、配布フォルダーを残しておきます。更新には各ツールのプラグイン管理機能を使います。

**単独のスキルとしてインストール**

```bash
node portable/hf-game-studio/scripts/install.mjs status codex
node portable/hf-game-studio/scripts/install.mjs install codex
```

最後の引数には `codex`、`claude`、`agy`（Antigravity）、`gemini` のいずれかを指定します。更新するときは、新しい配布フォルダーで二つ目のコマンドの `install` を `update` に置き換えて実行します。インストーラーは更新前の状態をバックアップします。変更済みのファイル、Git のクローン、リンク先のフォルダーは上書きしません。

### 3. ゲームのリポジトリで新しいセッションを開く

Codex では `$hf-game-studio` で呼び出します。Claude Code ではプラグインなら `/hf-game-studio:hf-game-studio`、単独のスキルなら `/hf-game-studio` を使います。ツールやモデルを自動で識別できない場合は、[ホスト設定](docs/lead/hosts.md)を確認してください。

開発中のゲームでは、[リポジトリの準備手順](docs/lead/setup.md)に沿って `design/` と `tools/hfgs/` を確認します。準備で追加したファイルは、最初の作業に入る前に内容を確認し、別にコミットしてください。

## 実装から完了まで

1. **作業を始める** — `task.mjs start` が作業範囲と受け入れ条件を記録し、変更前の状態を検査します。Codex の新規作業で標準の HYBRID モードでは、リードがリスクに応じて自分で実装するか、サブエージェントに任せるかを決めます。
2. **結果を確かめる** — `verify` が変更範囲を確認し、テストを実行します。画面の見え方や操作感などは `evidence` で同じ検証対象に紐づけて記録します。
3. **完了を判定する** — `finish` がその検証対象に必要な検査、レビュー、ユーザー確認がすべて済んでいるかを判定します。実行例は[作業カードとコマンド](docs/lead/task.md)にあります。

**外部レビューの前に止めたい場合**は、Codex で `verify` と `evidence` に `--local-only` を付けます。そのコマンドでの自動レビューだけを省略します。必須のレビューは残り、テストスクリプトの通信も制限されません。`consult.mjs prepare` で送信先のモデルと資料を確認し、承認済みの範囲と予算内で `send` を実行します。外部呼び出しには料金がかかる場合があります。画像や音声の採用と外部への送信は、それぞれ別に承認します。

## 目的別ガイド

| 目的 | ガイド |
| --- | --- |
| 参考作品やプレイテストの結果を企画に生かす | [コンセプトと計画](docs/lead/concept.md) · [実験](docs/lead/experiments.md) · [企画の決定履歴](docs/decisions.md) |
| 作業を分担して進捗を追う | [専門チーム](docs/lead/studio.md) · [Codex の継続実行](docs/lead/persistent.md) · [複数セッション](docs/lead/sessions.md) · [ダッシュボード](docs/dashboard.md) |
| 画像や音声の候補を比較して採用する | [アセットの制作と取り込み](docs/lead/assets.md) |
| ゲームを実行して変更前後を比べる | [Godot](docs/lead/godot.md) · [Web](docs/lead/web.md) · [画面の回帰テスト](docs/visual-regression.md) · [ゲームとボットの照合](docs/runtime-parity.md) |
| セーブデータとプレイ結果を確認する | [セーブとデータの検査](docs/game-audit.md) · [プレイ記録](docs/play-evidence.md) · [マイルストーン](docs/milestones.md) |
| 外部レビューの範囲と権限を決める | [レビュー手順](docs/lead/consult.md) · [権限委譲と送信同意](docs/lead/review-policy.md) |

[コマンド一覧](docs/reference.md) · [MIT ライセンス](LICENSE) · [告知事項](NOTICE.md)
