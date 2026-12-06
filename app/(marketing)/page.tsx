import Link from "next/link";
import { Baby, CalendarDays, MessageCircle, Wallet } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ui/theme-toggle";

const FEATURES = [
  { icon: Baby, title: "Ludoteca y guardería", text: "Ingresos, tiempo, asistencia y reportes diarios para los padres." },
  { icon: CalendarDays, title: "Reservas y eventos", text: "Cumpleaños y celebraciones sin cruces de horario." },
  { icon: Wallet, title: "Caja y comprobantes", text: "Cobros, arqueo y facturación electrónica." },
  { icon: MessageCircle, title: "WhatsApp", text: "Atención y recordatorios desde tu propio número." },
];

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col items-center justify-center gap-8 p-6 text-center">
      <div className="absolute top-4 right-4"><ThemeToggle /></div>
      <span aria-hidden className="grid size-16 place-items-center rounded-3xl bg-primary text-primary-foreground"><Baby className="size-8" /></span>
      <div className="space-y-2">
        <h1 className="text-4xl font-bold tracking-tight">PequesSaaS</h1>
        <p className="text-lg text-muted-foreground">Administra, automatiza y controla tu centro infantil desde un solo lugar.</p>
      </div>
      <Link href="/login" className={buttonVariants({ size: "lg" })}>Ingresar</Link>
      <ul className="grid w-full gap-3 text-left sm:grid-cols-2">
        {FEATURES.map(({ icon: Icon, title, text }) => (
          <li key={title} className="flex gap-3 rounded-xl border border-border bg-card p-4">
            <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
            <div><p className="font-semibold">{title}</p><p className="text-sm text-muted-foreground">{text}</p></div>
          </li>
        ))}
      </ul>
    </main>
  );
}
