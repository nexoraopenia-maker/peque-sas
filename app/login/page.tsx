import { Alert } from "@/components/ui/alert";
import { LoginForm } from "./form";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ motivo?: string }> }) {
  const { motivo } = await searchParams;
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">Ingresar</h1>
      {motivo === "inactividad" && <Alert tone="info">Tu sesión se cerró por inactividad. Ingresa de nuevo para continuar.</Alert>}
      <LoginForm />
    </main>
  );
}
