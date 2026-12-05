# SOS Flood Map

**Uzspace Hackathon 2026 · Challenge: Analysis of Flood Impact**

Live demo: https://sos-flood-map.vercel.app · Telegram bot: [@floodanalysbot](https://t.me/floodanalysbot)

## Team

**Team name: Nexora Studio**

| Name | Role in the project |
| --- | --- |
| MuhammadAli | Backend and data |
| Baxodir | Developer |
| Maxmud | Team leader, planning and pitch |
| Nizom | Design |
| Xayrulloh | AI |

## What it does

We answer two questions about a flood: **where did the water go** and **what did it damage**, and we
check the satellite answer against people on the ground.

1. **Hazard** — map the flooded area from Sentinel-1 radar and estimate water depth from a 30 m elevation model.
2. **Exposure** — count what is inside it: people, buildings, roads, cropland.
3. **Vulnerability** — apply depth-damage curves: deeper water, larger loss.
4. **Impact** — combine them into totals.
5. **Ground truth** — residents send a geotagged photo through a Telegram bot or the website. An AI
   vision model rates water level and urgency, each report is checked against the satellite flood
   extent, and dispatchers see it on a live map.

Case study: **Sardoba dam failure, Syrdarya region, Uzbekistan, 1 May 2020.**

## Results

| | |
| --- | --- |
| Open water mapped by radar (5 May 2020) | **180.8 km²** |
| Inundation zone incl. enclosed built-up gaps | 199.7 km² |
| People inside the inundation zone | **4,770** |
| Roads inside it | 290 km (52 km major) |
| Cropland inside it | 9,455 ha |
| Buildings inside it (OpenStreetMap) | 63 |
| Estimated mean / 90th-percentile depth | 0.32 m / 0.91 m |

![Before, after and detected flood](analysis/output/flood_extent.png)

### Validation

The radar flood map was compared with an independent flood map from a different sensor
(Sentinel-2 optical, MNDWI water index, 4 May 2020), on cloud-free pixels only (3,262 km²).

| Precision | Recall | F1 | IoU |
| --- | --- | --- | --- |
| 94.5% | 66.4% | 0.78 | 0.64 |

Reading: almost everything radar calls flooded is also water in the optical image (precision). Radar
misses about a third of the optical flood (recall): shallow water, wet soil and vegetated water look
bright to radar, and the two images are a day apart.

![Radar vs optical agreement](analysis/output/validation.png)

### Limitations (be ready to explain these)

- **Timing.** The first radar pass covering the area was on 5 May, four days after the breach. We map
  standing water on that day, not the peak extent. Villages the water passed through on 1–2 May and
  then left are not in the mask. This is why the reported exposure is far below the ~70,000 people
  evacuated in Uzbekistan, and it is the reason the project has a ground-report channel.
- **Radar and buildings.** Radar sees open water. Between houses the signal bounces off walls, so a
  flooded village can look dry. We add enclosed gaps to an "inundation zone", which is an assumption.
- **Depth.** Estimated from the flood outline and a 30 m DEM whose vertical error (2–4 m) is larger
  than the depths on this flat plain. Treat depth and the damage shares as indicative.
- **Buildings.** OpenStreetMap coverage here is incomplete. Population (WorldPop) is more reliable.
- **Damage curves.** The JRC values in `analysis/02_impact.py` were typed in by hand and must be
  checked against the source report before the numbers are quoted.
- **Cropland.** ESA WorldCover 2020 was made from 2020 imagery, so part of the flooded area may
  already be classed as water or bare soil.

## Data sources

| Data | Source | Used for |
| --- | --- | --- |
| Sentinel-1 RTC (VV), 23 Apr and 5 May 2020, orbit 151 | Copernicus / Microsoft Planetary Computer | Flood extent |
| Sentinel-2 L2A, 16–26 Apr and 4 May 2020 | Copernicus / Microsoft Planetary Computer | Validation (MNDWI) |
| Copernicus DEM GLO-30 | Copernicus / Microsoft Planetary Computer | Water depth |
| WorldPop 2020, 100 m, constrained, UN-adjusted (UZB + KAZ) | worldpop.org | People |
| OpenStreetMap buildings and roads | Overpass API | Buildings, roads |
| ESA WorldCover 2020 (class 40) | ESA / Microsoft Planetary Computer | Cropland |
| JRC global flood depth-damage functions (Huizinga et al. 2017) | JRC Technical Report EUR 28552 EN | Vulnerability |
| Photos and locations from residents | Telegram bot, web form | Ground truth |
| Sentinel-2 cloudless 2020 mosaic | EOX (s2maps.eu) | Satellite basemap |
| Terrain tiles (Terrarium) | AWS Open Data / Mapzen | 3D relief |
| Demo photos (see below) | Wikimedia Commons | Seed data |

All satellite and map data are open and need no account.

## Methods

- **Flood extent** ([analysis/01_flood_extent.py](analysis/01_flood_extent.py)). Two Sentinel-1 images
  from the same orbit, converted to dB, 5×5 median filter against speckle. Water threshold from Otsu's
  method on the "after" image, limited to −20…−15 dB. A pixel is flooded if it is below the threshold
  after, was not below it before, and backscatter fell by at least 3 dB. Patches under 1 ha are removed.
- **Depth and impact** ([analysis/02_impact.py](analysis/02_impact.py)). Depth by a simplified FwDET
  (Cohen et al. 2018): each flooded pixel takes the terrain height of its nearest flood-edge pixel as
  the water surface. Exposure by overlay. Damage by linear interpolation on the JRC curves.
