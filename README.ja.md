# Braceglass

Braceglass は、JSON 文書の構造を解析し可視化する、ブラウザ完結の MIT ライセンスのツールです。処理はすべてブラウザ内で行い、アップロードや利用状況の送信はしません。

[English](./README.md)

## 現状

土台(ビルド、厳格な Content Security Policy、各種の検査、GitHub Pages への配備)ができた段階です。機能はマイルストーンごとに追加します。[`docs/IMPLEMENTATION_PLAN.md`](./docs/IMPLEMENTATION_PLAN.md) を参照してください。

## 開発

Node.js 22.12 以降が必要です。

```
npm ci
npm run dev      # http://localhost:3000
npm run check    # lint、整形、型、テスト、方針の検査
npm run build    # dist/ に静的サイトを出力
```

開発者と AI エージェント向けの規則は [`AGENTS.md`](./AGENTS.md) にあります。

## ライセンス

[MIT](./LICENSE)。サードパーティのライセンス表記は [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) にあります。
