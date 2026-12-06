import { Baby } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { LoginForm } from "./form";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ motivo?: string }> }) {
  const { motivo } = await searchParams;
  return (
    <main className="relative mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 p-6">
      <div className="absolute top-4 right-4"><ThemeToggle /></div>
      <div className="flex items-center gap-3">
        <span aria-hidden className="grid size-12 place-items-center rounded-2xl bg-primary text-primary-foreground"><Baby className="size-6" /></span>
        <div><p className="text-lg leading-tight font-semibold">PequesSaaS</p><p className="text-sm text-muted-foreground">Administra tu centro infantil</p></div>
      </div>
      <div className="space-y-4 rounded-2xl border border-border bg-card p-6 shadow-sm">
        <h1 className="text-2xl font-bold">Ingresar</h1>
        {motivo === "inactividad" && <Alert tone="info">Tu sesión se cerró por inactividad. Ingresa de nuevo para continuar.</Alert>}
        <LoginForm />
      </div>
    </main>
  );
}
