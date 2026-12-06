import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Geist } from "next/font/google";
import { cn } from "@/lib/utils";
import { Toaster } from "@/components/ui/toast";
import { THEME_INIT_SCRIPT } from "@/lib/theme";

const geist = Geist({subsets:['latin'],variable:'--font-sans'});

export const metadata: Metadata = { title: "PequesSaaS", description: "Administra, automatiza y controla tu centro infantil desde un solo lugar" };
export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#fbf7ef" }, { media: "(prefers-color-scheme: dark)", color: "#1c1814" }] };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // Modo claro por defecto. El script aplica el modo oscuro ANTES de pintar si la persona lo eligió (sin parpadeo); por eso suppressHydrationWarning.
    <html lang="es" className={cn("font-sans", geist.variable)} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} /></head>
      <body>
        {children}
        <Toaster />
      </body>
    </html>
  );
}
