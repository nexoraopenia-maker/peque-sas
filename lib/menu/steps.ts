/**
 * Pasos del configurador de la carta (V2-14): los grupos de opciones de un plato se agrupan en pocos pasos para no abrumar en el móvil.
 * Reglas (para cualquier plato, no solo el helado):
 *  · Grupos OBLIGATORIOS de UNA sola elección seguidos van juntos (p. ej. «Tamaño» + «Envase»).
 *  · Un grupo OPCIONAL pequeño (≤ 2 opciones) se une al paso anterior si también era opcional (p. ej. «Toppings» + «Extra»).
 *  · El resto, un paso por grupo. Nunca se reordena nada: el orden es el del plato.
 */
export type StepGroup = { id: string; name: string; minSelect: number; maxSelect: number; options: readonly unknown[] };
export type Step<G extends StepGroup = StepGroup> = { key: string; label: string; groups: G[] };

const single = (g: StepGroup) => g.minSelect > 0 && g.maxSelect === 1;
const optional = (g: StepGroup) => g.minSelect === 0;

export function buildSteps<G extends StepGroup>(groups: readonly G[]): Step<G>[] {
  const steps: Step<G>[] = [];
  for (const g of groups) {
    const prev = steps.at(-1), last = prev?.groups.at(-1);
    const join = !!prev && !!last && ((single(last) && single(g) && prev.groups.every(single)) || (optional(last) && optional(g) && g.options.length <= 2 && prev.groups.length < 3));
    if (join) prev!.groups.push(g);
    else steps.push({ key: g.id, label: "", groups: [g] });
  }
  for (const s of steps) s.label = s.groups.map((g) => g.name).join(" & ");
  return steps;
}

/** Texto del límite de un grupo: «Elige 1», «Elige hasta 3», «Elige de 1 a 3», «Opcional · máx. 2». */
export function limitLabel(g: { minSelect: number; maxSelect: number }): string {
  if (g.minSelect === 0) return g.maxSelect === 1 ? "Opcional · elige 1" : `Opcional · máx. ${g.maxSelect}`;
  if (g.minSelect === g.maxSelect) return `Elige ${g.maxSelect}`;
  return g.minSelect === 1 ? `Elige hasta ${g.maxSelect}` : `Elige de ${g.minSelect} a ${g.maxSelect}`;
}
