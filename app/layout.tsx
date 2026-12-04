import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SOS-карта наводнений",
  description: "Заявки о затоплениях из Telegram-бота на карте в реальном времени",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ru" className="h-full antialiased">
      <body className="h-full">{children}</body>
    </html>
  );
}
