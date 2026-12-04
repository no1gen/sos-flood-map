import type { Metadata } from "next";
import ReportForm from "@/components/ReportForm";

export const metadata: Metadata = { title: "Сообщить о затоплении — SOS-карта наводнений" };

export default function ReportPage() {
  return <ReportForm />;
}
