"use client";
import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

/** Botón «Instalar aplicación»: solo aparece cuando el navegador ofrece instalar y la app aún no está instalada. */
export function InstallButton({ className }: { className?: string }) {
  const [evt, setEvt] = useState<InstallEvent | null>(null);
  useEffect(() => {
    const onPrompt = (e: Event) => { e.preventDefault(); setEvt(e as InstallEvent); };
    const onInstalled = () => setEvt(null);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => { window.removeEventListener("beforeinstallprompt", onPrompt); window.removeEventListener("appinstalled", onInstalled); };
  }, []);
  if (!evt) return null;
  return (
    <Button type="button" variant="outline" size="sm" className={className} data-testid="install-app"
      onClick={async () => { await evt.prompt(); await evt.userChoice.catch(() => undefined); setEvt(null); }}>
      <Download className="size-4" aria-hidden /> Instalar aplicación
    </Button>
  );
}
