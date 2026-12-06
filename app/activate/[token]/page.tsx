import { inviteInfo } from "@/lib/auth/invite";
import { Alert } from "@/components/ui/alert";
import { ActivateForm } from "./form";

export const dynamic = "force-dynamic";
// El enlace lleva un secreto en la URL: no debe indexarse ni enviarse como referencia a otros sitios.
export const metadata = { title: "Activar cuenta", robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function ActivatePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const info = await inviteInfo(token);
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">Activa tu cuenta</h1>
      {info ? (
        <>
          <p className="text-sm text-muted-foreground">Hola {info.name}. Elige una contraseña para entrar a <b>{info.tenantName}</b> con el correo {info.email}.</p>
          <ActivateForm token={token} />
        </>
      ) : (
        <Alert tone="danger">El enlace no es válido o ya venció. Pide uno nuevo a quien creó tu cuenta.</Alert>
      )}
    </main>
  );
}