- **Validation** ([analysis/04_validate.py](analysis/04_validate.py)). MNDWI = (green − SWIR) / (green + SWIR),
  water where MNDWI > 0 (Xu 2006), clouds masked with the Sentinel-2 scene classification.
- **Ground reports**. Claude vision model (through OpenRouter) returns strict JSON
  `{water_level, urgency, description}`; if the model fails, the report is still saved as "needs manual check".
  Each report is tested point-in-polygon against the flood extent ([lib/flood-zone.ts](lib/flood-zone.ts)).

## Repository layout

```
analysis/            Python: satellite analysis (the scripts above), outputs in analysis/output/
public/data/         Results the web app displays (written by analysis/03_publish.py)
app/                 Next.js pages and API routes
  analysis/          Flood impact map
  map/               Public live map of ground reports
  report/            Report form (also opens as a Telegram Mini App)
  dashboard/         Dispatcher dashboard (sign-in)
  api/               Telegram webhook, report and status endpoints
lib/                 Bot, photo analysis, flood-zone check, database access
supabase/schema.sql  Database schema
```

## Dependencies

- Analysis: Python 3.9+, packages pinned in [analysis/requirements.txt](analysis/requirements.txt)
  (pystac-client, planetary-computer, odc-stac, rasterio, numpy, scipy, scikit-image, shapely, pyproj, matplotlib, requests).
- Web app: Node.js 22.7+, Next.js 16, React 19, MapLibre GL (WebGL map), Motion, grammY, Supabase JS, sharp, zod, Tailwind CSS.
- Services: Supabase (Postgres, Realtime, Storage, Auth), Vercel, Telegram Bot API, OpenRouter.

## How to reproduce the analysis

```bash
python3 -m venv analysis/.venv
analysis/.venv/bin/pip install -r analysis/requirements.txt
RESOLUTION=40 analysis/.venv/bin/python analysis/01_flood_extent.py   # flood extent
analysis/.venv/bin/python analysis/02_impact.py                        # depth, exposure, impact
analysis/.venv/bin/python analysis/04_validate.py                      # validation
analysis/.venv/bin/python analysis/03_publish.py                       # copy results to the web app
analysis/.venv/bin/python analysis/05_bot_map.py                       # base picture for the bot's map replies
```

The published numbers use a 40 m grid (`RESOLUTION=40`). Downloads are cached in `analysis/cache/`,
so the first run takes 10–20 minutes on a slow connection and later runs take seconds. Results are
written to `analysis/output/` (also committed, so you can compare).

## How to run or view the demo

**View:** open https://sos-flood-map.vercel.app

- `/` — scroll through the flood on a 3D satellite map.
- `/analysis` — 3D map with flood extent, affected buildings and roads, numbers for all four parts, validation.
- `/map` — live ground reports. `/report` — send a report. `/dashboard` — dispatcher view (account needed).
- Telegram: open [@floodanalysbot](https://t.me/floodanalysbot). Send a photo and a location to file a report, or
  only a location to check it against the satellite map (the bot answers with a map picture). On a computer send
  coordinates as text, e.g. `40.5670, 68.6275`, or use the "Report on map" button.

**Run locally:**

```bash
npm install
cp .env.example .env.local    # fill in the values described in the file
npm run dev                   # http://localhost:3000
npm run seed                  # 6 demo reports in the study area
```

The analysis pages work without any keys once `public/data/` exists. The bot and report form need
Supabase, Telegram and OpenRouter keys (see [.env.example](.env.example)); the bot also needs a public
HTTPS address, so test it on a deployment: `npm run webhook -- https://<your-app>.vercel.app`.

## Abuse protection

- Per-chat limits in the bot and per-address limits on the report and sign-up endpoints (`lib/rate-limit.ts`).
- Uploaded photos are decoded and re-encoded on the server: non-images are rejected and metadata such as
  the phone's GPS position is removed (`lib/image.ts`).
- Hidden honeypot field in the web form; the bot answers in private chats only.
- The Telegram webhook accepts requests only with the secret header; dispatcher sign-up needs an invite code.
- Residents' comments and Telegram chat ids are never readable with the public key.

## Use of AI tools

- **AI inside the product:** a Claude vision model rates residents' photos (water level, urgency, description).
- **AI used to build it:** the code in this repository (analysis scripts, web app, bot) and the first draft of
  this README were generated with an AI coding assistant (Claude Code), directed and reviewed by the team.
- **Team contribution:**
  - MuhammadAli (backend and data): chose the case study and the data sources, directed the analysis and the
    backend, set up the database, hosting and the bot, tested the deployed product.
  - Baxodir (developer): development and testing of the web app.
  - Maxmud (team leader, planning and pitch): project plan, presentation and demo video.
  - Nizom (design): visual direction of the site.
  - Xayrulloh (AI): the photo-analysis part, its prompt and output checks.

## Demo photo credits

Seed photos are from Wikimedia Commons: "Abandoned Car in Floodwater" — Nigel Mykura, CC BY-SA 2.0 ·
"Banks Street Flooding 12 Dec 2009 NOLA" — Bart Everson, CC BY 2.0 · "Car stuck in floodwater along NJ 3
in Secaucus 01" — Stuttle2, CC BY 4.0 · "Car in floodwater on Mill Lane" — David Martin, CC BY-SA 2.0 ·
"Poole, a car in floodwater on West Street" and "Christchurch, car park ticket machine stands in
floodwater" — Chris Downer, CC BY-SA 2.0. They are illustrations and were not taken in Uzbekistan.

Contains modified Copernicus Sentinel data (2020). Map data © OpenStreetMap contributors.
