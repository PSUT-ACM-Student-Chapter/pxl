import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/trainer", "/api/", "/invite/", "/j/", "/r/", "/export"],
    },
  };
}
