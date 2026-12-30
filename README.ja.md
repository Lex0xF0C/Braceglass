# Braceglass

Braceglass は、JSON 文書の構造を解析し可視化する、ブラウザ完結の MIT ライセンスのツールです。処理はすべてブラウザ内で行い、アップロードや利用状況の送信はしません。

[English](./README.md)

<https://lex0xf0c.github.io/Braceglass/> で使えます。一度開いたあとはオフラインでも動きます。

## できること

- **開く:** ファイルを選ぶ、ウィンドウにドロップする、エディタに貼り付ける。JSON、コメント付き JSON(JSONC)、JSON Lines を判別して表示します。
- **読む:** 色分けされたエディタ、キーボードで操作できるツリー、選択中の値の JSON Pointer と JSONPath を示すパンくず(コピー可)。エディタのカーソルとツリーは連動します。
- **検査する:** 構文エラーを行と列つきで示し、相互運用上の問題も警告します。重複キー、2^53 を超える整数、桁あふれや精度落ちする数値、対のないサロゲート、非文字、バイト順マーク、コメント、末尾のカンマです。
- **まとめる:** 型ごとの件数、深さ、よく使われるキー、大きな部分木。
- **構造の要約:** 配列の要素について、各メンバー名の出現数と値の型を、パスのパターン(例: `$['features'][*]`)ごとにまとめます。
- **表にする:** オブジェクトの配列を、要素ごとに1行の表で表示し、CSV として保存できます。
- **ツリーマップ:** 文書のどの部分が大きいかを、ツリーマップまたは表で示します。SVG や PNG として保存できます。
- **検索する:** JSONPath(RFC 9535)のフィルターと標準関数が使えます。結果はエディタで強調し、パスつきで一覧にします。JSONPath Compliance Test Suite の 753 件すべてに合格しています([`docs/conformance.md`](./docs/conformance.md))。
- **検証する:** 読み込んだスキーマファイルで、JSON Schema の 2020-12、2019-09、draft-07、draft-04 による検証ができます。参照はそのファイルの中だけで解決し、何もダウンロードしません。問題をクリックすると該当する値に移動します。公式の JSON-Schema-Test-Suite の結果は [`docs/conformance.md`](./docs/conformance.md) にあります。
- **比較する:** 2つ目の文書を開き、追加・削除・変更・移動された値を JSON Pointer 単位で示します。配列の要素は `id` などのメンバーで対応付けられます。変更は JSON Patch(RFC 6902)として保存できます。
- **スキーマを読む:** 読み込んだスキーマファイルどうしの参照を図と表で示し、定義の一覧と必須プロパティの表を表示します。
- **変換する:** 文書を W3C XPath Functions 3.1 が定める JSON の XML 表現で保存し、その XML を数値の書き方や重複キーを失わずに JSON へ戻せます。それ以外の XML は JsonML で JSON にし、JSON に含められないもの(コメント、処理命令)は件数を示します。アプリで開いた `.xml` ファイルは変換します。
- **整える:** 数値や文字列の書き方を変えずに、整形、圧縮、キーの並べ替えができます。
- **大きなファイル:** 8 MB まではすべて編集でき、48 MB まではエディタが読み取り専用、128 MB まではツリー・問題・統計が使えます。[`docs/performance.md`](./docs/performance.md) を参照してください。

ほかの機能はマイルストーンごとに追加します。[`docs/IMPLEMENTATION_PLAN.md`](./docs/IMPLEMENTATION_PLAN.md) を参照してください。

## 開発

Node.js 22.12 以降が必要です。

```
npm ci
npm run dev      # http://localhost:3000
npm run check    # lint、整形、型、テスト、方針の検査
npm run build    # dist/ に静的サイトを出力
npm run test:e2e # E2E テスト(初回に `npx playwright install chromium firefox webkit` を実行)
```

開発者と AI エージェント向けの規則は [`AGENTS.md`](./AGENTS.md) にあります。

## ライセンス

[MIT](./LICENSE)。サードパーティのライセンス表記は [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) にあります。
