import type { Metadata } from "next";
import { ScreensaverStudio } from "@/components/screensaver/ScreensaverStudio";

export const metadata: Metadata = {
  title: "Screensaver · PXL Arena",
  description: "Interactive retro CRT screensaver with PXL, pixel cats, Panda Bo, Shy Ghost, and 7 playful modes.",
};

export default function ScreensaverPage() {
  return <ScreensaverStudio />;
}
