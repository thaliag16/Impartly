// Home-screen and browser icons at 192 and 512 px (the sizes the web app manifest lists).
import { ImageResponse } from "next/og";
import { AppIcon } from "./ui/app-icon";

export const ICON_SIZES = [192, 512] as const;

export function generateImageMetadata() {
  return ICON_SIZES.map((px) => ({ id: String(px), contentType: "image/png", size: { width: px, height: px } }));
}

export default async function Icon({ id }: { id: Promise<string | number> }) {
  const px = Number(await id);
  return new ImageResponse(<AppIcon px={px} />, { width: px, height: px });
}
