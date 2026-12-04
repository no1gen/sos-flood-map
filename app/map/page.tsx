import type { Metadata } from "next";
import MapView from "@/components/MapView";

export const metadata: Metadata = { title: "SOS-карта наводнений" };

export default function MapPage() {
  return <MapView />;
}
