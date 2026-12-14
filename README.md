# Orbital Elements Visualizer

[アプリを開く](https://fujimotoshota-toruca.github.io/orbital-elements-visualizer/)

人工衛星の軌道6要素を操作し、ECI（地球中心慣性系）、ECEF（地球固定系）、メルカトル地図上の地上軌跡を見比べる教育・講座用Webアプリです。

既存の [python_orbitplot](https://github.com/FujimotoShota-toruca/python_orbitplot) から計算と表示機能を移植しました。HTML / CSS / JavaScript / Plotly.js で構成され、計算はブラウザー内で完結します。Pythonやバックエンドサーバーは不要です。

## 機能

- 軌道長半径 `a`、離心率 `e`、軌道傾斜角 `i`、昇交点赤経 `Ω`、近地点引数 `ω`、初期平均近点離角 `M₀` の設定。
- 0.2〜48時間の描画、5〜600秒の指定時間刻み。
- 陸海・海岸線・国境を重ねた3D地球と、メルカトル地図。3D図の回転・拡大縮小、PNG出力。
- 時刻変更時にECIでは地球が自転し、ECEFでは地球が静止します。カメラ視点は保持します。
- 3DはXYZ同一縮尺です。地球と描画する軌道全体から3軸共通の表示範囲を求め、画面の短辺に合わせた正方形の描画領域で等方的に拡大・縮小します。
- スライダーと数値入力による軌道要素・表示時刻の指定。高度・経過時間・軌道周期の表示。
- 設定パネルと可視化エリアを独立してスクロールできます。
- 各図の表示切替、初期値へのリセット、スマートフォン向けレイアウト。
- Plotly.js と地図データを同梱。描画に外部CDN、APIキー、外部フォントを使いません。

## ローカル実行

Node.js 22以上で、リポジトリのフォルダーから実行します。パッケージのインストールは不要です。

```sh
npm start
```

`http://127.0.0.1:4173/` を開きます。別の静的HTTPサーバーでも動作します。ES modulesと地図データの読み込みのため、`index.html` の直接ダブルクリックではなくHTTP経由で開いてください。

## GitHub Pages

このリポジトリの `Settings > Pages` で、`Deploy from a branch`、`main`、`/ (root)` を指定します。ビルド工程は不要です。`.nojekyll` を配置しています。

JS・CSS・地図データは相対パスで参照するため、`/orbital-elements-visualizer/` のようなプロジェクト配下でも動作します。

## 計算モデルと互換性

- 二体問題の楕円軌道。ケプラー方程式 `M = E - e sin(E)` をニュートン法で解きます。
- 球体地球、一定の自転角速度、ECI→ECEFの初期回転角0。
- 距離はkm、時間は秒、入力角度は度。
- 元の定数・ニュートン法の閾値と反復数・時間配列を維持しています。時間配列は `N = floor(T_end / dt) + 1` 個の点で終端を含む等間隔配列です。描画時間が `dt` で割り切れない場合、実際の点間隔は指定値からわずかに変わります。
- 大気抵抗、J2摂動、TLE / SGP4、実日時刻に基づくGMSTは扱いません。
- 元版と同じく、近地点が地球内部に入る軌道要素の組合せも入力できます。

## 検証

```sh
npm test
```

Node.jsの標準テストを使います。円軌道の解析解、近遠地点、周期、地球回転の符号、最大34,561点の計算と、元Python版の10条件・65時刻の基準値との一致を確認します。Python比較の許容差は位置 `1e-7 km`、角度 `1e-9 deg` です。

3D地球の地理座標・自転方向と、同梱地図の陸海も検証します。地球の地図は既存の `world_110m.json` から生成しており、次のコマンドで再生成できます。

```sh
node scripts/generate-earth-map.js
```

Playwrightを利用できる環境では、開発サーバーの起動後に `node tests/browser-smoke.cjs` で、カメラ視点の維持、数値入力、スクロール、モバイル表示などを確認できます。必要に応じて `PLAYWRIGHT_MODULES`、`CHROME_PATH`、`BASE_URL`、`ARTIFACT_DIR` を指定してください。

`node tests/isotropic-browser.cjs` は、大きな楕円軌道の全点包含と共通縮尺を確認し、横長・縦長の描画画像で地球の縦横比を測定します。画像の測定には `pngjs` を使用します。

基準値の再生成時のみPythonとNumPyが必要です。

```sh
python tests/python-parity.py --source /path/to/python_orbitplot/app.py
```

## 構成

```text
index.html                 画面構成
styles.css                 配色・レスポンシブレイアウト
src/app.js                 操作とPlotly描画
src/orbit.js               依存なしの軌道計算
src/earth.js               地理座標と3D地球の自転
assets/                    同梱ライブラリ・地図・ライセンス
tests/                     軌道計算のテストと基準値生成
fixtures/                  元Python版の基準値
scripts/serve.js           開発用の静的HTTPサーバー
```

## 利用・ライセンス

教育・デモ目的です。設計・運用・航法には利用しないでください。アプリのコードは [MIT License](./LICENSE)、第三者コンテンツは [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) を参照してください。

画面の配色・情報配置は [SatPass Ops Console](https://fujimotoshota-toruca.github.io/satpass-ops-console/) を参考にしています。
