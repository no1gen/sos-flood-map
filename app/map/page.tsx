import type { Metadata } from "next";
import ReportsBoard from "@/components/ReportsBoard";

export const metadata: Metadata = { title: "Map - SOS Flood Map" };

export default function MapPage() {
  return <ReportsBoard />;
}
