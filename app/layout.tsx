import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SOS Flood Map",
  description: "Satellite flood impact analysis with live ground reports from residents",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="h-full">{children}</body>
    </html>
  );
}
