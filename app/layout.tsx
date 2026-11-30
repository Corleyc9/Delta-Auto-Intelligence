import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { Geist, Geist_Mono } from "next/font/google";
import PwaSetup from "./pwa-setup";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  applicationName: "Delta Auto Intelligence",
  title: "Delta Auto Intelligence",
  description: "Read-only Tekmetric performance intelligence for Delta Auto & Towing.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Delta Auto",
  },
  other: {
    "codex-preview": "development",
    "mobile-web-app-capable": "yes",
  },
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
    apple: "/icons/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#0b1219",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <Script id="home-screen-tech" strategy="beforeInteractive">{`
          (function () {
            try {
              var standalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
              var path = location.pathname.replace(/\\/$/, "") || "/";
              if (standalone && path === "/") location.replace("/tech");
            } catch (e) {}
          })();
        `}</Script>
        <PwaSetup />
        {children}
      </body>
    </html>
  );
}
