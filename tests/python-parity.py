"""Regenerate reference samples from the original Streamlit app's math functions.

Usage: python tests/python-parity.py --source ../app.py
Requires NumPy. Streamlit and Plotly are neither imported nor executed.
"""

import argparse
import ast
import hashlib
import json
import math
from pathlib import Path
from typing import Tuple

import numpy as np


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument(
        "--output", type=Path,
        default=Path(__file__).parent.parent / "fixtures" / "python-reference.json",
    )
    args = parser.parse_args()
    source_bytes = args.source.read_bytes()
    source_tree = ast.parse(source_bytes.decode("utf-8-sig"))
    constant_names = {"MU_EARTH", "R_EARTH", "OMEGA_EARTH", "DEG2RAD", "RAD2DEG"}
    function_names = {"kepler_E_from_M", "coe_to_r_eci", "eci_to_ecef", "ecef_to_llh_spherical"}
    selected = [
        node for node in source_tree.body
        if (isinstance(node, ast.FunctionDef) and node.name in function_names)
        or (isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id in constant_names for target in node.targets
        ))
    ]
    namespace = {"math": math, "sin": math.sin, "cos": math.cos, "sqrt": math.sqrt,
                 "Tuple": Tuple, "np": np}
    exec(compile(ast.Module(body=selected, type_ignores=[]), str(args.source), "exec"), namespace)

    base = dict(a=6878, e=0.001, i=51.6, raan=0, argp=0, M0=0, hours=6, dt=60)
    definitions = [
        ("default", {}),
        ("circular-equatorial", dict(e=0, i=0, hours=0.2, dt=600)),
        ("polar", dict(e=0, i=90, raan=42, argp=11, M0=35, hours=24, dt=55)),
        ("retrograde", dict(e=0.3, i=180, raan=123.5, argp=231, M0=277, hours=5.4, dt=65)),
        ("newton-low-initial-guess", dict(a=40000, e=0.799, i=65, raan=35, argp=87, M0=359)),
        ("newton-high-initial-guess", dict(a=40000, e=0.8, i=65, raan=35, argp=87, M0=359)),
        ("high-eccentricity", dict(a=50000, e=0.9, i=123.4, raan=319.5, argp=211, M0=0)),
        ("maximum-samples", dict(a=50000, e=0.9, i=89.9, raan=360, argp=359.5,
                                 M0=360, hours=48, dt=5)),
        ("negative-angle-normalization", dict(e=0.5, i=20, raan=-20, argp=-17, M0=-359)),
        ("indivisible-interval", dict(hours=0.2, dt=55)),
    ]
    cases = []
    for name, overrides in definitions:
        elements = base | overrides
        end = int(elements["hours"] * 3600)
        count = max(2, int(end // elements["dt"]) + 1)
        times = np.linspace(0.0, end, count)
        eci = namespace["coe_to_r_eci"](
            elements["a"], elements["e"], elements["i"], elements["raan"],
            elements["argp"], elements["M0"], times,
        )
        ecef = namespace["eci_to_ecef"](eci, times, theta0=0.0)
        lat, lon, alt = namespace["ecef_to_llh_spherical"](ecef)
        indices = sorted({0, min(1, count - 1), min(2, count - 1), count // 4,
                          count // 2, max(0, count - 2), count - 1})
        outputs = dict(times=times, eci=eci, ecef=ecef, lat=lat, lon=lon, alt=alt)
        samples = {key: value[indices].tolist() for key, value in outputs.items()}
        cases.append(dict(name=name, elements=elements, count=count, indices=indices, expected=samples))

    result = dict(
        source="Original python_orbitplot/app.py (math functions extracted with AST)",
        source_sha256=hashlib.sha256(source_bytes).hexdigest(),
        numpy_version=np.__version__,
        cases=cases,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(cases)} reference cases to {args.output}")


if __name__ == "__main__":
    main()
