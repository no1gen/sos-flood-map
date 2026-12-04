import type { Metadata } from "next";
import DispatcherGate from "@/components/DispatcherGate";

export const metadata: Metadata = { title: "Dispatcher dashboard - SOS Flood Map" };

export default function DashboardPage() {
  return <DispatcherGate />;
}
