"""Resample the bundled equirectangular photograph for the 3D geographic mesh.

Usage: python scripts/generate-earth-texture.py [--source assets/earth-day.jpg]
Only this build-time helper requires Pillow; the web application needs no Python.
"""
import argparse
import json
from pathlib import Path

from PIL import Image


def main():
    root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=root / "assets" / "earth-day.jpg")
    parser.add_argument("--output", type=Path, default=root / "assets" / "earth-texture.json")
    # A 1.5-degree grid improves coastal detail over the original two-degree
    # samples while keeping two interactive Plotly globes responsive (29,161 vertices).
    parser.add_argument("--resolution", type=float, default=1.5)
    args = parser.parse_args()
    resolution = args.resolution
    if resolution <= 0 or 180 / resolution != round(180 / resolution):
        parser.error("resolution must be positive and divide 180 degrees")
    width = round(360 / resolution) + 1
    height = round(180 / resolution) + 1
    with Image.open(args.source) as image:
        # File rows run north-to-south; geographic mesh rows run south-to-north.
        sampled = image.convert("RGB").resize((width, height), Image.Resampling.LANCZOS)
        colors = []
        for row in range(height - 1, -1, -1):
            line = [list(sampled.getpixel((column, row))) for column in range(width)]
            line[-1] = line[0].copy()  # The +/-180 degree seam is one meridian.
            colors.extend(line)
    payload = {
        "source": args.source.name,
        "projection": "equirectangular",
        "resolution": resolution,
        "width": width,
        "height": height,
        "rgb": colors,
    }
    args.output.write_text(json.dumps(payload, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {width} x {height} RGB samples to {args.output.name}")


if __name__ == "__main__":
    main()
