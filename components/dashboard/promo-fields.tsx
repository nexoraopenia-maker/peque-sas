import { getCurrentUser } from "@/lib/rbac";
import { tenantHasModule } from "@/lib/plans/modules";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { CouponInput } from "./coupon-input";

/** Cupón, canje de puntos y apoderado (DNI o teléfono) para ganar/canjear puntos. Todo se valida y recalcula en el servidor. */
export async function PromoFields({ withGuardian = true }: { withGuardian?: boolean }) {
  // Sin el módulo «Marketing y fidelización» no se piden cupones ni puntos (el servidor también lo rechaza)
  const user = await getCurrentUser();
  if (!tenantHasModule(user?.tenant?.modules, "MARKETING")) return null;
  return (
    <span className="flex flex-wrap items-end gap-2">
      <CouponInput />
      {withGuardian && <Field label="DNI o teléfono del apoderado"><Input name="guardian" maxLength={20} className="w-52" autoComplete="off" /></Field>}
      <Field label="Puntos a canjear"><Input name="redeem" type="number" min="0" className="w-36" /></Field>
    </span>
  );
}
