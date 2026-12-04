"""Step 1 - flood extent from Sentinel-1 radar (Sardoba dam failure, 1 May 2020).

Idea: calm open water reflects the radar beam away from the satellite, so it looks dark.
We compare an image taken before the flood with one taken after it, from the same orbit
(same viewing angle), and mark pixels that were land before and are dark water after.

Run:  analysis/.venv/bin/python analysis/01_flood_extent.py
Out:  analysis/output/flood_mask.tif, flood_extent.geojson, flood_extent.png, flood_stats.json
"""

import json
import os
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import odc.stac
import planetary_computer
import pystac_client
import rasterio
import rasterio.features
from affine import Affine
from rasterio.warp import transform_geom
from scipy import ndimage
from shapely.geometry import mapping, shape
from skimage.filters import threshold_otsu
from skimage.morphology import remove_small_holes, remove_small_objects

# ---------------------------------------------------------------- settings
# Area around the Sardoba reservoir and the districts downstream (lon/lat, WGS84).
BBOX = (68.10, 40.30, 69.00, 40.90)
# Same relative orbit for both dates, otherwise the change in viewing angle looks like change on the ground.
# Orbit 151 (descending) is the first pass after the breach that covers the whole area.
RELATIVE_ORBIT = 151
BEFORE_DATE = "2020-04-23"  # 8 days before the breach
AFTER_DATE = "2020-05-05"  # 4 days after the breach
CRS = "EPSG:32642"  # UTM zone 42N: metres, so areas are easy to compute
RESOLUTION = int(os.environ.get("RESOLUTION", "20"))  # metres per pixel; 40 is 4x less to download
MIN_DROP_DB = 3.0  # backscatter must fall by at least this much to count as newly flooded
MIN_AREA_PX = max(4, 10_000 // (RESOLUTION * RESOLUTION) * 1)  # about 1 ha; smaller patches are mostly speckle noise
OUT = Path(__file__).parent / "output"
CACHE = Path(__file__).parent / "cache"


def load_scene(catalog, date: str) -> tuple:
    """Returns VV and VH backscatter (dB) for one date, plus the raster transform.

    The download is slow, so the result is cached in analysis/cache/ and reused on the next run.
    """
    area = "_".join(f"{v:.2f}" for v in BBOX)
    cache = CACHE / f"s1_{date}_orbit{RELATIVE_ORBIT}_{RESOLUTION}m_{area}.npz"
    if cache.exists():
        c = np.load(cache, allow_pickle=True)
        print(f"{date}: from cache {cache.name}")
        return c["vv"], c["vh"], Affine(*c["transform"]), list(c["ids"])
    items = catalog.search(
        collections=["sentinel-1-rtc"],
        bbox=BBOX,
        datetime=f"{date}T00:00:00Z/{date}T23:59:59Z",
        query={"sat:relative_orbit": {"eq": RELATIVE_ORBIT}},
    ).item_collection()
    if len(items) == 0:
        raise SystemExit(f"No Sentinel-1 scene for {date}, orbit {RELATIVE_ORBIT}")
    print(f"{date}: {len(items)} scene(s) - {[i.id for i in items]}")

    # groupby merges adjacent frames of the same pass into one mosaic.
    ds = odc.stac.load(
        items, bands=["vv", "vh"], bbox=BBOX, crs=CRS, resolution=RESOLUTION, groupby="solar_day"
    ).isel(time=0)

    def to_db(band):
        linear = band.values.astype("float32")
        linear[linear <= 0] = np.nan  # 0 = no data
        db = 10 * np.log10(linear)
        # Median filter removes radar speckle (salt-and-pepper noise) while keeping edges.
        return ndimage.median_filter(db, size=5)

    vv, vh, transform, ids = to_db(ds.vv), to_db(ds.vh), ds.odc.geobox.transform, [i.id for i in items]
    CACHE.mkdir(exist_ok=True)
    np.savez_compressed(cache, vv=vv, vh=vh, transform=np.array(tuple(transform)[:6]), ids=np.array(ids))
    return vv, vh, transform, ids


def main() -> None:
    OUT.mkdir(exist_ok=True)
    catalog = pystac_client.Client.open(
        "https://planetarycomputer.microsoft.com/api/stac/v1", modifier=planetary_computer.sign_inplace
    )

    vv_before, vh_before, transform, ids_before = load_scene(catalog, BEFORE_DATE)
    vv_after, vh_after, _, ids_after = load_scene(catalog, AFTER_DATE)
    valid = np.isfinite(vv_before) & np.isfinite(vv_after)

    # Otsu picks the threshold that best splits the image into two groups: dark (water) and bright (land).
    # It is computed on the "after" image, where both groups are well represented.
    water_threshold = float(threshold_otsu(vv_after[valid]))
    # Otsu can drift when water is a small share of the scene; keep it in the physically sensible range.
    water_threshold = float(np.clip(water_threshold, -20.0, -15.0))
    print(f"water threshold (VV): {water_threshold:.1f} dB")

    water_before = valid & (vv_before < water_threshold)  # rivers, canals, the reservoir itself
    water_after = valid & (vv_after < water_threshold)
    drop = vv_before - vv_after
    flooded = water_after & ~water_before & (drop >= MIN_DROP_DB)

    # Clean up: drop tiny patches and fill pinholes inside flooded areas.
    flooded = remove_small_objects(flooded, MIN_AREA_PX)
    flooded = remove_small_holes(flooded, MIN_AREA_PX)

    pixel_km2 = (RESOLUTION * RESOLUTION) / 1e6
    stats = {
        "event": "Sardoba dam failure, Syrdarya region, Uzbekistan, 2020-05-01",
        "sensor": "Sentinel-1 RTC (VV), Microsoft Planetary Computer",
        "before": {"date": BEFORE_DATE, "scenes": ids_before},
        "after": {"date": AFTER_DATE, "scenes": ids_after},
        "relative_orbit": RELATIVE_ORBIT,
        "bbox_wgs84": BBOX,
        "resolution_m": RESOLUTION,
        "water_threshold_db": round(water_threshold, 2),
        "min_drop_db": MIN_DROP_DB,
        "flooded_km2": round(float(flooded.sum()) * pixel_km2, 1),
        "permanent_water_km2": round(float(water_before.sum()) * pixel_km2, 1),
        "area_analysed_km2": round(float(valid.sum()) * pixel_km2, 1),
    }
    (OUT / "flood_stats.json").write_text(json.dumps(stats, indent=2))
    print(json.dumps(stats, indent=2))

    # Raster: 0 = dry, 1 = flooded, 2 = permanent water, 255 = no data
    classes = np.zeros(flooded.shape, dtype="uint8")
    classes[water_before] = 2
    classes[flooded] = 1
    classes[~valid] = 255
    with rasterio.open(
        OUT / "flood_mask.tif", "w", driver="GTiff", height=classes.shape[0], width=classes.shape[1],
        count=1, dtype="uint8", crs=CRS, transform=transform, nodata=255, compress="deflate",
    ) as dst:
        dst.write(classes, 1)

    # Vector polygons in lon/lat for the web map.
    features = []
    for geom, _ in rasterio.features.shapes(flooded.astype("uint8"), mask=flooded, transform=transform):
        geom = shape(transform_geom(CRS, "EPSG:4326", geom)).simplify(0.0003)
        if not geom.is_empty:
            features.append({"type": "Feature", "properties": {"class": "flooded"}, "geometry": mapping(geom)})
    (OUT / "flood_extent.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": features})
    )
    print(f"{len(features)} flood polygons written")

    # Picture for a quick visual check: before, after, result.
    fig, axes = plt.subplots(1, 3, figsize=(21, 7.5))
    for ax, img, title in ((axes[0], vv_before, f"Before - {BEFORE_DATE}"), (axes[1], vv_after, f"After - {AFTER_DATE}")):
        ax.imshow(img, cmap="gray", vmin=-25, vmax=-5)
        ax.set_title(f"Sentinel-1 VV, {title}")
    axes[2].imshow(vv_after, cmap="gray", vmin=-25, vmax=-5)
    overlay = np.zeros((*flooded.shape, 4), dtype="float32")
    overlay[water_before] = (0.1, 0.3, 1.0, 0.8)
    overlay[flooded] = (1.0, 0.1, 0.1, 0.8)
    axes[2].imshow(overlay)
    axes[2].set_title(f"Flooded (red): {stats['flooded_km2']} km2. Permanent water (blue)")
    for ax in axes:
        ax.set_axis_off()
    fig.tight_layout()
    fig.savefig(OUT / "flood_extent.png", dpi=80)


if __name__ == "__main__":
    main()
