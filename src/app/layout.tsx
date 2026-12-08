import type { Metadata } from "next";
import { Schibsted_Grotesk } from "next/font/google";
import { Suspense } from "react";
import { Toast } from "@/components/client";
import "./globals.css";

const font = Schibsted_Grotesk({ subsets: ["latin", "latin-ext"], variable: "--font", display: "swap" });

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "GEO Offset", robots: { index: false, follow: false } };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de" className={font.variable}>
      <body>
        {children}
        <Suspense><Toast /></Suspense>
      </body>
    </html>
  );
}
