import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import base from "@/public/bot/flood_base.json";
import { appUrl } from "./config";

let cached: Buffer | null = null;

async function baseImage(): Promise<Buffer> {
  if (cached) return cached;
  try {
    cached = await readFile(path.join(process.cwd(), "public", "bot", "flood_base.jpg"));
  } catch {
    // Not on disk in this environment: fetch the same file from the deployed site.
    const res = await fetch(`${appUrl()}/bot/flood_base.jpg`);
    if (!res.ok) throw new Error(`flood_base.jpg: HTTP ${res.status}`);
    cached = Buffer.from(await res.arrayBuffer());
  }
  return cached;
}

export function isInStudyArea(lat: number, lng: number): boolean {
  return lng >= base.west && lng <= base.east && lat >= base.south && lat <= base.north;
}

/**
 * Picture for a bot reply: the satellite flood map with a pin at the given point.
 * The base picture is in plain longitude/latitude, so the pin position is linear arithmetic.
 * Returns null when the point is outside the mapped area.
 */
export async function floodMapWithPin(lat: number, lng: number, color = "#dc2626"): Promise<Buffer | null> {
  if (!isInStudyArea(lat, lng)) return null;
  const x = ((lng - base.west) / (base.east - base.west)) * base.width;
  const y = ((base.north - lat) / (base.north - base.south)) * base.height;

  const pin = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${base.width}" height="${base.height}">
      <circle cx="${x}" cy="${y}" r="46" fill="none" stroke="#ffffff" stroke-opacity="0.9" stroke-width="3"/>
      <circle cx="${x}" cy="${y}" r="15" fill="${color}" stroke="#ffffff" stroke-width="5"/>
      <rect x="24" y="${base.height - 78}" width="470" height="54" rx="27" fill="#13211f" fill-opacity="0.82"/>
      <circle cx="54" cy="${base.height - 51}" r="10" fill="#1b4fd6"/>
      <text x="74" y="${base.height - 43}" font-family="sans-serif" font-size="22" fill="#ffffff">Flood extent, Sentinel-1, 5 May 2020</text>
    </svg>`,
  );
  return sharp(await baseImage())
    .composite([{ input: pin }])
    .jpeg({ quality: 84 })
    .toBuffer();
}
