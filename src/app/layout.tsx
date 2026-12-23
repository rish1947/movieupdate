import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import { Nav } from "@/components/nav";
import "./globals.css";

const geist = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });

// Pages show live data and read no cookies, so without this they would be frozen at build time.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "Movie Booking Alerts", template: "%s · Movie Booking Alerts" },
  description: "Know the moment advance booking opens for your movie, date and theater.",
  icons: { icon: "/icon-192.png", apple: "/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "Movie Alerts" },
};
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f5f9" },
    { media: "(prefers-color-scheme: dark)", color: "#10121d" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geist.variable} antialiased`}>
      <body className="min-h-screen font-sans">
        <Nav />
        {(process.env.SHOWTIME_PROVIDER || "mock") === "mock" && (
          <p className="bg-soft px-4 py-2 text-center text-sm">
            Demo mode: movies, theaters and showtimes are simulated. Connect a showtime source for real alerts.
          </p>
        )}
        <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
      </body>
    </html>
  );
}
