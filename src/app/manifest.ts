import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Budgetly",
    short_name: "Budgetly",
    start_url: "/",
    scope: "/",
    description: "Track spending and plan your budget.",
    display: "standalone",
    background_color: "#f4f4f6",
    theme_color: "#4f46e5",
    icons: [
      {
        src: "/icons/budgetly-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/budgetly-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
