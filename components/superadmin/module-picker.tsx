"use client";
import { useMemo, useState } from "react";
import { MODULES, MODULE_GROUPS, explainChange, explainSet, requiresOf, moduleLabel, diffModules, type ModuleKey } from "@/lib/plans/modules";
import { TEMPLATES, matchTemplate, templateModules, type TemplateKey } from "@/lib/plans/templates";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";

/**
 * Interruptores de módulos con plantillas y validación de dependencias EN VIVO (la misma lógica que el servidor, que vuelve a validar).
 * Cada módulo es un checkbox real llamado `name`, así que el formulario que lo contiene envía exactamente lo marcado.
 * Con `submitLabel` muestra su propio botón, deshabilitado mientras haya errores o no haya cambios.
 */
export function ModulePicker({ initial, planModules, name = "modules", submitLabel, create = false }: { initial: ModuleKey[]; planModules?: ModuleKey[]; name?: string; submitLabel?: string; create?: boolean }) {
  const [on, setOn] = useState<Set<ModuleKey>>(new Set(initial));
  const [tpl, setTpl] = useState<TemplateKey | null>(null);
  // Alta (create): se valida el conjunto elegido y no se muestran «Se activará/Se desactivará» (no hay estado previo)
  const errors = useMemo(() => (create ? explainSet(on) : explainChange(initial, on)), [create, initial, on]);
  const diff = useMemo(() => diffModules(initial, on), [initial, on]);
  const current = matchTemplate(on);
  const shown = tpl && tpl !== "CUSTOM" && current === tpl ? tpl : current;

  const toggle = (k: ModuleKey, v: boolean) => { const n = new Set(on); if (v) n.add(k); else n.delete(k); setOn(n); setTpl(null); };
  const applyTemplate = (key: TemplateKey) => { const m = templateModules(key); setTpl(key); if (m) setOn(new Set(m)); };

  return (
    <div className="space-y-4">
      <Field label="Plantilla" hint="Marca de una vez los módulos de un tipo de negocio. Después puedes ajustar módulo por módulo.">
        <Select value={shown} onChange={(e) => applyTemplate(e.target.value as TemplateKey)}>
          {TEMPLATES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
        </Select>
      </Field>
      {MODULE_GROUPS.map((g) => (
      <fieldset key={g.label} className="space-y-2" data-testid="module-group">
        <legend className="text-sm font-semibold">{g.label}{g.hint && <span className="ml-2 font-normal text-muted-foreground">{g.hint}</span>}</legend>
      <ul className="grid gap-2 sm:grid-cols-2">
        {MODULES.filter((m) => g.keys.includes(m.key)).sort((a, b) => g.keys.indexOf(a.key) - g.keys.indexOf(b.key)).map((m) => {
          const missing = on.has(m.key) ? requiresOf(m.key).filter((r) => !on.has(r)) : []; // el aviso rojo solo si el módulo está marcado y le falta su requisito
          const changed = !create && on.has(m.key) !== initial.includes(m.key);
          return (
            <li key={m.key} className={`rounded-lg border p-3 ${changed ? "border-primary" : "border-border"}`}>
              <label className="flex cursor-pointer items-start gap-3">
                <input type="checkbox" name={name} value={m.key} checked={on.has(m.key)} onChange={(e) => toggle(m.key, e.target.checked)} className="mt-1 size-5 shrink-0" />
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2 font-medium">{m.label}
                    {planModules && on.has(m.key) && !planModules.includes(m.key) && <Badge tone="info">Fuera del plan</Badge>}
                    {changed && <Badge tone={on.has(m.key) ? "success" : "warning"}>{on.has(m.key) ? "Se activará" : "Se desactivará"}</Badge>}
                  </span>
                  <span className="block text-sm text-muted-foreground">{m.description}</span>
                  {m.requires.length > 0 && <span className={`block text-xs ${missing.length ? "text-danger-fg" : "text-muted-foreground"}`}>Requiere: {m.requires.map(moduleLabel).join(", ")}{missing.length ? " (falta activarlo)" : ""}</span>}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      </fieldset>
      ))}
      {errors.length > 0 && <Alert tone="danger"><p className="font-medium">No se puede guardar así:</p><ul className="list-disc pl-5">{errors.map((e) => <li key={e}>{e}</li>)}</ul></Alert>}
      {submitLabel && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={errors.length > 0 || (diff.enabled.length === 0 && diff.disabled.length === 0)}>{submitLabel}</Button>
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {diff.enabled.length + diff.disabled.length === 0 ? "Sin cambios" : `${diff.enabled.length ? `Se activan: ${diff.enabled.map(moduleLabel).join(", ")}. ` : ""}${diff.disabled.length ? `Se desactivan: ${diff.disabled.map(moduleLabel).join(", ")}. Los datos se conservan.` : ""}`}
          </span>
        </div>
      )}
    </div>
  );
}
