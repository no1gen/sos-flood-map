// Adds 6 demo reports around Tashkent so the map is not empty.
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
    lat: 41.2265,
    lng: 69.219,
    water_level: "по пояс",
    urgency: "red",
    status: "new",
    description: "Сергели: автомобиль затоплен по окна и брошен, вся проезжая часть под водой.",
    minutesAgo: 6,
  },
  {
    file: "BanksStreetFlooding12Dec2009NOLA.jpg",
    lat: 41.3268,
    lng: 69.2352,
    water_level: "по колено",
    urgency: "red",
    status: "in_progress",
    description: "Шайхантахур: ночью улица целиком под водой, течение, вода зашла во двор дома.",
    minutesAgo: 14,
  },
  {
    file: "Car stuck in floodwater along nj 3 in Secaucus 01.jpg",
    lat: 41.2756,
    lng: 69.2034,
    water_level: "по колено",
    urgency: "yellow",
    status: "new",
    description: "Чиланзар: легковой автомобиль застрял в мутной воде, вода до середины колёс.",
    minutesAgo: 21,
  },
  {
    file: "Car in floodwater on Mill Lane - geograph.org.uk - 7712861.jpg",
    lat: 41.3644,
    lng: 69.2886,
    water_level: "по щиколотку",
    urgency: "yellow",
    status: "new",
    description: "Юнусабад: дорога залита на всю ширину, машины проезжают медленно, рядом люди.",
    minutesAgo: 33,
  },
  {
    file: "Poole, a car in floodwater on West Street - geograph.org.uk - 3826693.jpg",
    lat: 41.326,
    lng: 69.329,
    water_level: "по щиколотку",
    urgency: "yellow",
    status: "in_progress",
    description: "Мирзо-Улугбек: вода залила улицу у жилого дома и подходит к крыльцу.",
    minutesAgo: 47,
  },
  {
    file: "Christchurch, car park ticket machine stands in floodwater - geograph.org.uk - 3801627.jpg",
    lat: 41.285,
    lng: 69.258,
    water_level: "по щиколотку",
    urgency: "green",
    status: "new",
    description: "Яккасарай: парковка покрыта тонким слоем воды, людям ничего не угрожает.",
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
