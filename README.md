# LLM Wiki

このリポジトリは [ll-wiki.md](ll-wiki.md) に定義された運用モデルを実装するための土台です。  
実装と運用ルールの SoT は `ll-wiki.md` です。知識内容の一次的な SoT は `raw/` 配下の生情報源です。  
他の文書やスクリプトと矛盾した場合は `ll-wiki.md` を優先し、関連ファイルを追随修正します。

このWikiは、問い合わせのたびに知識を再構築する一時的なRAG層ではなく、LLMが継続的に編集・保守する永続的な知識成果物として扱います。  
人間はソース収集、探索、問いの設定を担い、LLMは要約、相互参照、統合、更新の保守作業を担います。

## リポジトリ構成

```text
.
├─ raw/              # 不変の一次情報
│  ├─ inbox/         # これから取り込むソース
│  ├─ processed/     # 取り込み済みソース
│  └─ assets/        # 画像や添付ファイル
├─ extracted/        # 抽出・正規化アーティファクト
├─ wiki/             # LLM が保守する Markdown Wiki
│  ├─ index.md       # クエリ時の最初の参照先
│  ├─ log.md         # 追記専用の運用ログ
│  ├─ sources/       # 情報源要約ページ
│  ├─ entities/      # エンティティページ
│  ├─ concepts/      # 概念ページ
│  ├─ analyses/      # 比較・分析ページ
│  ├─ queries/       # 保存された回答ページ
│  └─ health-checks/ # 健全性チェック結果
├─ templates/        # ページテンプレート
├─ config/           # 機械可読な設定
├─ scripts/          # 補助 CLI
├─ skills/           # repo-local agent skills
├─ AGENTS.md         # LLM 向け運用ルール
└─ ll-wiki.md        # SoT の要件定義
```

## 基本運用フロー

1. 新しい一次情報を `raw/inbox/` に追加します。
2. `node scripts/normalize-source.js --source <path>` で source profile を判定します。
3. `direct-readable` なら raw をそのまま読み、`extracted-office` なら `office-source-normalizer` で `extracted/` を生成します。
4. `AGENTS.md` のルールに従って、LLM agent に取り込みを指示します。
5. agent は `wiki/` 配下のページを作成・更新し、`wiki/index.md` を再生成し、
   `wiki/log.md` にイベントを追記します。
6. レビュー後、取り込み済みソースを `raw/processed/` へ移動します。
7. 定期的に健全性チェックを実行し、生成されたレポートを確認します。

通常は単件取り込みで内容を確認しながら進めますが、必要ならバッチ取り込みにも拡張できます。

Obsidian 等で `wiki/` を開いておくと、LLM が更新した結果をそのまま閲覧できます。

## 主要コマンド

```bash
npm run build:index
npm run health:check
npm run normalize:source -- --source raw/inbox/20260407-quarterly-review.pptx
node skills/office-source-normalizer/scripts/normalize-office-source.js --source raw/inbox/20260407-quarterly-review.pptx
node scripts/log-event.js --kind ingest --title "Example source" --summary "Initial ingest"
```

## ページ運用ルール

- 各 Wiki ページは少なくとも `title`、`type`、`summary`、`status`、`updated`、
  `source_ids` を含む YAML frontmatter を持ちます。
- `wiki/index.md` は各ページの frontmatter から生成されるため、手で目次を編集せず、
  個別ページを更新してください。
- `wiki/log.md` は追記専用です。
- `raw/` に置いた一次情報は不変として扱います。
- `extracted/` は原本から再生成可能な派生物です。知識の一次 SoT としては扱いません。
- 回答時はまず `wiki/index.md` を読み、関連ページを特定してから詳細を掘ります。
- 有用な回答や分析は `wiki/queries/` や `wiki/analyses/` に保存し、会話で終わらせません。

## 取り込みクラス

- `direct-readable`: `md`, `txt`, `csv`, `json`, `yaml`, `yml`
- `direct-review`: `pdf`
- `extracted-office`: `pptx`, `docx`, `xlsx`
- `manual-extraction`: 画像、音声、動画、複雑HTMLなど

`pptx/docx/xlsx` は原本を不変保持したまま、`office-source-normalizer` で `extracted/<source_id>/manifest.json`, `canonical.md`, `structure.json` を生成してから読ませます。
LLM の主入力は原則 `canonical.md` です。

## アーキテクチャ図

```text
[User]
  |
  | 1. 一次情報を追加
  v
raw/inbox/<source>
  |
  | 2. source profile を判定
  v
scripts/normalize-source.js
  |
  +--> direct-readable / direct-review
  |      対象: md / txt / csv / json / yaml / yml / pdf
  |      処理: raw をそのまま読む
  |      v
  |   [LLM reads raw source]
  |
  +--> extracted-office
  |      対象: pptx / docx / xlsx
  |      処理: office-source-normalizer skill を実行
  |      v
  |   skills/office-source-normalizer/
  |      |
  |      | 3. bundled script が抽出・正規化
  |      v
  |   extracted/<source_id>/
  |      ├─ manifest.json
  |      ├─ canonical.md
  |      ├─ structure.json
  |      ├─ tables/
  |      ├─ sheets/
  |      └─ images/
  |      |
  |      | 4. LLM は canonical.md を主入力として読む
  |      v
  |   [LLM reads extracted artifact]
  |
  +--> manual-extraction
         対象: 画像 / 音声 / 動画 / 複雑HTML
         処理: 現時点では手動判断

上記のどちらの経路も最終的に合流
  |
  v
[LLM Wiki Maintainer]
  |
  | 5. source summary を作成・更新
  | 6. entity / concept / analysis / query を更新
  | 7. cross-reference を更新
  | 8. index / log / health check を更新
  v
wiki/
  ├─ sources/
  ├─ entities/
  ├─ concepts/
  ├─ analyses/
  ├─ queries/
  ├─ health-checks/
  ├─ index.md
  └─ log.md
  |
  v
[Human Review / Obsidian / Git]
```

## 拡張方針

- 小規模では `wiki/index.md` を主要ナビゲーションとして使い、検索エンジン導入を前提にしません。
- Wiki が大きくなったら、CLI 検索、BM25、ベクター検索、再ランキングなどを後付けできます。
- Obsidian Web Clipper、Graph View、Marp、Dataview などのツール連携は任意です。
- このリポジトリは特定ベンダー依存の完成品ではなく、運用パターンを具体化した土台です。
