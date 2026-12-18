import { CATEGORIES, CATEGORY_LABEL } from "@/lib/workshops/pure";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

type W = { name: string; description: string | null; category: string; minAgeMonths: number | null; maxAgeMonths: number | null; objectives: string | null; responsibleName: string | null; responsibleUserId: string | null; capacity: number; durationMinutes: number; priceCents: number; dropInPriceCents: number | null; materials: string | null };
const yrs = (m: number | null) => (m === null ? "" : String(Math.round((m / 12) * 100) / 100));

/** Campos del taller (alta y edición). `staff` = trabajadores que pueden ser responsables. */
export function WorkshopFields({ w, staff }: { w?: W; staff: { id: string; name: string }[] }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      <Field label="Nombre del taller"><Input name="name" required maxLength={80} defaultValue={w?.name ?? ""} /></Field>
      <Field label="Categoría"><Select name="category" defaultValue={w?.category ?? "OTRO"}>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</Select></Field>
      <Field label="Edad mínima recomendada (años)"><Input name="minAgeYears" inputMode="decimal" defaultValue={yrs(w?.minAgeMonths ?? null)} /></Field>
      <Field label="Edad máxima recomendada (años)"><Input name="maxAgeYears" inputMode="decimal" defaultValue={yrs(w?.maxAgeMonths ?? null)} /></Field>
      <Field label="Cupos"><Input name="capacity" inputMode="numeric" required defaultValue={w?.capacity ?? 10} /></Field>
      <Field label="Duración de cada sesión (min)"><Input name="durationMinutes" inputMode="numeric" required defaultValue={w?.durationMinutes ?? 60} /></Field>
      <Field label="Precio de la inscripción (S/)"><Input name="price" inputMode="decimal" required defaultValue={w ? (w.priceCents / 100).toFixed(2) : "0.00"} /></Field>
      <Field label="Precio de visita suelta (S/, vacío = no admite)"><Input name="dropInPrice" inputMode="decimal" defaultValue={w?.dropInPriceCents != null ? (w.dropInPriceCents / 100).toFixed(2) : ""} /></Field>
      <Field label="Responsable (trabajador)"><Select name="responsibleUserId" defaultValue={w?.responsibleUserId ?? ""}><option value="">Sin asignar</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
      <Field label="Nombre del responsable (si es externo)"><Input name="responsibleName" maxLength={80} defaultValue={w?.responsibleName ?? ""} /></Field>
      <Field label="Descripción" className="sm:col-span-2"><Input name="description" maxLength={1000} defaultValue={w?.description ?? ""} /></Field>
      <Field label="Objetivos educativos" className="sm:col-span-2"><Input name="objectives" maxLength={1000} defaultValue={w?.objectives ?? ""} /></Field>
      <Field label="Materiales" className="sm:col-span-2"><Input name="materials" maxLength={500} defaultValue={w?.materials ?? ""} /></Field>
    </div>
  );
}
