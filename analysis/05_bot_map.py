"""Step 5 - base picture for the Telegram bot's map replies.

The bot answers a location with a picture: the flood extent on the radar image, plus a pin.
This script renders the picture without the pin, in plain longitude/latitude (EPSG:4326), so the
bot can place the pin with simple arithmetic: x = (lng - west) / (east - west) * width.

Run after 01_flood_extent.py:
    analysis/.venv/bin/python analysis/05_bot_map.py
Out: public/bot/flood_base.jpg, public/bot/flood_base.json
"""

import json
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.warp import Resampling, reproject
from rasterio.transform import from_bounds

HERE = Path(__file__).parent
OUT = HERE / "output"
CACHE = HERE / "cache"
PUBLIC = HERE.parent / "public" / "bot"
WIDTH = 1200

stats = json.loads((OUT / "flood_stats.json").read_text())
west, south, east, north = stats["bbox_wgs84"]
height = round(WIDTH * (north - south) / ((east - west) * np.cos(np.radians((north + south) / 2))))
dst_transform = from_bounds(west, south, east, north, WIDTH, height)

with rasterio.open(OUT / "flood_mask.tif") as src:
    classes, src_transform, src_crs = src.read(1), src.transform, src.crs

# Radar "after" image as the grey background.
after = next(CACHE.glob(f"s1_{stats['after']['date']}_*.npz"))
vv = np.load(after, allow_pickle=True)["vv"]


def warp(array, resampling, dtype):
    out = np.zeros((height, WIDTH), dtype=dtype)
    reproject(array, out, src_transform=src_transform, src_crs=src_crs,
              dst_transform=dst_transform, dst_crs="EPSG:4326", resampling=resampling)
    return out


grey = warp(np.nan_to_num(vv, nan=-25).astype("float32"), Resampling.bilinear, "float32")
mask = warp(classes, Resampling.nearest, "uint8")

# Mid-tone look that matches the website: soft grey-green land, cobalt flood, pale permanent water.
g = np.clip((grey + 25) / 20, 0, 1)[..., None]
img = (np.array([150, 162, 156]) * (0.55 + 0.6 * g)).clip(0, 255)
img[mask == 2] = img[mask == 2] * 0.35 + np.array([120, 160, 220]) * 0.65
img[mask == 1] = img[mask == 1] * 0.2 + np.array([27, 79, 214]) * 0.8

PUBLIC.mkdir(parents=True, exist_ok=True)
Image.fromarray(img.astype("uint8")).save(PUBLIC / "flood_base.jpg", quality=86)
(PUBLIC / "flood_base.json").write_text(json.dumps(
    {"west": west, "south": south, "east": east, "north": north, "width": WIDTH, "height": height}))
print(f"flood_base.jpg {WIDTH}x{height}")
