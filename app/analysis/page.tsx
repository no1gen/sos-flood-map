import type { Metadata } from "next";
import AnalysisMap from "@/components/AnalysisMap";

export const metadata: Metadata = { title: "Flood impact analysis - SOS Flood Map" };

export default function AnalysisPage() {
  return <AnalysisMap />;
}
