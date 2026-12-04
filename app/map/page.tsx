import type { Metadata } from "next";
import ReportsBoard from "@/components/ReportsBoard";

export const metadata: Metadata = { title: "Карта — SOS-карта наводнений" };

export default function MapPage() {
  return <ReportsBoard />;
}
