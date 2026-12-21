// The web app manifest (polish iteration 3): Impartly installs to the home screen and opens
// on its own, without browser chrome. Colours come from app/theme.css.
import type { MetadataRoute } from "next";
import { token } from "../lib/ui/tokens";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Impartly",
    short_name: "Impartly",
    description: "Your newsletters, summarized and read to you.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: token("sand"),
    theme_color: token("sand"),
    icons: [
      { src: "/icon/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon/512", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
