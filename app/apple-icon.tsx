// The iPhone home-screen icon (apple-touch-icon): iOS ignores the manifest's icons.
import { ImageResponse } from "next/og";
import { AppIcon } from "./ui/app-icon";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(<AppIcon px={180} />, size);
}
