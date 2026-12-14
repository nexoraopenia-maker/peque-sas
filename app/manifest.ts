import type { MetadataRoute } from "next";

/**
 * Manifiesto de la aplicación instalable (PWA). Instalable = ícono, pantalla completa y acceso directo; NO guarda datos sin conexión
 * (ver public/sw.js: solo recursos estáticos). Los accesos directos abren pantallas que siguen exigiendo iniciar sesión.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "PequesSaaS",
    short_name: "PequesSaaS",
    description: "Administra, automatiza y controla tu centro infantil desde un solo lugar.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#fbf7ef",
    theme_color: "#f59e0b",
    lang: "es-PE",
    categories: ["business", "productivity"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
    shortcuts: [
      { name: "Ludoteca en vivo", short_name: "En vivo", url: "/playground/live" },
      { name: "Reservas", short_name: "Reservas", url: "/reservations" },
      { name: "Familias", short_name: "Familias", url: "/families" },
    ],
  };
}
