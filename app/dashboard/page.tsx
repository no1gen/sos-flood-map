import type { Metadata } from "next";
import DispatcherGate from "@/components/DispatcherGate";

export const metadata: Metadata = { title: "Панель диспетчера — SOS-карта наводнений" };

export default function DashboardPage() {
  return <DispatcherGate />;
}
