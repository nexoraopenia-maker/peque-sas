/**
 * Plano del salón (V2-12): lógica pura, sin base de datos. Medidas en centímetros; el plano guarda el CENTRO de cada mesa.
 * DiningTable.posX/posY (0–100 %) se siguen calculando a partir del centro para todo lo que ya los usa (mapa de Cafetería y mesas).
 */
export type Shape = "SQUARE" | "ROUND" | "RECT";
export const GRIDS = [10, 25, 50, 100] as const;
export type Grid = (typeof GRIDS)[number];
export type Floor = { widthCm: number; depthCm: number; gridCm: Grid };
export const DEFAULT_FLOOR: Floor = { widthCm: 1200, depthCm: 800, gridCm: 50 };
export const ROOM_MIN = 200, ROOM_MAX = 10000, SIZE_MIN = 30, SIZE_MAX = 600;
export const DEFAULT_SIZE: Record<Shape, { widthCm: number; depthCm: number }> = { SQUARE: { widthCm: 80, depthCm: 80 }, ROUND: { widthCm: 90, depthCm: 90 }, RECT: { widthCm: 160, depthCm: 80 } };
export type Layout = { xCm: number; yCm: number; widthCm: number; depthCm: number; rotation: number };

export const isGrid = (v: unknown): v is Grid => (GRIDS as readonly number[]).includes(Number(v));
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Ajusta un valor a la cuadrícula (al múltiplo más cercano). */
export const snap = (v: number, grid: number) => Math.round(v / grid) * grid;
/** Ángulo normalizado a 0–359 y, si se pide, ajustado a pasos de 15°. */
export const normRotation = (deg: number, step = 1) => { const r = Math.round(deg / step) * step; return ((r % 360) + 360) % 360; };

/** Huella (caja que ocupa) de una mesa rotada: para que no se salga del salón aunque esté girada. */
export function footprint(l: Pick<Layout, "widthCm" | "depthCm" | "rotation">) {
  const a = (l.rotation * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return { w: l.widthCm * c + l.depthCm * s, d: l.widthCm * s + l.depthCm * c };
}

/** Coloca el centro dentro del salón (con su huella completa) y, si se pide, ajustado a la cuadrícula. */
export function place(l: Layout, floor: Floor, withSnap = true): Layout {
  const f = footprint(l);
  const hw = Math.min(f.w / 2, floor.widthCm / 2), hd = Math.min(f.d / 2, floor.depthCm / 2);
  let x = withSnap ? snap(l.xCm, floor.gridCm) : Math.round(l.xCm), y = withSnap ? snap(l.yCm, floor.gridCm) : Math.round(l.yCm);
  x = clamp(x, Math.ceil(hw), Math.floor(floor.widthCm - hw)); y = clamp(y, Math.ceil(hd), Math.floor(floor.depthCm - hd));
  return { ...l, xCm: x, yCm: y };
}

/** Posición en % (0–100) para DiningTable.posX/posY. */
export const toPercent = (l: Pick<Layout, "xCm" | "yCm">, floor: Floor) => ({ posX: clamp(Math.round((l.xCm / floor.widthCm) * 100), 0, 100), posY: clamp(Math.round((l.yCm / floor.depthCm) * 100), 0, 100) });

/** Geometría de una mesa sin fila de plano (antes de la migración 0035, o mesas antiguas): su posX/posY y las medidas por defecto de su forma. */
export function layoutFromPercent(t: { posX: number; posY: number; shape: string }, floor: Floor): Layout {
  const size = DEFAULT_SIZE[(t.shape as Shape) in DEFAULT_SIZE ? (t.shape as Shape) : "SQUARE"];
  return place({ xCm: (t.posX / 100) * floor.widthCm, yCm: (t.posY / 100) * floor.depthCm, rotation: 0, ...size }, floor, false);
}

export function validateFloor(i: { widthCm: unknown; depthCm: unknown; gridCm: unknown }): { ok: true; floor: Floor } | { ok: false; error: string } {
  const w = Math.round(Number(i.widthCm)), d = Math.round(Number(i.depthCm));
  if (!Number.isFinite(w) || !Number.isFinite(d) || w < ROOM_MIN || w > ROOM_MAX || d < ROOM_MIN || d > ROOM_MAX) return { ok: false, error: `El salón debe medir entre ${ROOM_MIN / 100} y ${ROOM_MAX / 100} m de ancho y de fondo` };
  if (!isGrid(i.gridCm)) return { ok: false, error: "Cuadrícula no válida (10, 25, 50 o 100 cm)" };
  return { ok: true, floor: { widthCm: w, depthCm: d, gridCm: Number(i.gridCm) as Grid } };
}

export function validateLayout(i: { xCm: unknown; yCm: unknown; widthCm: unknown; depthCm: unknown; rotation: unknown }, floor: Floor): { ok: true; layout: Layout } | { ok: false; error: string } {
  const n = (v: unknown) => Math.round(Number(v));
  const l = { xCm: n(i.xCm), yCm: n(i.yCm), widthCm: n(i.widthCm), depthCm: n(i.depthCm), rotation: n(i.rotation) };
  if (Object.values(l).some((v) => !Number.isFinite(v))) return { ok: false, error: "Medidas de la mesa no válidas" };
  if (l.widthCm < SIZE_MIN || l.widthCm > SIZE_MAX || l.depthCm < SIZE_MIN || l.depthCm > SIZE_MAX) return { ok: false, error: `Cada lado de la mesa debe medir entre ${SIZE_MIN} y ${SIZE_MAX} cm` };
  const f = footprint({ ...l, rotation: normRotation(l.rotation) });
  if (f.w > floor.widthCm || f.d > floor.depthCm) return { ok: false, error: "La mesa no cabe en el salón con esas medidas" };
  return { ok: true, layout: place({ ...l, rotation: normRotation(l.rotation) }, floor, false) };
}

/** Texto de escala legible: «1 cuadro = 50 cm · salón 12 × 8 m». */
const meters = (cm: number) => String(cm / 100).replace(".", ",");
export const scaleLabel = (f: Floor) => `1 cuadro = ${f.gridCm} cm · salón ${meters(f.widthCm)} × ${meters(f.depthCm)} m`;

/** ¿Se pisan dos mesas? (por sus huellas, con un pasillo mínimo entre ellas). */
export function overlaps(a: Layout, b: Layout, gapCm = 20) {
  const fa = footprint(a), fb = footprint(b);
  return Math.abs(a.xCm - b.xCm) < (fa.w + fb.w) / 2 + gapCm && Math.abs(a.yCm - b.yCm) < (fa.d + fb.d) / 2 + gapCm;
}

/** Primer hueco libre del salón (recorriendo la cuadrícula de izquierda a derecha y de arriba abajo) para una mesa nueva; si no hay, el centro. */
export function freeSpot(existing: readonly Layout[], size: { widthCm: number; depthCm: number }, floor: Floor): Layout {
  const step = Math.max(floor.gridCm, 50);
  for (let y = size.depthCm / 2 + step; y <= floor.depthCm - size.depthCm / 2; y += step) {
    for (let x = size.widthCm / 2 + step; x <= floor.widthCm - size.widthCm / 2; x += step) {
      const cand = place({ xCm: x, yCm: y, rotation: 0, ...size }, floor);
      if (!existing.some((e) => overlaps(cand, e))) return cand;
    }
  }
  return place({ xCm: floor.widthCm / 2, yCm: floor.depthCm / 2, rotation: 0, ...size }, floor);
}
