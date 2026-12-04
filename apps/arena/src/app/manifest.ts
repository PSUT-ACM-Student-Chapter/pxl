import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "PXL Arena · PSUT ACM",
    short_name: "PXL Arena",
    description: "Codeforces scoreboards, Daily Gud, Gitgud, training tracks, coaching, and 1v1 duels for PSUT students.",
    start_url: "/",
    display: "standalone",
    background_color: "#0b1f4b",
    theme_color: "#0b1f4b",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/apple-icon.png", sizes: "180x180", type: "image/png" },
    ],
  };
}
