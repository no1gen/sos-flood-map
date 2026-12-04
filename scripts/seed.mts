// Adds 6 demo reports in the Sardoba flood study area so the map is not empty.
// Run: npm run seed   (reads .env.local)
// Safe to re-run: previous seed rows are replaced, real reports are left alone.
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

const BUCKET = "photos";
const commons = (file: string) =>
  `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=640`;

// Photos are from Wikimedia Commons (authors and licenses are listed in README).
const SEED = [
  {
    file: "Abandoned Car in Floodwater - geograph.org.uk - 1158977.jpg",
    lat: 40.56697,
    lng: 68.62747,
    in_flood_zone: true,
    water_level: "waist-deep",
    urgency: "red",
    status: "new",
    description: "A car is flooded up to the windows and abandoned; the whole road is under water.",
    minutesAgo: 6,
  },
  {
    file: "BanksStreetFlooding12Dec2009NOLA.jpg",
    lat: 40.59897,
    lng: 68.51993,
    in_flood_zone: true,
    water_level: "knee-deep",
    urgency: "red",
    status: "in_progress",
    description: "At night the street is completely under water with a visible current; water has entered a yard.",
    minutesAgo: 14,
  },
  {
    file: "Car stuck in floodwater along nj 3 in Secaucus 01.jpg",
    lat: 40.50832,
    lng: 68.50305,
    in_flood_zone: true,
    water_level: "knee-deep",
    urgency: "yellow",
    status: "new",
    description: "A car is stuck in muddy water that reaches the middle of the wheels.",
    minutesAgo: 21,
  },
  {
    file: "Car in floodwater on Mill Lane - geograph.org.uk - 7712861.jpg",
    lat: 40.64525,
    lng: 68.43998,
    in_flood_zone: true,
    water_level: "ankle-deep",
    urgency: "yellow",
    status: "new",
    description: "The road is flooded across its full width; cars pass slowly and people are nearby.",
    minutesAgo: 33,
  },
  {
    file: "Poole, a car in floodwater on West Street - geograph.org.uk - 3826693.jpg",
    lat: 40.4897,
    lng: 68.7842,
    in_flood_zone: false,
    water_level: "ankle-deep",
    urgency: "yellow",
    status: "in_progress",
    description: "Gulistan: water covers the street next to a house and is reaching the doorstep.",
    minutesAgo: 47,
  },
  {
    file: "Christchurch, car park ticket machine stands in floodwater - geograph.org.uk - 3801627.jpg",
    lat: 40.7,
    lng: 68.8,
    in_flood_zone: false,
    water_level: "ankle-deep",
    urgency: "green",
    status: "new",
    description: "A car park is covered by a thin layer of water; nobody is in danger.",
    minutesAgo: 58,
  },
];

async function uploadPhoto(index: number, file: string): Promise<string | null> {
  try {
    const res = await fetch(commons(file), { headers: { "User-Agent": "sos-flood-map-seed/1.0" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const path = `seed/${index + 1}.jpg`;
    const { error } = await db.storage
      .from(BUCKET)
      .upload(path, Buffer.from(await res.arrayBuffer()), { contentType: "image/jpeg", upsert: true });
    if (error) throw error;
    return db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  } catch (error) {
    console.warn(`  photo ${index + 1} skipped (${(error as Error).message}), report goes without a photo`);
    return null;
  }
}

const { error: cleanupError } = await db.from("reports").delete().eq("source", "seed");
if (cleanupError) {
  console.error("Could not remove old seed rows:", cleanupError.message);
  process.exit(1);
}

const rows = [];
for (const [index, item] of SEED.entries()) {
  const { file, minutesAgo, ...report } = item;
  rows.push({
    ...report,
    source: "seed",
    photo_url: await uploadPhoto(index, file),
    created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  });
}

const { error } = await db.from("reports").insert(rows);
if (error) {
  console.error("Insert failed:", error.message);
  process.exit(1);
}
console.log(`Seeded ${rows.length} reports.`);
