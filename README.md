# 土地と建物の確認帖

登記簿（登記事項証明書）を手元に、質問に1つずつ答えると、**次に見る資料**と**どの課に何を聞くか**を1枚にまとめるサイトです（礼拝施設・集会所などの土地と建物／民泊・旅館業として使われている建物）。はじめの画面でどちらかを選びます。
公開先（予定）：https://yumaki5555.github.io/tochi-tatemono/

- 1本道の質問（礼拝施設は約25問、民泊・旅館業は最大14問。答えによって増えたり減ったりする）→ 結果1画面
- 入力した内容はブラウザの中（localStorage）だけに保存し、外へは送らない
- 物件は名前をつけて複数登録できる（はじめの画面が物件の一覧）
- 「違法」「危険度」などの判断はしない。根拠は e-Gov で照らし合わせたものだけ出す（`LEGAL_REVIEW.md`）
- 設計は `設計メモ.md`

## ファイル

| ファイル | 中身 |
|---|---|
| `index.html`・`css/style.css` | 画面のもと。架空の登記簿の見本もここ（`<template>`） |
| `js/app.js` | 画面の動き |
| `js/rules.js` | 判定（画面に触らない。テストからも使う） |
| `js/storage.js` | 保存・読み込み |
| `data/questions.json` | 質問（礼拝施設・集会所など） |
| `data/rules.json` | 判定の決まり（どの答えで、どの課に何を聞くか。礼拝施設・集会所など） |
| `data/minpaku/questions.json`・`data/minpaku/rules.json` | 民泊・旅館業の質問と判定の決まり（決まりごとの確かめ状況の表 `status` もここ） |
| `data/laws.json` | 条文と国の案内（照合した日つき。2つで共通） |
| `data/departments.json`・`data/documents.json` | 担当課と資料 |
| `tests/run-tests.mjs` | テスト（設計メモ第11節） |
| `tools/check-links.mjs` | 条文の照合とリンクの確認 |
| `tests/private/` | 本物の登記簿を使う手元だけのテスト（公開しない。`.gitignore` で除外） |

## 手元で見る

```powershell
python -m http.server 8765 --bind 127.0.0.1
```

ブラウザで http://127.0.0.1:8765/ を開く（ファイルを直接開くと、データを読み込めません）。

## 直したあとに必ずすること

```powershell
node tests/run-tests.mjs
```

```powershell
node tools/check-links.mjs --write
```

1つ目はテスト（全部「通ったもの」になればよい）。2つ目は条文と国の案内の照合とリンクの確認で、結果を `data/laws.json` の `verified` と `tools/check-report.txt` に書く。照合できなかった条文は結果の画面に出なくなり、テストも止まる。

### よくある直し方

- 質問の文を直す：`data/questions.json`（民泊・旅館業は `data/minpaku/questions.json`）
- 聞くことを足す・直す：`data/rules.json`（`points` の `topic` は `topics` にあるもの）
- 条文を足す：`data/laws.json` の `articles` に足し、`check` に条文の中の語句を書いてから `check-links.mjs --write`。照合が取れたら `LEGAL_REVIEW.md` の表も直す

## 公開の手順（GitHub Pages）

公開する前に、テストとリンクの確認が両方通っていることを確かめる。

1. GitHub に `tochi-tatemono` という公開リポジトリを作る
2. このフォルダで次を実行する（`設計メモ.md` と Excel は公開しないので入れない）

```powershell
git init
```

```powershell
git add index.html css js data tests/run-tests.mjs tools README.md LEGAL_REVIEW.md .gitignore
```

```powershell
git commit -m "土地と建物の確認帖 第1版"
```

```powershell
git branch -M main
```

```powershell
git remote add origin https://github.com/yumaki5555/tochi-tatemono.git
```

```powershell
git push -u origin main
```

3. GitHub のリポジトリの Settings → Pages で、Branch を `main`・フォルダを `/ (root)` にして保存する
4. 数分後に https://yumaki5555.github.io/tochi-tatemono/ を開いて確かめる
