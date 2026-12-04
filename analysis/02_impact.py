"""Step 2 - flood impact = hazard x exposure x vulnerability.

Hazard         flood mask from step 1 + water depth estimated from the DEM
Exposure       what is inside the flooded area: people, buildings, roads, cropland
Vulnerability  how badly each thing is hit at that depth (JRC depth-damage curves for Asia)
Impact         the totals

Run after 01_flood_extent.py:
    analysis/.venv/bin/python analysis/02_impact.py
Out: analysis/output/impact.json, flood_depth.tif, buildings_affected.geojson,
     roads_affected.geojson, impact.png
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
import requests
from rasterio.warp import transform_geom
from shapely.geometry import mapping
from shapely.geometry import shape as shape_
from odc.geo.geobox import GeoBox
from pyproj import Transformer
from rasterio.enums import Resampling
from rasterio.vrt import WarpedVRT
from scipy import ndimage
from skimage.morphology import remove_small_holes

HERE = Path(__file__).parent
OUT = HERE / "output"
CACHE = HERE / "cache"
# Radar finds open water only. Between houses the walls bounce the signal back, so a flooded
# village stays bright and is missed. To count what is really affected we also treat as inundated:
# gaps up to CLOSE_M wide between water patches, and dry "islands" up to MAX_ISLAND_KM2 that are
# completely surrounded by water.
CLOSE_M = 200
MAX_ISLAND_KM2 = 3.0
MAX_DEPTH_M = 6.0  # the damage curves end at 6 m; deeper estimates are clipped

# Depth-damage curves: share of value lost (0..1) at a given water depth in metres.
# Source: Huizinga, de Moel, Szewczyk (2017), "Global flood depth-damage functions",
# JRC Technical Report EUR 28552 EN, tables for Asia.
# NOTE: transcribed by hand - check against the report before quoting the numbers.
DEPTHS = [0.0, 0.5, 1.0, 1.5, 2.0, 3.0, 4.0, 5.0, 6.0]
DAMAGE = {
    "residential": [0.00, 0.33, 0.49, 0.62, 0.72, 0.87, 0.93, 0.98, 1.00],
    "agriculture": [0.00, 0.17, 0.37, 0.51, 0.56, 0.69, 0.83, 0.97, 1.00],
    "roads": [0.00, 0.21, 0.37, 0.60, 0.71, 0.81, 0.89, 0.97, 1.00],
}
# Population: WorldPop 2020, 100 m, UN-adjusted, "constrained" (people are placed only where
# buildings were detected, so empty fields get zero). One file per country; the flood crossed
# the border into Kazakhstan, so both are needed.
_WP = "https://data.worldpop.org/GIS/Population/Global_2000_2020_Constrained/2020/BSGM"
WORLDPOP = {
    "UZB": f"{_WP}/UZB/uzb_ppp_2020_UNadj_constrained.tif",
    "KAZ": f"{_WP}/KAZ/kaz_ppp_2020_UNadj_constrained.tif",
}
# Public Overpass servers; the next one is tried if one is down or busy.
OVERPASS = [
    "https://overpass.openstreetmap.fr/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]


def damage(kind: str, depth):
    """Damage share for a depth (number or array), by linear interpolation on the curve."""
    return np.interp(depth, DEPTHS, DAMAGE[kind])


def severity(depth: float) -> str:
    return "low" if depth < 0.5 else "moderate" if depth < 1.5 else "high"


def cached(name: str, build):
    """Runs build() once and keeps the array in analysis/cache/ (downloads are slow)."""
    path = CACHE / name
    if path.exists():
        return np.load(path)["a"]
    a = build()
    CACHE.mkdir(exist_ok=True)
    np.savez_compressed(path, a=a)
    return a


def inundation_zone(flooded: np.ndarray, res: float) -> np.ndarray:
    """Open water from radar plus built-up gaps and islands enclosed by it (see CLOSE_M)."""
    radius = max(1, round(CLOSE_M / res / 2))
    yy, xx = np.ogrid[-radius:radius + 1, -radius:radius + 1]
    disk = xx * xx + yy * yy <= radius * radius
    zone = ndimage.binary_closing(flooded, structure=disk)
    max_px = int(MAX_ISLAND_KM2 * 1e6 / (res * res))
    zone = remove_small_holes(zone, max_px)
    return zone | flooded


def estimate_depth(flooded: np.ndarray, dem: np.ndarray, zone: np.ndarray) -> np.ndarray:
    """Water depth from the flood outline and the terrain (simplified FwDET, Cohen et al. 2018).

    At the edge of the water the depth is zero, so the terrain height there equals the height of
    the water surface. Every flooded pixel takes the water surface height of its nearest edge
    pixel; depth = that height minus the terrain height of the pixel itself.
    """
    edge = flooded & ~ndimage.binary_erosion(flooded)
    # For every pixel: row/col of the nearest edge pixel.
    _, (rows, cols) = ndimage.distance_transform_edt(~edge, return_indices=True)
    water_surface = dem[rows, cols]
    depth = np.where(zone, water_surface - dem, 0.0)
    depth = ndimage.uniform_filter(np.clip(depth, 0, MAX_DEPTH_M), size=3)  # smooth DEM noise
    return np.where(zone, depth, 0.0).astype("float32")


def overpass(query: str, cache_name: str) -> list:
    path = CACHE / cache_name
    if path.exists():
        return json.loads(path.read_text())
    print(f"downloading {cache_name} from OpenStreetMap ...")
    elements = None
    for server in OVERPASS:
        try:
            r = requests.post(server, data={"data": query}, timeout=600, headers={"User-Agent": "flood-impact-analysis/1.0"})
            r.raise_for_status()
            elements = r.json()["elements"]
            break
        except (requests.RequestException, ValueError) as error:
            print(f"  {server.split('/')[2]} failed: {type(error).__name__}")
    if elements is None:
        raise SystemExit("All Overpass servers failed, try again later")
    CACHE.mkdir(exist_ok=True)
    path.write_text(json.dumps(elements))
    return elements


def main() -> None:
    with rasterio.open(OUT / "flood_mask.tif") as src:
        classes = src.read(1)
        transform, crs, shape = src.transform, src.crs, src.shape
    res = transform.a
    pixel_ha = res * res / 10_000
    flooded = classes == 1
    geobox = GeoBox(shape, transform, crs)
    stats = json.loads((OUT / "flood_stats.json").read_text())
    west, south, east, north = stats["bbox_wgs84"]
    tag = f"{int(res)}m"

    catalog = pystac_client.Client.open(
        "https://planetarycomputer.microsoft.com/api/stac/v1", modifier=planetary_computer.sign_inplace
    )

    def load_pc(collection: str, band: str, resampling: str, **search) -> np.ndarray:
        items = catalog.search(collections=[collection], bbox=stats["bbox_wgs84"], **search).item_collection()
        print(f"{collection}: {len(items)} tile(s)")
        ds = odc.stac.load(items, bands=[band], geobox=geobox, resampling=resampling, groupby="solar_day")
        return ds[band].isel(time=0).values

    # ------------------------------------------------------------ hazard: depth
    dem = cached(f"dem_{tag}.npz", lambda: load_pc("cop-dem-glo-30", "data", "bilinear").astype("float32"))
    open_water = flooded  # what the radar detected directly
    flooded = inundation_zone(open_water, res)  # used for exposure from here on
    depth = estimate_depth(open_water, dem, flooded)
    with rasterio.open(
        OUT / "flood_depth.tif", "w", driver="GTiff", height=shape[0], width=shape[1], count=1,
        dtype="float32", crs=crs, transform=transform, nodata=0, compress="deflate",
    ) as dst:
        dst.write(depth, 1)
    flooded_depths = depth[flooded]
    zone_only = flooded & ~open_water
    zone_features = [
        {"type": "Feature", "properties": {"class": "enclosed"},
         "geometry": mapping(shape_(transform_geom(crs, "EPSG:4326", g)).simplify(0.0003))}
        for g, _ in rasterio.features.shapes(zone_only.astype("uint8"), mask=zone_only, transform=transform)
    ]
    (OUT / "inundation_zone.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": zone_features}))

    # ------------------------------------------------------------ exposure: cropland (ESA WorldCover, class 40)
    landcover = cached(
        f"worldcover_{tag}.npz", lambda: load_pc("esa-worldcover", "map", "nearest", datetime="2020")
    )
    crop_flooded = flooded & (landcover == 40)
    crop_ha = float(crop_flooded.sum()) * pixel_ha
    crop_lost_ha = float(damage("agriculture", depth[crop_flooded]).sum()) * pixel_ha

    # ------------------------------------------------------------ exposure: people (WorldPop)
    def load_population() -> np.ndarray:
        total = np.zeros(shape, dtype="float32")
        for country, url in WORLDPOP.items():
            local = CACHE / url.rsplit("/", 1)[1]
            if not local.exists():
                print(f"downloading WorldPop {country} ...")
                CACHE.mkdir(exist_ok=True)
                with requests.get(url, stream=True, timeout=600) as r:
                    r.raise_for_status()
                    with open(local, "wb") as f:
                        for chunk in r.iter_content(1 << 20):
                            f.write(chunk)
            with rasterio.open(local) as src:
                # People per ~100 m cell. Bring it to the flood grid as a density (average), then scale
                # by the ratio of cell areas so the total number of people is preserved.
                with WarpedVRT(src, crs=crs, transform=transform, width=shape[1], height=shape[0],
                               resampling=Resampling.average, src_nodata=src.nodata, nodata=0) as vrt:
                    density = vrt.read(1)
                # Source cell area in m2 at this latitude (cells are 3 arc-seconds).
                lat = (south + north) / 2
                src_cell_m2 = (abs(src.transform.a) * 111_320 * np.cos(np.radians(lat))) * (abs(src.transform.e) * 110_574)
                total += np.nan_to_num(density, nan=0.0).clip(min=0) * (res * res / src_cell_m2)
        return total

    population = cached(f"worldpop_{tag}.npz", load_population)
    people_exposed = float(population[flooded].sum())
    people_by_severity = {
        "low (<0.5 m)": float(population[flooded & (depth < 0.5)].sum()),
        "moderate (0.5-1.5 m)": float(population[flooded & (depth >= 0.5) & (depth < 1.5)].sum()),
        "high (>1.5 m)": float(population[flooded & (depth >= 1.5)].sum()),
    }

    # ------------------------------------------------------------ exposure: buildings and roads (OpenStreetMap)
    bbox_q = f"{south},{west},{north},{east}"
    buildings = overpass(f'[out:json][timeout:600];way["building"]({bbox_q});out center;', "osm_buildings.json")
    roads = overpass(f'[out:json][timeout:600];way["highway"]({bbox_q});out geom;', "osm_roads.json")
    to_utm = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
    inv = ~transform

    def sample(xs, ys):
        """Row/col of the raster for UTM coordinates, plus a mask of points inside the raster."""
        cols, rows = inv * (np.asarray(xs), np.asarray(ys))
        rows, cols = np.floor(rows).astype(int), np.floor(cols).astype(int)
        inside = (rows >= 0) & (rows < shape[0]) & (cols >= 0) & (cols < shape[1])
        return rows, cols, inside

    # Buildings: one point (centre) per building.
    lons = np.array([b["center"]["lon"] for b in buildings])
    lats = np.array([b["center"]["lat"] for b in buildings])
    rows, cols, inside = sample(*to_utm.transform(lons, lats))
    hit = np.zeros(len(buildings), dtype=bool)
    hit[inside] = flooded[rows[inside], cols[inside]]
    hit_open = np.zeros(len(buildings), dtype=bool)
    hit_open[inside] = open_water[rows[inside], cols[inside]]
    b_depth = np.zeros(len(buildings), dtype="float32")
    b_depth[hit] = depth[rows[hit], cols[hit]]
    b_damage = damage("residential", b_depth)
    building_features = [
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [round(float(lons[i]), 6), round(float(lats[i]), 6)]},
            "properties": {
                "depth_m": round(float(b_depth[i]), 2),
                "damage": round(float(b_damage[i]), 2),
                "severity": severity(float(b_depth[i])),
            },
        }
        for i in np.flatnonzero(hit)
    ]
    (OUT / "buildings_affected.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": building_features})
    )

    # Roads: cut every road into its straight pieces and test the middle of each piece.
    major = {"motorway", "trunk", "primary", "secondary", "tertiary"}
    road_km = {"all": 0.0, "major": 0.0}
    road_damage_km = 0.0
    road_features = []
    for way in roads:
        geom = way.get("geometry") or []
        if len(geom) < 2:
            continue
        xs, ys = to_utm.transform([p["lon"] for p in geom], [p["lat"] for p in geom])
        xs, ys = np.asarray(xs), np.asarray(ys)
        seg_len = np.hypot(np.diff(xs), np.diff(ys))
        r, c, ins = sample((xs[:-1] + xs[1:]) / 2, (ys[:-1] + ys[1:]) / 2)
        seg_hit = np.zeros(len(seg_len), dtype=bool)
        seg_hit[ins] = flooded[r[ins], c[ins]]
        if not seg_hit.any():
            continue
        km = float(seg_len[seg_hit].sum()) / 1000
        seg_depth = depth[r[seg_hit], c[seg_hit]]
        road_km["all"] += km
        road_damage_km += float((damage("roads", seg_depth) * seg_len[seg_hit]).sum()) / 1000
        kind = way.get("tags", {}).get("highway", "")
        if kind in major:
            road_km["major"] += km
            road_features.append({
                "type": "Feature",
                "geometry": {"type": "LineString", "coordinates": [[round(p["lon"], 5), round(p["lat"], 5)] for p in geom]},
                "properties": {"highway": kind, "name": way.get("tags", {}).get("name"), "flooded_km": round(km, 2)},
            })
    (OUT / "roads_affected.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": road_features}))

    # ------------------------------------------------------------ impact
    def by_severity(values) -> dict:
        v = np.asarray(values)
        return {
            "low (<0.5 m)": int((v < 0.5).sum()),
            "moderate (0.5-1.5 m)": int(((v >= 0.5) & (v < 1.5)).sum()),
            "high (>1.5 m)": int((v >= 1.5).sum()),
        }

    impact = {
        "event": stats["event"],
        "hazard": {
            "flooded_km2": stats["flooded_km2"],
            "inundation_zone_km2": round(float(flooded.sum()) * res * res / 1e6, 1),
            "mean_depth_m": round(float(flooded_depths.mean()), 2) if flooded_depths.size else 0,
            "p90_depth_m": round(float(np.percentile(flooded_depths, 90)), 2) if flooded_depths.size else 0,
            "area_km2_by_depth": {k: round(v * res * res / 1e6, 1) for k, v in by_severity(flooded_depths).items()},
            "method": "Sentinel-1 change detection (step 1) + depth from Copernicus DEM 30 m (simplified FwDET). Exposure uses the inundation zone: open water plus enclosed built-up gaps that radar cannot see",
        },
        "exposure": {
            "people": round(people_exposed),
            "buildings": int(hit.sum()),
            "buildings_in_open_water_only": int(hit_open.sum()),
            "buildings_in_study_area": len(buildings),
            "roads_km": round(road_km["all"], 1),
            "major_roads_km": round(road_km["major"], 1),
            "cropland_ha": round(crop_ha),
        },
        "vulnerability": {
            "people_by_depth": {k: round(v) for k, v in people_by_severity.items()},
            "buildings_by_depth": by_severity(b_depth[hit]),
            "curves": "JRC global flood depth-damage functions, Asia (Huizinga et al. 2017)",
        },
        "impact": {
            "building_equivalents_destroyed": round(float(b_damage[hit].sum())),
            "mean_building_damage_share": round(float(b_damage[hit].mean()), 2) if hit.any() else 0,
            "road_km_equivalent_destroyed": round(road_damage_km, 1),
            "cropland_ha_equivalent_lost": round(crop_lost_ha),
        },
        "sources": {
            "flood": "Sentinel-1 RTC, Microsoft Planetary Computer",
            "elevation": "Copernicus DEM GLO-30",
            "population": "WorldPop 2020, 100 m, constrained, UN-adjusted (Uzbekistan + Kazakhstan)",
            "buildings_roads": "OpenStreetMap contributors (Overpass API)",
            "cropland": "ESA WorldCover 2020, class 40",
        },
    }
    (OUT / "impact.json").write_text(json.dumps(impact, indent=2))
    print(json.dumps(impact, indent=2))

    # ------------------------------------------------------------ picture
    fig, axes = plt.subplots(1, 3, figsize=(21, 7.5))
    axes[0].imshow(dem, cmap="terrain")
    axes[0].set_title("Elevation (Copernicus DEM)")
    im = axes[1].imshow(np.where(flooded, depth, np.nan), cmap="Blues", vmin=0, vmax=3)
    axes[1].set_facecolor("#dddddd")
    axes[1].set_title(f"Estimated water depth, m (mean {impact['hazard']['mean_depth_m']})")
    fig.colorbar(im, ax=axes[1], fraction=0.035)
    axes[2].imshow(np.where(landcover == 40, 0.85, 1.0), cmap="YlGn_r", vmin=0, vmax=1)
    over = np.zeros((*shape, 4), dtype="float32")
    over[flooded] = (0.3, 0.6, 1.0, 0.45)
    over[open_water] = (0.1, 0.3, 1.0, 0.6)
    axes[2].imshow(over)
    r_, c_, in_ = rows[hit], cols[hit], None
    axes[2].scatter(c_, r_, s=2, c="red")
    axes[2].set_title(f"Exposure: {impact['exposure']['buildings']} buildings (red), cropland (green), flood (blue)")
    for ax in axes:
        ax.set_xticks([]), ax.set_yticks([])
    fig.tight_layout()
    fig.savefig(OUT / "impact.png", dpi=80)


if __name__ == "__main__":
    main()
