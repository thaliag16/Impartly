import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
// Self-hosted fonts (OFL-1.1), Latin subset only: no request to Google at build or run time.
import "@fontsource/pixelify-sans/latin-400.css";
import "@fontsource/pixelify-sans/latin-600.css";
import "@fontsource/pixelify-sans/latin-700.css";
import "@fontsource/silkscreen/latin-400.css";
import "@fontsource/dm-sans/latin-400.css";
import "@fontsource/dm-sans/latin-500.css";
import "@fontsource/dm-sans/latin-700.css";
// The one theme file: every colour token lives there (GOAL.md section 1a).
import "./theme.css";
import { token } from "../lib/ui/tokens";
import { ServiceWorker } from "./ui/service-worker";

export const metadata: Metadata = {
  title: "Impartly",
  description: "Your newsletters, summarized and read to you.",
  // Opens on its own from the iPhone home screen (the manifest is app/manifest.ts; the
  // icons are app/icon.tsx and app/apple-icon.tsx).
  appleWebApp: { capable: true, title: "Impartly", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // The browser bar and the installed app's status bar match the page (sand).
  themeColor: token("sand"),
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
