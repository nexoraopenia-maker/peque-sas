/** Lógica PURA de la paleta de búsqueda global (Ctrl/Cmd+K): filtrar destinos del menú y mover la selección con el teclado. */
import { fold } from "./pure";

export type Destination = { href: string; label: string; group: string };

/** Destinos del menú cuyo nombre contiene todas las palabras buscadas (sin tildes ni mayúsculas). Con la búsqueda vacía, los primeros. */
export function filterDestinations(all: Destination[], q: string, max = 8): Destination[] {
  const words = fold(q).split(/\s+/).filter(Boolean);
  const hits = words.length === 0 ? all : all.filter((d) => { const t = fold(`${d.label} ${d.group}`); return words.every((w) => t.includes(w)); });
  return hits.slice(0, max);
}

/** Mueve la selección dentro de [0, count): circular; con 0 elementos no hay selección. */
export function moveSelection(current: number, delta: 1 | -1, count: number): number {
  if (count <= 0) return -1;
  if (current < 0) return delta === 1 ? 0 : count - 1;
  return (current + delta + count) % count;
}

/** ¿La combinación de teclas abre la paleta? (Ctrl+K en Windows/Linux, Cmd+K en Mac). */
export const isPaletteShortcut = (e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }) =>
  e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
