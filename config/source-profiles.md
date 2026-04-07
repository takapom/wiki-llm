# Source Profiles

このファイルは `raw/` に置かれた一次情報の取り込みクラスを定義します。

## direct-readable

- 対象: `md`, `txt`, `csv`, `json`, `yaml`, `yml`
- フロー: raw をそのまま LLM が読む
- `extracted/` の生成: 不要

## direct-review

- 対象: `pdf`
- フロー: 基本は raw を読む
- OCR や再抽出が必要なら個別判断

## extracted-office

- 対象: `pptx`, `docx`, `xlsx`
- フロー: `office-source-normalizer` skill を実行して `extracted/<source_id>/` を生成してから読む
- 標準出力: `manifest.json`, `canonical.md`, `structure.json`

## manual-extraction

- 対象: 画像、音声、動画、複雑HTMLなど
- フロー: 現時点では自動正規化の対象外
