"""Step 3 - copy the results the web app shows into public/data/.

Run after steps 1 and 2:
    analysis/.venv/bin/python analysis/03_publish.py
"""

import json
import shutil
from pathlib import Path

HERE = Path(__file__).parent
OUT = HERE / "output"
PUBLIC = HERE.parent / "public" / "data"

FILES = {
    "flood_extent.geojson": "flood_extent.json",
    "inundation_zone.geojson": "inundation_zone.json",
    "buildings_affected.geojson": "buildings_affected.json",
    "roads_affected.geojson": "roads_affected.json",
    "flood_stats.json": "flood_stats.json",
    "impact.json": "impact.json",
    "validation.json": "validation.json",
}

PUBLIC.mkdir(parents=True, exist_ok=True)
for src, dst in FILES.items():
    if not (OUT / src).exists():
        print(f"skip {src} (not produced yet)")
        continue
    if src.endswith("json"):
        # Re-write without whitespace: smaller download for the browser.
        (PUBLIC / dst).write_text(json.dumps(json.loads((OUT / src).read_text()), separators=(",", ":")))
    else:
        shutil.copy(OUT / src, PUBLIC / dst)
    print(f"{dst}: {(PUBLIC / dst).stat().st_size / 1024:.0f} KB")
