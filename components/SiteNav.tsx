import Link from "next/link";

const LINKS = [
  { href: "/analysis", label: "Analysis" },
  { href: "/map", label: "Live reports" },
  { href: "/report", label: "Report" },
  { href: "/dashboard", label: "Dispatchers" },
];

/** Floating top navigation. One line, 56px tall. */
export default function SiteNav({ floating = false }: { floating?: boolean }) {
  return (
    <header className={floating ? "fixed inset-x-0 top-3 z-30 px-3 md:px-6" : "px-3 pt-3 md:px-6"}>
      <nav className="panel mx-auto flex h-12 max-w-[1400px] items-center justify-between gap-2 px-3 md:h-14 md:gap-4 md:px-5">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight whitespace-nowrap">
          <span className="grid size-6 place-items-center rounded-full bg-water text-[11px] font-bold text-white">S</span>
          <span className="hidden min-[430px]:inline">SOS Flood Map</span>
        </Link>
        <div className="flex items-center gap-0.5 text-[13px] md:gap-1 md:text-sm">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={`rounded-full px-2.5 py-1.5 whitespace-nowrap md:px-3 text-ink-soft transition-colors hover:bg-paper hover:text-ink ${
                link.href === "/dashboard" ? "hidden sm:block" : ""
              }`}
            >
              {link.label}
            </Link>
          ))}
        </div>
      </nav>
    </header>
  );
}
