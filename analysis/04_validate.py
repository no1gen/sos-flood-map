"""Step 4 - validation: compare the radar flood map with an independent optical flood map.

The radar map (step 1) comes from Sentinel-1. Here we build a second flood map from a different
sensor and a different physical principle - Sentinel-2 optical, MNDWI water index - and measure
how well the two agree.

MNDWI = (green - SWIR) / (green + SWIR). Water reflects green light and absorbs short-wave
infrared, so water pixels have MNDWI > 0 (Xu, 2006).

Run after 01_flood_extent.py:
    analysis/.venv/bin/python analysis/04_validate.py
Out: analysis/output/validation.json, validation.png
"""

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import odc.stac
import planetary_computer
import pystac_client
import rasterio
from odc.geo.geobox import GeoBox

HERE = Path(__file__).parent
OUT = HERE / "output"
CACHE = HERE / "cache"

BEFORE = "2020-04-15/2020-04-27"  # clear days before the breach
# The day before the radar pass. It is partly cloudy (the first fully clear day is 21 May, when
# much of the water had already drained), so only cloud-free pixels are compared.
AFTER = "2020-05-04/2020-05-04"
MAX_CLOUD = {"before": 20, "after": 100}  # percent per scene; clouds are masked per pixel anyway
MNDWI_WATER = 0.0
# Scene classification (SCL) values that hide the ground: no data, defective, cloud shadow, clouds, cirrus.
SCL_BAD = [0, 1, 3, 8, 9, 10]


def main() -> None:
    with rasterio.open(OUT / "flood_mask.tif") as src:
        classes = src.read(1)
        geobox = GeoBox(src.shape, src.transform, src.crs)
        res = src.transform.a
    stats = json.loads((OUT / "flood_stats.json").read_text())
    radar_flood = classes == 1
    radar_valid = classes != 255

    catalog = pystac_client.Client.open(
        "https://planetarycomputer.microsoft.com/api/stac/v1", modifier=planetary_computer.sign_inplace
    )

    def water_mask(period: str, name: str):
        """Returns (is_water, is_clear, dates): pixels that are water on any clear day of the period."""
        cache = CACHE / f"s2_{name}_{int(res)}m.npz"
        if cache.exists():
            c = np.load(cache, allow_pickle=True)
            return c["water"], c["clear"], list(c["dates"])
        items = catalog.search(
            collections=["sentinel-2-l2a"], bbox=stats["bbox_wgs84"], datetime=period,
            query={"eo:cloud_cover": {"lte": MAX_CLOUD[name]}},
        ).item_collection()
        dates = sorted({i.datetime.strftime("%Y-%m-%d") for i in items})
        print(f"Sentinel-2 {name}: {len(items)} scene(s) on {dates}")
        if not items:
            raise SystemExit(f"No clear Sentinel-2 scenes in {period}")
        ds = odc.stac.load(items, bands=["B03", "B11", "SCL"], geobox=geobox, groupby="solar_day")
        green = ds.B03.values.astype("float32")
        swir = ds.B11.values.astype("float32")
        clear_t = ~np.isin(ds.SCL.values, SCL_BAD) & (green + swir > 0)
        mndwi = (green - swir) / np.where(green + swir == 0, 1, green + swir)
        water = ((mndwi > MNDWI_WATER) & clear_t).any(axis=0)
        clear = clear_t.any(axis=0)
        CACHE.mkdir(exist_ok=True)
        np.savez_compressed(cache, water=water, clear=clear, dates=np.array(dates))
        return water, clear, dates

    water_before, clear_before, dates_before = water_mask(BEFORE, "before")
    water_after, clear_after, dates_after = water_mask(AFTER, "after")

    optical_flood = water_after & ~water_before
    # Compare only where both sensors actually saw the ground.
    valid = radar_valid & clear_before & clear_after
    a, b = radar_flood & valid, optical_flood & valid

    tp = int((a & b).sum())  # both say flooded
    fp = int((a & ~b).sum())  # radar only
    fn = int((~a & b).sum())  # optical only
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    iou = tp / (tp + fp + fn) if tp + fp + fn else 0.0
    km2 = res * res / 1e6

    result = {
        "reference": f"Sentinel-2 MNDWI flood map ({', '.join(dates_after)} vs {', '.join(dates_before)})",
        "note": "Independent sensor and method. The dates differ from the radar pass, so some disagreement is real change in the water, not error",
        "radar_date": stats["after"]["date"],
        "precision": round(precision, 3),
        "recall": round(recall, 3),
        "f1": round(f1, 3),
        "iou": round(iou, 3),
        "agree_km2": round(tp * km2, 1),
        "radar_only_km2": round(fp * km2, 1),
        "optical_only_km2": round(fn * km2, 1),
        "compared_area_km2": round(float(valid.sum()) * km2, 1),
        "radar_flood_km2": round(float(a.sum()) * km2, 1),
        "optical_flood_km2": round(float(b.sum()) * km2, 1),
    }
    (OUT / "validation.json").write_text(json.dumps(result, indent=2))
    print(json.dumps(result, indent=2))

    # Agreement map: green = both, red = radar only, blue = optical only, grey = not compared.
    img = np.ones((*a.shape, 3), dtype="float32")
    img[~valid] = (0.8, 0.8, 0.8)
    img[a & b] = (0.1, 0.6, 0.2)
    img[a & ~b] = (0.9, 0.1, 0.1)
    img[~a & b] = (0.1, 0.3, 0.9)
    fig, ax = plt.subplots(figsize=(11, 8))
    ax.imshow(img)
    ax.set_title(
        f"Radar vs optical flood map - agree (green) {result['agree_km2']} km2, radar only (red) "
        f"{result['radar_only_km2']}, optical only (blue) {result['optical_only_km2']} | IoU {iou:.2f}, F1 {f1:.2f}"
    )
    ax.set_xticks([]), ax.set_yticks([])
    fig.tight_layout()
    fig.savefig(OUT / "validation.png", dpi=80)


if __name__ == "__main__":
    main()
