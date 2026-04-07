# LLM Wiki 運用ルール

## SoT

- このリポジトリの実装・運用ルールの SoT は `ll-wiki.md` です。
- 知識内容に関する一次的な SoT は `raw/` 配下の生情報源です。
- `extracted/` は一次情報から再生成される正規化アーティファクト層です。知識の一次 SoT ではありません。
- 他の文書やスクリプトと矛盾する場合は `ll-wiki.md` を優先します。
- 運用フローが変わったら、このファイル、テンプレート、補助スクリプトを
  `ll-wiki.md` に合わせて更新します。
- `wiki/` は一次情報をもとに LLM が維持する派生知識層です。一次情報と同格の SoT として扱いません。

## レイヤ責務

1. `raw/` は不変の一次情報レイヤです。
   - 参照のみ行います。
   - ユーザーの明示指示がない限り、一次情報の書き換えや削除はしません。
    - 新規ソースは取り込み完了まで `raw/inbox/` に置きます。
    - Wiki 反映後に `raw/processed/` へ移動します。
2. `extracted/` は抽出・正規化レイヤです。
   - `pptx/docx/xlsx` など、原本をそのまま LLM の主入力にしづらい形式を変換します。
   - 原本から再生成可能な派生物だけを置きます。
   - `manifest.json`, `canonical.md`, `structure.json` を標準出力とします。
3. `wiki/` は LLM が保守する知識レイヤです。
   - Markdown ページの作成・更新はここで行います。
   - 重複ページを増やすより、既存のエンティティ・概念・分析ページを更新します。
   - ページ間は Markdown link または wiki link で相互参照を維持します。
   - 回答で得た有用な比較・分析・接続発見は Wiki に保存し、知識を蓄積させます。
4. `config/` と `templates/` は運用スキーマです。
   - テンプレートを標準のページ形状として使います。
   - 反復的に使うルールはスキーマへ昇格させます。
5. `skills/` は repo-local skill レイヤです。
   - 取り込み前処理や形式別ワークフローを局所的にカプセル化します。
   - 現在は `office-source-normalizer` を標準 skill とします。

## 基本思想

- このWikiは問い合わせ時に毎回再構築する一時的な生成物ではなく、継続的に育てる永続的成果物です。
- 人間の主な役割は、良いソースを集め、良い質問を投げ、更新結果を評価することです。
- LLM の主な役割は、要約、横断統合、相互参照、差分更新、記録を継続して行うことです。
- 可能な限り「今回だけの回答」で終わらせず、再利用価値のある内容はWikiへ還流させます。

## 必須ワークフロー

### 取り込みフロー

1. `raw/inbox/` の新規ソースを確認します。
2. `node scripts/normalize-source.js --source <path>` で source profile を判定します。
3. profile が `direct-readable` または `direct-review` の場合は、原本をそのまま読みます。
4. profile が `extracted-office` の場合は `skills/office-source-normalizer/SKILL.md` に従い、`node skills/office-source-normalizer/scripts/normalize-office-source.js --source <path>` を実行して `extracted/<source_id>/` を生成します。
5. `wiki/sources/` に情報源要約ページを新規作成または更新します。
6. 必要に応じて `wiki/entities/`、`wiki/concepts/`、`wiki/analyses/` を更新します。
7. 影響を受けるページ間の相互リンクを追加または修正します。
8. `node scripts/build-index.js` で `wiki/index.md` を再生成します。
9. `wiki/log.md` に `ingest` イベントを追記します。
10. Wiki に十分反映できたらソースを `raw/processed/` へ移動します。

通常は単件取り込みを優先します。ユーザーが望む場合のみ、低監視のバッチ取り込みへ拡張します。
原本を直接読むか、抽出物を読むかは `source profile` で決めます。

### クエリ対応フロー

1. 最初に `wiki/index.md` を読みます。
2. カタログから関連ページを特定します。
3. 回答に必要なページだけを読みます。
4. 根拠のある事実と推測を区別し、引用可能な根拠ページまたは情報源を示して回答します。
5. 再利用価値のある回答は `wiki/queries/` に保存します。
6. `wiki/log.md` に `query` イベントを追記します。

回答形式は質問に応じて Markdown ページ、比較表、Marp スライド、図表などを使い分けてよいですが、根拠追跡可能性を失わないことを優先します。

### 健全性チェックフロー

1. `node scripts/health-check.js` を実行します。
2. `wiki/health-checks/` に生成されたレポートを確認します。
3. 孤立ページ、欠落リンク、出典欠落などの構造的問題を解消します。
4. 矛盾や陳腐化した主張などの意味的問題は、関連 Wiki ページと一次情報を確認した上で
   更新または追記します。
5. 重要概念の欠落、追加調査候補、追加情報源候補も記録します。
6. `wiki/log.md` に `lint` イベントを追記します。

## 命名規則

- Raw source: `YYYYMMDD-topic-slug.ext`
- Extracted artifact root: `extracted/YYYYMMDD-topic-slug/`
- 情報源要約ページ: `wiki/sources/YYYYMMDD-topic-slug.md`
- エンティティページ: `wiki/entities/entity-name.md`
- 概念ページ: `wiki/concepts/concept-name.md`
- 分析ページ: `wiki/analyses/YYYYMMDD-topic-slug.md`
- クエリ保存ページ: `wiki/queries/YYYYMMDD-question-slug.md`
- 健全性チェックページ: `wiki/health-checks/YYYY-MM-DDTHH-mm-ss-health-check.md`

ファイル名は小文字の kebab-case を使い、作成後は安定させます。

## 必須 frontmatter

各 Wiki ページは少なくとも次を持ちます。

```yaml
title:
type:
summary:
status:
updated:
source_ids:
```

許可される `type` は次の通りです。

- `source-summary`
- `entity`
- `concept`
- `analysis`
- `query`
- `health-check`

`source_ids` は、そのページがどの情報源要約ページまたは raw source ID に基づくかを
追跡できるようにします。空を許容するのは自動生成された健全性チェックページのみです。

## Source Profile ルール

- `direct-readable`: `md`, `txt`, `csv`, `json`, `yaml`, `yml`
- `direct-review`: `pdf`
- `extracted-office`: `pptx`, `docx`, `xlsx`
- `manual-extraction`: `png`, `jpg`, `jpeg`, `webp`, `mp3`, `wav`, `mp4`, `mov`, `html`, `htm`

`extracted-office` の場合は raw 原本を直接要約せず、必ず `office-source-normalizer` skill を先に実行します。
この skill は `manifest.json`, `canonical.md`, `structure.json` を作り、引用可能な locator を残します。

## index と log のルール

- `wiki/index.md` は主カタログであり、少なくとも取り込みのたびに再生成します。
- `wiki/log.md` は追記専用です。
- 過去のログは削除しません。
- 小〜中規模では `wiki/index.md` を主要な探索起点とし、検索エンジン導入は必須ではありません。
- ログ見出しは次の形式で機械可読性を保ちます。

```text
## [timestamp] kind | title
```

## 更新時の原則

- 一次情報に基づく事実を保持し、不確実な統合結果は推測として明示します。
- 新しい証拠が既存主張と衝突する場合、黙って上書きせず矛盾を明示します。
- 差分は小さくレビューしやすく保ちます。
- クエリで得られた有用な回答は Wiki に保存して知識資産化します。
- Office 系ソースでは `canonical.md` を主入力、`structure.json` と補助CSVを補助入力とします。
