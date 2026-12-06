"use server";
import { redirect } from "next/navigation";
import { redeemInvite } from "@/lib/auth/invite";
import { createSession } from "@/lib/auth/session";

type State = { error?: string } | undefined;

/**
 * Pública (la persona aún no tiene sesión): se autoriza con el token de un solo uso. El token viaja en un campo oculto del formulario,
 * nunca en logs. Todo fallo devuelve el mismo mensaje (no distingue enlace inexistente, usado o vencido).
 */
export async function activateAccountAction(_p: State, form: FormData): Promise<State> {
  const r = await redeemInvite(String(form.get("token") ?? "").slice(0, 100), String(form.get("password") ?? ""), String(form.get("confirm") ?? ""));
  if (!r.ok) return { error: r.error };
  await createSession({ uid: r.userId, sv: r.sessionVersion, sa: false });
  redirect("/dashboard");
}
