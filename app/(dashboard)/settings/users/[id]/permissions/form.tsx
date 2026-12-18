"use client";
import { useActionState } from "react";
import { saveUserPermissionsAction } from "@/actions/user-permissions";
import { Button } from "@/components/ui/button";

type Row = { permission: string; label: string; byRole: boolean; effect: "DEFAULT" | "GRANT" | "DENY"; locked: boolean };
type Group = { key: string; label: string; rows: Row[] };

export function PermissionsForm({ userId, groups }: { userId: string; groups: Group[] }) {
  const [s, action, pending] = useActionState(saveUserPermissionsAction.bind(null, userId), undefined);
  return (
    <form action={action} className="space-y-4" data-testid="permissions-form">
      {groups.map((g) => (
        <fieldset key={g.key} className="space-y-1 rounded-lg border border-border p-3">
          <legend className="px-1 text-sm font-semibold">{g.label}</legend>
          {g.rows.map((r) => (
            <div key={r.permission} className="flex flex-wrap items-center justify-between gap-2 text-sm" data-testid={`perm-${r.permission}`}>
              <label id={`lbl-${r.permission}`} htmlFor={`perm-${r.permission}`} className="min-w-0 flex-1">{r.label} <span className="text-xs text-muted-foreground">· por rol: {r.byRole ? "sí" : "no"}</span></label>
              {r.locked ? <span className="text-xs text-muted-foreground">Solo el propietario</span> : (
                <select id={`perm-${r.permission}`} aria-labelledby={`lbl-${r.permission}`} name={`perm:${r.permission}`} defaultValue={r.effect} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
                  <option value="DEFAULT">Según su rol</option>
                  {!r.byRole && <option value="GRANT">Permitir</option>}
                  {r.byRole && <option value="DENY">Quitar</option>}
                </select>
              )}
            </div>
          ))}
        </fieldset>
      ))}
      {s?.error && <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 p-3 text-sm text-danger-fg">{s.error}</p>}
      {s?.ok && <p role="status" className="rounded-md border border-border p-3 text-sm">{s.ok}</p>}
      <Button disabled={pending}>Guardar permisos</Button>
    </form>
  );
}
