import type { Metadata } from "next";
import ReportForm from "@/components/ReportForm";

export const metadata: Metadata = { title: "Report flooding - SOS Flood Map" };

export default function ReportPage() {
  return <ReportForm />;
}
