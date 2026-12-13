import type { Metadata } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import { BRAND_NAME } from "@/lib/ui/brand";
import "./globals.css";

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-space-grotesk",
  display: "swap",
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: `${BRAND_NAME} — Member Portal`,
  description: "Book classes, manage your bookings, and track your membership.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${spaceGrotesk.variable} ${inter.variable} h-full antialiased`}>
      <body className="min-h-full bg-volt-bg text-volt-text">{children}</body>
    </html>
  );
}
