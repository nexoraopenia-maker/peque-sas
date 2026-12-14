import type { NextConfig } from "next";

// Cabeceras de seguridad para toda la aplicación. No se define CSP estricta porque Next.js inserta scripts en línea (ver docs/DESPLIEGUE_VERCEL.md).
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  experimental: { authInterrupts: true }, // habilita forbidden() → respuesta 403
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // El service worker nunca se cachea (así una versión nueva se instala enseguida) y puede controlar todo el sitio
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }, { key: "Service-Worker-Allowed", value: "/" }, { key: "Content-Type", value: "application/javascript; charset=utf-8" }] },
    ];
  },
};

export default nextConfig;
