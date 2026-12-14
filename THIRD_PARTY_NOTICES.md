# Third-party notices

## Plotly.js 4.1.1

- File: `assets/plotly.min.js`
- Source: https://cdn.plot.ly/plotly-4.1.1.min.js
- Project: https://github.com/plotly/plotly.js
- License: MIT. See `assets/PLOTLY-LICENSE`; additional bundled component notices are retained in the unmodified JavaScript bundle.

## World map topology

- File: `assets/world_110m.json`
- Source: https://cdn.plot.ly/world_110m.json
- Plotly's default 110 m world topology for its geographic traces. Geographic source data is derived from Natural Earth (public domain).
- Natural Earth: https://www.naturalearthdata.com/about/terms-of-use/

`assets/earth-map.json` is a derived land/ocean mask generated from the same bundled topology using `scripts/generate-earth-map.js`. The 3D globe reuses its geographic boundaries and this mask; no external imagery service is used.

The map depicts geographic boundaries for educational visualization and does not express a position on their status.

## Original orbital model

The orbital calculations are a JavaScript port of Shota Fujimoto's `python_orbitplot` (`app.py`, commit `9e5b0883d46edc0725323cf134beee46b0916e39`). The original repository identifies its code as MIT licensed.

Source: https://github.com/FujimotoShota-toruca/python_orbitplot
