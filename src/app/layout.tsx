import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { PwaRegistration } from "@/components/pwa-registration";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Budgetly", template: "%s | Budgetly" },
  description:
    "Plan your budget, track spending, and make progress toward your savings goals.",
  icons: { icon: "/icons/budgetly-192.png", apple: "/icons/budgetly-192.png" },
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "Budgetly" },
};
export const viewport: Viewport = {
  themeColor: "#4f46e5",
  width: "device-width",
  initialScale: 1,
};
export const dynamic = "force-dynamic";

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body>
        {children}
        <PwaRegistration />
      </body>
    </html>
  );
}
