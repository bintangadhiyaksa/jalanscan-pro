import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AppProvider } from "@/state/AppContext";

export const metadata: Metadata = {
  title: "JalanScan Pro",
  description:
    "Profilometer jalan berbasis ponsel. Ukur ketidakrataan jalan (IRI) dengan telepon yang dipasang di kaca depan.",
  applicationName: "JalanScan Pro",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "JalanScan" },
  formatDetection: { telephone: false },
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0c1114" },
    { media: "(prefers-color-scheme: light)", color: "#e9ebec" },
  ],
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="id" suppressHydrationWarning>
      <body>
        <AppProvider>{children}</AppProvider>
      </body>
    </html>
  );
}
