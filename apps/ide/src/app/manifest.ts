import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "PXL IDE · PSUT ACM",
    short_name: "PXL IDE",
    description: "Offline-ready C++, Java, and Python IDE by the PSUT ACM Student Chapter.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0b1f4b",
    theme_color: "#0b1f4b",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
      {
        src: "/apple-icon.png",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  };
}
