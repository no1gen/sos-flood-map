import Link from "next/link";
import LiveStats from "@/components/LiveStats";
import { BOT_URL, BOT_USERNAME } from "@/lib/config";
import impact from "@/public/data/impact.json";

const PARTS = [
  {
    title: "Hazard",
    question: "Where is the water, and how deep?",
    text: "Sentinel-1 radar sees through clouds. We compare an image before the flood with one after it and mark what turned into open water. Depth comes from the flood outline and the Copernicus 30 m elevation model.",
  },
  {
    title: "Exposure",
    question: "What is inside the flooded area?",
    text: "People from WorldPop, buildings and roads from OpenStreetMap, cropland from ESA WorldCover, all overlaid on the flood extent.",
  },
  {
    title: "Vulnerability",
    question: "How badly is each thing hit?",
    text: "Depth decides the damage. We apply the JRC depth-damage curves for Asia to every building, road segment and field.",
  },
  {
    title: "Impact",
    question: "What is the total loss?",
    text: "Hazard, exposure and vulnerability combined into numbers a response team can act on.",
  },
];

const fmt = (n: number | undefined) => (typeof n === "number" ? n.toLocaleString("en-US") : "—");

export default function Home() {
  // Empty until the analysis scripts have been run and published.
  const data = impact as {
    hazard?: { flooded_km2: number };
    exposure?: { people: number; buildings: number; roads_km: number; cropland_ha: number };
  };
  const headline = [
    { value: fmt(data.hazard?.flooded_km2), label: "km² flooded" },
    { value: fmt(data.exposure?.people), label: "people exposed" },
    { value: fmt(data.exposure?.buildings), label: "buildings affected" },
    { value: fmt(data.exposure?.roads_km), label: "km of roads" },
    { value: fmt(data.exposure?.cropland_ha), label: "ha of cropland" },
  ];

  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
        <span className="font-semibold">🆘 SOS Flood Map</span>
        <nav className="flex items-center gap-4 text-sm text-slate-600">
          <Link href="/analysis" className="hover:text-slate-900">
            Analysis
          </Link>
          <Link href="/map" className="hover:text-slate-900">
            Live reports
          </Link>
          <Link href="/dashboard" className="hover:text-slate-900">
            Dispatchers
          </Link>
        </nav>
      </header>

      <main className="mx-auto max-w-5xl px-4 pb-16">
        <section className="py-10 sm:py-14">
          <p className="text-sm font-semibold tracking-wide text-blue-700 uppercase">
            Uzspace Hackathon · Analysis of Flood Impact
          </p>
          <h1 className="mt-2 max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
            From a satellite pass to a damage estimate, checked by people on the ground
          </h1>
          <p className="mt-4 max-w-2xl text-lg text-slate-600">
            We map a flood from Sentinel-1 radar, count who and what is inside it, estimate the damage, and
            cross-check the satellite map with geotagged photos that residents send through a Telegram bot.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link href="/analysis" className="rounded-xl bg-blue-700 px-5 py-3 font-semibold text-white hover:bg-blue-800">
              Open the flood analysis
            </Link>
            <Link href="/report" className="rounded-xl bg-red-600 px-5 py-3 font-semibold text-white hover:bg-red-700">
              Report flooding
            </Link>
            <a
              href={BOT_URL}
              target="_blank"
              rel="noreferrer"
              className="rounded-xl border border-slate-300 bg-white px-5 py-3 font-semibold text-slate-900 hover:bg-slate-100"
            >
              Telegram bot @{BOT_USERNAME}
            </a>
          </div>
        </section>

        <section aria-labelledby="case">
          <h2 id="case" className="text-sm font-semibold text-slate-500">
            Case study: Sardoba dam failure, Syrdarya region, Uzbekistan, 1 May 2020
          </h2>
          <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
            {headline.map((h) => (
              <div key={h.label} className="rounded-xl border border-slate-200 bg-white p-4">
                <dd className="text-2xl font-semibold tabular-nums">{h.value}</dd>
                <dt className="mt-1 text-sm text-slate-600">{h.label}</dt>
              </div>
            ))}
          </dl>
        </section>

        <section className="mt-14">
          <h2 className="text-2xl font-semibold">How the analysis works</h2>
          <ol className="mt-5 grid gap-4 sm:grid-cols-2">
            {PARTS.map((part, i) => (
              <li key={part.title} className="rounded-xl border border-slate-200 bg-white p-5">
                <span className="text-sm font-semibold text-slate-400">
                  {i + 1}. {part.title}
                </span>
                <h3 className="mt-1 font-semibold">{part.question}</h3>
                <p className="mt-2 text-sm text-slate-600">{part.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="mt-14">
          <h2 className="text-2xl font-semibold">Ground truth from residents</h2>
          <p className="mt-2 max-w-2xl text-slate-600">
            A satellite passes every few days. People are there every minute. Residents send a photo and a location;
            an AI model rates the water level and urgency; each report is checked against the satellite flood extent
            and shown to dispatchers in real time.
          </p>
          <div className="mt-5">
            <LiveStats />
          </div>
          <div className="mt-5 flex flex-wrap gap-4 text-sm font-semibold">
            <Link href="/map" className="text-slate-900 hover:underline">
              Live report map →
            </Link>
            <Link href="/dashboard" className="text-slate-900 hover:underline">
              Dispatcher dashboard →
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 py-6 text-center text-sm text-slate-500">
        SOS Flood Map · Uzspace Hackathon 2026 · Contains modified Copernicus Sentinel data
      </footer>
    </div>
  );
}
