import Image from "next/image";
import Link from "next/link";
import FloodStory from "@/components/FloodStory";
import LiveStats from "@/components/LiveStats";
import SiteNav from "@/components/SiteNav";
import { BOT_URL, BOT_USERNAME } from "@/lib/config";
import impact from "@/public/data/impact.json";
import validation from "@/public/data/validation.json";

const SOURCES = [
  { name: "Sentinel-1 radar", use: "Flood extent" },
  { name: "Sentinel-2 optical", use: "Validation" },
  { name: "Copernicus DEM 30 m", use: "Water depth" },
  { name: "WorldPop 100 m", use: "People" },
  { name: "OpenStreetMap", use: "Roads and buildings" },
  { name: "ESA WorldCover", use: "Cropland" },
];

export default function Home() {
  // Empty objects until the analysis scripts have been run and published.
  const i = impact as { hazard?: { flooded_km2: number }; exposure?: { people: number; roads_km: number; cropland_ha: number } };
  const v = validation as { precision?: number; recall?: number; iou?: number };

  return (
    <div className="bg-mist text-ink">
      <SiteNav floating />

      <FloodStory
        data={{
          flooded_km2: i.hazard?.flooded_km2,
          people: i.exposure?.people,
          roads_km: i.exposure?.roads_km,
          cropland_ha: i.exposure?.cropland_ha,
          precision: v.precision,
          recall: v.recall,
          iou: v.iou,
        }}
      />

      <main className="relative z-10 bg-mist">
        {/* Evidence: the real figures the scripts produce */}
        <section className="mx-auto max-w-[1400px] px-4 py-24 md:px-10">
          <h2 className="max-w-2xl text-3xl font-semibold tracking-tight md:text-5xl">
            The evidence is in the repository.
          </h2>
          <p className="mt-4 max-w-[60ch] text-lg leading-relaxed text-ink-soft">
            Four Python scripts reproduce every number on this page from open data. These are their outputs.
          </p>
          <div className="mt-10 grid gap-5 lg:grid-cols-[1.7fr_1fr]">
            <figure className="overflow-hidden rounded-[14px] border border-line bg-paper">
              <Image
                src="/img/flood_extent.png"
                alt="Sentinel-1 radar before the breach, after it, and the detected flood in red"
                width={1680}
                height={600}
                className="w-full"
              />
              <figcaption className="px-5 py-4 text-sm text-ink-soft">
                Radar before, radar after, and the difference. Red is new water, blue was water already.
              </figcaption>
            </figure>
            <figure className="overflow-hidden rounded-[14px] border border-line bg-paper">
              <Image
                src="/img/validation.png"
                alt="Agreement between the radar and the optical flood maps"
                width={880}
                height={640}
                className="w-full"
              />
              <figcaption className="px-5 py-4 text-sm text-ink-soft">
                Green: both satellites agree. Blue: only optical saw water. Red: only radar did.
              </figcaption>
            </figure>
          </div>
        </section>

        {/* Honest limitation that motivates the ground channel */}
        <section className="border-y border-line bg-fog">
          <div className="mx-auto grid max-w-[1400px] gap-10 px-4 py-24 md:px-10 lg:grid-cols-2 lg:gap-20">
            <div>
              <h2 className="text-3xl font-semibold tracking-tight md:text-5xl">
                A satellite comes every few days. People are there every minute.
              </h2>
              <p className="mt-5 max-w-[55ch] text-lg leading-relaxed text-ink-soft">
                The first full radar pass came four days after the breach, when water had already left the villages it
                ran through. Residents close that gap: a photo and a location, rated by an AI model, checked against the
                flood map and shown to dispatchers within seconds.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <a href={BOT_URL} target="_blank" rel="noreferrer" className="btn btn-ink">
                  Open @{BOT_USERNAME}
                </a>
                <Link href="/map" className="btn btn-ghost">
                  Watch live reports
                </Link>
              </div>
            </div>
            <div className="self-end">
              <LiveStats />
            </div>
          </div>
        </section>

        {/* Data sources as a compact two-column ledger */}
        <section className="mx-auto max-w-[1400px] px-4 py-24 md:px-10">
          <h2 className="text-3xl font-semibold tracking-tight md:text-5xl">Open data, no accounts.</h2>
          <dl className="mt-10 grid gap-x-12 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
            {SOURCES.map((s) => (
              <div key={s.name} className="border-t border-line pt-4">
                <dt className="text-lg font-semibold">{s.name}</dt>
                <dd className="mt-1 text-ink-soft">{s.use}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>

      <footer className="relative z-10 border-t border-line bg-fog px-4 py-8 text-sm text-ink-soft md:px-10">
        <div className="mx-auto flex max-w-[1400px] flex-wrap justify-between gap-3">
          <span>SOS Flood Map, Uzspace Hackathon 2026</span>
          <span>Contains modified Copernicus Sentinel data. Map data from OpenStreetMap contributors.</span>
        </div>
      </footer>
    </div>
  );
}
