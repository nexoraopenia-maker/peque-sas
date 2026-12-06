"use client";
import { useActionState } from "react";
import { reissueInviteAction } from "@/actions/superadmin";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { InviteResult } from "@/components/superadmin/invite-result";

/** Solo se muestra mientras el propietario no activó su cuenta. Revoca el enlace anterior. */
export function ReinviteForm({ tenantId }: { tenantId: string }) {
  const [s, action, pending] = useActionState(reissueInviteAction, undefined);
  return (
    <form action={action} className="space-y-3 rounded-lg border border-border p-3 text-sm">
      <input type="hidden" name="tenantId" value={tenantId} />
      <p className="text-muted-foreground">El propietario aún no activó su cuenta.</p>
      <Button size="sm" variant="outline" disabled={pending}>Enviar nueva invitación</Button>
      {s?.error && <Alert tone="danger">{s.error}</Alert>}
      {s?.invite && <InviteResult r={s.invite} />}
    </form>
  );
}
