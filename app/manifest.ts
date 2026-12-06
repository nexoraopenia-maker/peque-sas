import type { MetadataRoute } from "next";

// Manifest mínimo (identidad de la app). La instalación completa como PWA (service worker, íconos PNG) es de la Fase 6.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "PequesSaaS",
    short_name: "PequesSaaS",
    description: "Administra, automatiza y controla tu centro infantil desde un solo lugar.",
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#f59e0b",
    lang: "es-PE",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
