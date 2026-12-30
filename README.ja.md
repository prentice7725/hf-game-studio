# hf-game-studio

[プラグインと単体スキルの導入](README.md#배포본으로-설치하거나-업데이트하기) · `npm run distribute -- ../hf-studio-0.8.0` でビルドできます。

[한국어](README.md) · [English](README.en.md)

**AI コーディングツールでゲームを作るためのスキルです。** 資格を満たすホストモデルが実装と検証を担当します。HYBRID では必要に応じてサブエージェントに委任し、STUDIO では承認済みの予算で専門家チームを起動します。

| 仕事 | 担当 |
|---|---|
| 企画、コード、数値、検収 | リード(使っているツールのモデル) |
| シナリオ、セリフ | Gemini (Argon。Google 系リードなら自分で執筆) |
| 画像、効果音 | [asset-pipeline](https://github.com/prentice7725/asset-pipeline)(ComfyUI など) |
| コードレビュー | 別の会社のモデル(既定は Codex。Codex リードなら Claude) |

ほかの AI はファイルを書き換えられず、結果を返すだけです。画像と音は、人が見て聞いてから採用します。

## 単一モデル実行契約 v1（選択適用）

作業ファイルに `"execution": {"version":1,"mode":"STANDARD","review":"self"}` を追加すると、現在のセッションが実装・検査・自己レビューを直接担当します。DIRECT と STANDARD の既定の追加モデル呼び出しは0回です。実行契約で独立レビューも要求できます。`task.mjs finish` は検証済みの内容に結び付いた自動検査・観察・ユーザー確認・レビューの証拠から完了を判定します。

EXPERIMENT は実験カードを保護し、仮説の判定を別に記録します。STUDIO は明示的な役割と追加呼び出し回数の上限を要求します。試験的な並列編集は独立した Git ワークツリーでインターフェースを保護し、統合検査を実行します。

[実行契約](docs/lead/task.md#실행-계약-v1) · [インベントリの実例](examples/vnext-inventory/README.md)

## 企画と共同作業

[コンセプト](docs/lead/concept.md)または[ジャンル別テンプレート](docs/lead/genres.md)から始め、実行前に GDD と作業計画を確認します。[共有ボード](docs/lead/sessions.md)は Claude Code と Codex に対応し、[連続実行](docs/lead/persistent.md)には Codex Persistent モードが必要です。資料を送る前に[レビュー範囲](docs/lead/consult.md)と[送信同意](docs/lead/review-policy.md)を確認してください。

## Dream Loop

`$gs-dream-loop この目標画像とゲーム画面を同じカメラ位置で比較して` のように依頼できます。目標画像、視点、反復回数の上限を先に承認します。独立した Codex セッションで実機のキャプチャを比較し、画面ごとの評価と記録した FPS を確認してから次の反復に進みます。 [手順と Blender → Godot の実例](docs/dream-loop.md)

## なぜ使うのか

AI にゲームを任せると、よく二つのことが崩れます。

1. **「できました」が信用できません。** そこで作業ごとに**機械が実行するチェック**を先に決め、それが通って初めて完了とみなします。
2. **作ってから面白くないと気づきます。** そこで大きなものを作る前に、**小さな実験**で「この選択は本当に結果を変えるのか」を確かめます(v3、試行中)。

## インストール

必要なもの: Node.js 24 以上、Git、リードにするツール 1 つ(Claude Code、Codex、Antigravity、Gemini CLI)。ほかの AI は使うものだけ入れれば十分です(`codex`、`claude`、`agy`、asset-pipeline)。

Gemini の呼び出し方法は `HFGS_GEMINI_BACKEND=agy`（既定）または `api` で選べます。API には `GEMINI_API_KEY` と `HFGS_GEMINI_MODEL` を指定します。

```bash
git clone https://github.com/prentice7725/hf-game-studio.git ~/.claude/skills/hf-game-studio
```

ゲームのリポジトリに入れる:

```bash
node ~/.claude/skills/hf-game-studio/scripts/setup.mjs <ゲームのリポジトリ>
```

設計ドキュメントのひな形(`design/`)、チェックツール(`tools/hfgs/`)、補助スキル(既定は `.claude/skills/gs-*`、`--host` により変化)が入ります。既存のファイルは上書きしません。

- Web プロトタイプ(Phaser 4)も入れるなら `--phaser`
- Web 本編は `--game=phaser` または `--game=babylon` で `game/` に導入します。
- Godot 4.7 の本編も入れるなら `--godot`

### Claude Code 以外のツールで使う

スキルをそのツールのスキルフォルダに置き、`HFGS_HOST` でリードが誰かを伝えます(Claude Code は自動で判別します)。

| リード | スキルの置き場所 | 環境変数 | セットアップ |
|---|---|---|---|
| Codex | `~/.codex/skills/hf-game-studio` | `HFGS_HOST=codex` | `setup.mjs <ゲームのリポジトリ> --host=codex` |
| Antigravity | `~/.gemini/config/skills/hf-game-studio` | `HFGS_HOST=agy`、`HFGS_HOST_MODEL=<モデル ID>` | `setup.mjs <ゲームのリポジトリ> --host=agy` |
| Gemini CLI | `~/.gemini/skills/hf-game-studio` | `HFGS_HOST=gemini` | `setup.mjs <ゲームのリポジトリ> --host=gemini` |

リードによってレビュアーと文章の担当が変わります。Codex がリードなら Claude がレビューし、Antigravity や Gemini CLI がリードなら文章はリードが自分で書きます。総責任者は実際の `HFGS_HOST_MODEL` (Claude Opus・Fable、GPT Sol・Astra、Gemini Neon・Carbon) を指定する必要があります。詳しくは [SKILL.md](SKILL.md) の「호스트」(韓国語)にあります。Codex は現在のセッションから総責任者のモデルを確認します。自動で確認できない場合は、実際のモデルを `HFGS_HOST_MODEL` に指定します。

## 使い方

ゲームのリポジトリでリードのツール(Claude Code など)を開き、言葉で頼むだけです。例:

- 「傭兵データの最初の項目を作って」
- 「依頼掲示板の画面をプロトタイプで作って」
- 「主人公の肖像画の候補を3枚出して」

リードは次の順序を自分で踏みます。

```text
作業の定義 → チェックがまず失敗することを確認 → 実装 → チェックが通ることを確認 → 別の AI がレビュー →(画像・音は)人が承認
```

### 複数のタスクを同時に(v4 草案、試行中)

互いに待つ必要のないタスクが複数あるときは、「ウェーブで回して」と頼みます。リードがタスクをウェーブに分け、リードと同じモデルのワーカーがタスクごとの作業フォルダ(git ワークツリー)で同時に作り、検査とレビューが終わったものだけを元のリポジトリに取り込みます。画像や音のように人が選ぶ作業は順番に行います。ワーカーが増えるほどトークンの使用量も増えます。詳しくは [docs/lead/waves.md](docs/lead/waves.md)(韓国語)にあります。

### Codex Persistent モードでの Parallel Studio

[Parallel Studio](docs/lead/persistent.md)（韓国語）では、作業範囲、予算、並列ワーカー、ローカルでの統合コミットを最初にまとめて承認します。独立したタスクは別々のワークツリーで開始時の検査と実装を並行して進めます。アートの承認を待つ間も、ルールや UI の作業を続けられます。承認されたアートの統合後、ギャラリーの作業が自動で割り当てられます。検査に合格した成果は順番に統合します。実際の Codex セッションでテキストファイルを使ってこの流れを確認しました。

### アセットと画面のチェック

- `node scripts/assets.mjs generate A.json B.json --repo GAME` で複数の作業を一つの MCP セッションで処理できます。`reference_images` には編集元を先頭に、参考画像を後ろに指定します。上限は選択したワークフローが決めます。実験的なワークフローには `workflow_id` を指定し、利用者の明示的な承認を得てから `--allow-experimental` を使います。
- 画像候補の比較用に、暗い市松模様の PNG と Markdown を生成します。HTML は `--format html` で選べます。`assets.mjs batch BATCH.json` で開始し、`progress ID` で確認、`resume ID` で未送信の作業を再開できます。`assets.mjs sheet` で再生成でき、取り込み前に候補の SHA-256 を確認して承認します。PNG のマニフェストに `"min_alpha_ratio": 0.15` を指定すると、完全に透明な画素が 15% 以上あることを確認します。 [アセットの手順](docs/lead/assets.md)
- `--ready-selector` で Phaser のシーンの準備を待ち、`--steps steps.json` で同じページ上のクリック、状態待ち、中間スクリーンショットを順に実行します。 [シナリオの例](docs/lead/prototype.md)

### 実験(v3、試行中)

| スキル | すること |
|---|---|
| `/gs-inspect` | 設計ドキュメントとコードを突き合わせ、食い違いと次に確かめる問いを出す |
| `/gs-visual-review` | 画面の視線誘導と視認性 |
| `/gs-ui-review` | 操作導線とエラー復帰 |
| `/gs-playtest` | 選択と再挑戦の再現 |
| `/gs-consistency` | 仕様・データ・実装・実行結果の照合 |
| `/gs-save-audit` | セーブ移行・復元・報酬の重複確認 |
| `/gs-data-audit` | スキーマ・参照・固定値の確認 |
| `/gs-asset-audit` | 素材の規格・参照先・出所の監査 |
| `/gs-research` | 似たゲームがその問題をどう解いたかを出典付きで調べる |
| `/gs-experiment` | 一つの問いを実験カードにする: 仮説、間違いとみなす条件、測定を作る前に書く |

実験は安いものから行います。シミュレーションで答えが出れば画面は作りません。

```text
シミュレーション → 必要に応じて試作 → Phaser / Babylon.js / Godot 本編
```

## 強制されるルール

- **チェックはまず失敗しなければなりません。** 手を入れる前から通るチェックは何も確かめないため、`task.mjs start` が受け付けません。
- **チェックの基準は変えられません。** 作業中にスキーマ、アセット規格、用語集を変えると `task.mjs verify` が失敗します。
- **決めた範囲の外のファイルを変えると `task.mjs verify` が失敗します。**
- **レビュアーは作者の説明を受け取りません。** 変わったコードとチェック結果だけで判定します。
- **実験のしきい値は作る前に書き、結果を見てから変えません。**

## さらに読む

詳しいドキュメントは韓国語です。

- [docs/reference.md](docs/reference.md): ファイル構成、作業ファイルの項目、作業の種類、アセット・Godot の手順、注意点
- [SKILL.md](SKILL.md): リードが常に従う境界と手順。状況別の詳細は [docs/lead/](docs/lead/) にあり、必要なときに読みます
- [docs/design/game-studio-v2.md](docs/design/game-studio-v2.md)、[game-studio-v3.md](docs/design/game-studio-v3.md): 設計の背景と実測の記録

## テスト

```bash
npm test
```

## ライセンス

MIT。取り込んだ部分の出典は [NOTICE.md](NOTICE.md) にあります。
