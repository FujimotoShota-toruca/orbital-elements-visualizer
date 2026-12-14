# Orbital Elements Visualizer

[アプリを開く](https://fujimotoshota-toruca.github.io/orbital-elements-visualizer/)

人工衛星の軌道6要素を操作し、ECI（地球中心慣性系）、ECEF（地球固定系）、地球写真の正距円筒図上の地上軌跡を見比べる教育・講座用Webアプリです。

既存の [python_orbitplot](https://github.com/FujimotoShota-toruca/python_orbitplot) から計算と表示機能を移植しました。HTML / CSS / JavaScript / Plotly.js で構成され、計算はブラウザー内で完結します。Pythonやバックエンドサーバーは不要です。

## 機能

- 軌道長半径 `a`、離心率 `e`、軌道傾斜角 `i`、昇交点赤経 `Ω`、近地点引数 `ω`、初期平均近点離角 `M₀` の設定。
- 0.2〜48時間の描画、5〜600秒の指定時間刻み。
- NASAの地球写真を共用する3D地球と正距円筒図。写真／海・陸を分けた簡易表示は、mapと両3D地球で連動して切り替わります。3D図の回転・拡大縮小、PNG出力。
- 写真は4096×2048、3Dの写真格子は1.5°（29,161頂点）。地図の拡大表示と3D地球の海岸線の細部を改善しています。
- 図の背景は海と区別しやすいグレー。簡易表示は明るい青の海とベージュの陸をmap・3Dで共用します。
- 軌道線は3Dで4px、mapで2px。日照は緑、半影は橙の破線、本影は紫の破線で表示します。
- 軌道の日照色分け、地表の夜側・昼夜境界、太陽マーカーを個別にON/OFFできます。色分けOFFでは全期間の軌道を単色で描きます。
- 冬至（初期設定）／春分・秋分／夏至の季節モード。写真に半透明の影を重ねるように地表の夜を表示し、昼夜境界と太陽直下点も示します。
- 衛星ステータスは「日照／日陰」の2種類です。半影・本影はどちらも日陰として表示し、軌道線では区別します。
- 時刻変更時にECIでは地球が自転し、ECEFでは地球が静止します。カメラ視点は保持します。
- 3DはXYZ同一縮尺です。地球と描画する軌道全体から3軸共通の表示範囲を求め、画面の短辺に合わせた正方形の描画領域で等方的に拡大・縮小します。
- スライダーと数値入力による軌道要素・表示時刻の指定。高度・経過時間・軌道周期の表示。
- 設定パネルと可視化エリアを独立してスクロールできます。
- 各図の表示切替、スマートフォン向けレイアウト。「軌道要素を戻す」は6要素だけを初期値に戻し、描画時間・時間刻み・表示時刻・季節・表示設定・視点は保持します。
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
- 元の定数・ニュートン法の閾値と反復数・時間配列を維持しています。時間配列は `N = max(2, floor(T_end / dt) + 1)` 個の点で終端を含む等間隔配列です。描画時間が `dt` で割り切れない場合、実際の点間隔は指定値と異なります。
- 大気抵抗、J2摂動、TLE / SGP4、実日時刻に基づくGMSTは扱いません。
- 元版と同じく、近地点が地球内部に入る軌道要素の組合せも入力できます。

季節表示は暦日と結び付けない模式モデルです。太陽赤緯を冬至−23.44°、春分・秋分0°、夏至＋23.44°に固定し、開始時刻は経度0°が正午と定義します。ECIの太陽方向を固定し、地球自転に合わせてECEFの太陽方向を回します。地表の昼夜は面法線と太陽方向の内積で決め、衛星の日照・半影・本影は地球と有限太陽円盤の視半径・離角で判定します。地表の夜と衛星の蝕は異なるため、夜側上空でも高い衛星が日照になる場合があります。軌道線の照明状態の境界は指定した伝搬時間刻みの精度です。

## 検証

```sh
npm test
```

Node.jsの標準テストを使います。円軌道の解析解、近遠地点、周期、地球回転の符号、最大34,561点の計算と、元Python版の10条件・65時刻の基準値との一致を確認します。Python比較の許容差は位置 `1e-7 km`、角度 `1e-9 deg` です。

軌道6要素は、独立した二分法・幾何学的軌道基底でも検証しています。M₀の意味、各要素の作用、実行方法は [軌道要素の検証結果](docs/orbital-elements-verification.md) を参照してください。

3D地球の写真座標・自転方向・日照、季節ごとの極域の昼夜、太陽円盤による半影・本影も検証します。地球写真の3D用RGBデータは次のコマンドで再生成できます（PythonとPillowが必要です）。

```sh
python scripts/generate-earth-texture.py
```

Playwrightを利用できる環境では、開発サーバーの起動後に `node tests/browser-smoke.cjs` で、カメラ視点の維持、数値入力、スクロール、モバイル表示などを確認できます。必要に応じて `PLAYWRIGHT_MODULES`、`CHROME_PATH`、`BASE_URL`、`ARTIFACT_DIR` を指定してください。

`node tests/orbital-controls-browser.cjs` は、全要素のスライダー・数値入力と計算の連動、M₀の初期位相と表示時刻を、独立した参照解と比較します。

`node tests/isotropic-browser.cjs` は、大きな楕円軌道の全点包含と共通縮尺を確認し、横長・縦長の描画画像で地球の縦横比を測定します。画像の測定には `pngjs` を使用します。

`node tests/lighting-browser.cjs` は、写真背景・季節切替・日照表示・衛星の蝕状態と、時刻変更時の視点保持を確認します。

`node tests/display-controls-browser.cjs` は、表示切替の独立性、単色軌道、写真／簡易地図の実画像、時刻変更後の設定・視点保持を確認します。簡易地図は `node scripts/generate-simple-map.js` で同梱のNatural Earthデータから再生成できます。

`node tests/earth-style-reset-browser.cjs` は、初期の冬至・日照／日陰ステータス・明るい配色・写真／簡易の3D連動・高精細写真・軌道6要素だけのリセットと表示設定の保持を確認します。

公開更新時は `index.html` のCSS・app・importmapにある `v=` を同じ新しい版へ更新してください。画像・地形JSONにも同じ版が引き継がれ、更新前のキャッシュとの混在を防ぎます。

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
src/solar.js               季節別太陽方向・昼夜境界・衛星の蝕判定
src/scene-content.js       照明状態別の軌道と地表夜領域
src/chart-content.js       写真地図・3D地球・軌道線の描画設定
assets/                    同梱ライブラリ・地図・ライセンス
tests/                     軌道計算のテストと基準値生成
fixtures/                  元Python版の基準値
scripts/serve.js           開発用の静的HTTPサーバー
```

## 利用・ライセンス

教育・デモ目的です。設計・運用・航法には利用しないでください。アプリのコードは [MIT License](./LICENSE)、第三者コンテンツは [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) を参照してください。

画面の配色・情報配置は [SatPass Ops Console](https://fujimotoshota-toruca.github.io/satpass-ops-console/) を参考にしています。
