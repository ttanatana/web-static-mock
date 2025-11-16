# web-static-mock

`web-static-mock` は、任意の Web サイトを **ブラウザ描画後の状態** で静的 HTML 化し、URL 構造を保ったまま `mock/` 以下に保存する CLI です。SPA や JS 依存の画面でも、Puppeteer によってレンダリング後の DOM をそのままモックとして取得できます。

## 必要環境

- Node.js 22 以上
- Google Chrome / Chromium（Puppeteer が自動取得するバンドルでも可）

## Puppeteer のセットアップ手順

1. （Debian/Ubuntu 系サーバーなど）ヘッドレス環境で Chromium を動かす際は、必要な共有ライブラリを先に導入してください。
   ```bash
   sudo apt-get update
   sudo apt-get install -y libasound2 libnss3 libnspr4 libatk-bridge2.0-0 libatk1.0-0 libx11-xcb1 \
     libxcomposite1 libxcursor1 libxi6 libxdamage1 libxfixes3 libxrandr2 libgbm1 libpango-1.0-0 \
     libcups2 libdrm2
   ```
   - `libasound.so.2` などが見つからないエラーが出る場合は上記不足パッケージを追加してください。
   - Ubuntu 24.04 以降など t64 向けライブラリに置き換わった環境では、以下のように末尾が `t64` のパッケージを指定してください。
     ```bash
     sudo apt-get install -y \
       libasound2t64 libnss3 libnspr4 libatk-bridge2.0-0t64 libatk1.0-0t64 \
       libx11-xcb1 libxcomposite1 libxcursor1 libxi6 libxdamage1 libxfixes3 \
       libxrandr2 libgbm1 libpango-1.0-0 libcups2t64 libdrm2
     ```
2. 依存関係をインストールすると Puppeteer が対応ブラウザ（Chromium）を自動取得します。
   ```bash
   npm install
   ```
3. 社内プロキシやオフライン環境で自動ダウンロードできない場合は、既存の Chrome を利用する設定に切り替えます。
   ```bash
   export PUPPETEER_SKIP_DOWNLOAD=1
   export PUPPETEER_EXECUTABLE_PATH=/usr/bin/google-chrome-stable
   npm install
   ```
   - 既に npm install 済みの場合でも、`npx puppeteer browsers install chrome` を実行すれば手動取得できます。
4. 実行時に使用するブラウザパスや起動フラグは `pages.json` の `launchOptions` に記述します。
   ```json
   {
     "launchOptions": {
       "headless": true,
       "executablePath": "/usr/bin/google-chrome-stable",
       "args": ["--no-sandbox", "--disable-dev-shm-usage"]
     }
   }
   ```
5. 特定バージョンの Chromium を事前に配布したい場合は、環境変数 `PUPPETEER_CACHE_DIR` でキャッシュ先を共有ストレージに指定し、`npx puppeteer browsers install chrome` 後にキャッシュを展開してください。
6. 企業内ネットワークで独自のダウンロードミラーを利用する場合は `PUPPETEER_DOWNLOAD_BASE_URL` を設定することで、Puppeteer がブラウザを取得する URL を切り替えられます。

## セットアップ手順 & 使い方

1. 依存関係を導入
   ```bash
   npm ci
   ```
2. テンプレートを複製して `pages.json` を作成
   ```bash
   cp pages.sample.json pages.json
   ```
   取得したいページや待機条件を `pages.json` に追記
3. ビルドして実行
   ```bash
   npm run mock
   ```
   実行後、`mock/` 以下に各ページの HTML が生成されます。

## pages.json の書式

リポジトリには最小構成の `pages.sample.json` が含まれているので、必要に応じてコピーして編集してください。

```json
{
  "baseUrl": "https://example.com",
  "outputDir": "mock",
  "waitUntil": "networkidle0",
  "viewport": { "width": 1280, "height": 720 },
  "extraHttpHeaders": { "x-mock": "true" },
  "launchOptions": { "headless": "new" },
  "pages": [
    {
      "path": "/",
      "waitForSelector": "#app",
      "waitForTimeoutMs": 500
    },
    {
      "url": "https://example.com/search?q=foo",
      "output": "search/foo.html"
    }
  ]
}
```

- `baseUrl`: `path` 指定時の基準 URL。`url` が指定されたページはそのまま利用されます。
- `outputDir`: HTML を出力するルート。既定は `mock`。
- `waitUntil`: `page.goto` の待機条件。`networkidle0` など Puppeteer のライフサイクルイベントを指定。
- `viewport`: 個別ページで上書き可能。
- `extraHttpHeaders`: すべてのページに付与する共通ヘッダ。ページ個別の `extraHttpHeaders` で上書き可。
- `launchOptions`: Puppeteer の `launch` オプション（プロキシやユーザーデータディレクトリ等）。
- `pages[].path`: `baseUrl` からの相対パス。末尾が `/` または拡張子無しの場合は `index.html` が補完されます。
- `pages[].url`: 絶対 URL を直接指定したい場合に使用。
- `pages[].output`: `outputDir` からの相対保存パス。未指定なら URL から自動算出。
- `pages[].waitForSelector`: レンダリング完了待ちに利用する CSS セレクタ。
- `pages[].waitForTimeoutMs`: 追加で待ちたい時間 (ms)。

## コマンド

| コマンド | 役割 |
| --- | --- |
| `npm run build` | TypeScript を `dist/` へコンパイル |
| `npm run mock` | `pages.json` を読み込み、複数ページを一括取得 |
| `npm run capture -- <url> [outputDir] [waitForTimeoutMs] [navigationTimeoutMs]` | 単一 URL を即時保存（追加待機とナビゲーションタイムアウトを任意指定可） |
| `npm test` | Vitest による単体テスト実行 |

## 開発メモ
- 追加の前処理やクッキー投入などが必要な場合は `pages.json` の `launchOptions` や Puppeteer API へ拡張してください。
- `npm run mock` は `pages.json` のページ配列を順番に処理しつつ最大5並列でナビゲーションするため、大量ページでも待ち時間を抑えられます。
- `npm run capture` はページ本体と同一オリジンの静的リソースのみをフックして `mock/` 配下へ書き出すため、余計なクロスドメインファイルを保存しません。
