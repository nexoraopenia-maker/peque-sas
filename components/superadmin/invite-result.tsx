import { Alert } from "@/components/ui/alert";
import { CopyLink } from "@/components/ui/copy-link";

type R = { inviteUrl: string; expiresAt: string; emailStatus: "SENT" | "NOT_CONFIGURED" | "FAILED"; emailDetail?: string; ownerEmail: string; whatsappUrl?: string | null };

/** Muestra el enlace de activación (única vez) y el resultado del envío por correo. */
export function InviteResult({ r }: { r: R }) {
  const exp = new Date(r.expiresAt).toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" });
  return (
    <div className="space-y-3 text-sm">
      {r.emailStatus === "SENT" && <Alert tone="success">Enviamos la invitación a {r.ownerEmail}.</Alert>}
      {r.emailStatus === "NOT_CONFIGURED" && <Alert tone="warning">El correo no está configurado (RESEND_API_KEY / EMAIL_FROM). Comparte el enlace manualmente.</Alert>}
      {r.emailStatus === "FAILED" && <Alert tone="warning">No se pudo enviar el correo{r.emailDetail ? ` (${r.emailDetail})` : ""}. Comparte el enlace manualmente.</Alert>}
      <p id="invite-link-label" className="font-medium">Enlace de activación (se muestra una sola vez; sirve una vez y vence el {exp}):</p>
      <CopyLink value={r.inviteUrl} labelledBy="invite-link-label" />
      {r.whatsappUrl && <a href={r.whatsappUrl} target="_blank" rel="noopener noreferrer" className="inline-block underline">Abrir WhatsApp con el mensaje listo</a>}
    </div>
  );
}
