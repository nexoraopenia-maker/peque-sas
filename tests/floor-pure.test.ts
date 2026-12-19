import { describe, expect, it } from "vitest";
import { DEFAULT_FLOOR, footprint, layoutFromPercent, normRotation, place, scaleLabel, snap, toPercent, validateFloor, validateLayout } from "@/lib/pos/floor-pure";

describe("plano del salón (puro)", () => {
  it("ajuste a la cuadrícula y rotación normalizada", () => {
    expect(snap(137, 50)).toBe(150); expect(snap(124, 50)).toBe(100); expect(snap(12, 25)).toBe(0); expect(snap(13, 25)).toBe(25);
    expect(normRotation(370)).toBe(10); expect(normRotation(-15)).toBe(345); expect(normRotation(52, 15)).toBe(45); expect(normRotation(359, 15)).toBe(0);
  });

  it("la huella de una mesa rotada 90° intercambia ancho y fondo; a 45° crece", () => {
    expect(footprint({ widthCm: 160, depthCm: 80, rotation: 90 })).toEqual({ w: expect.closeTo(80, 5), d: expect.closeTo(160, 5) });
    const f = footprint({ widthCm: 100, depthCm: 100, rotation: 45 }); expect(f.w).toBeCloseTo(141.42, 1);
  });

  it("place: ajusta a la cuadrícula y NUNCA deja la mesa fuera del salón (con su huella rotada)", () => {
    const floor = DEFAULT_FLOOR;                                                    // 1200 × 800, cuadrícula 50
    expect(place({ xCm: 137, yCm: 412, widthCm: 80, depthCm: 80, rotation: 0 }, floor)).toMatchObject({ xCm: 150, yCm: 400 });
    expect(place({ xCm: -500, yCm: 99999, widthCm: 80, depthCm: 80, rotation: 0 }, floor)).toMatchObject({ xCm: 40, yCm: 760 });
    const rot = place({ xCm: 1200, yCm: 0, widthCm: 160, depthCm: 80, rotation: 90 }, floor);   // girada: ocupa 80 de ancho y 160 de fondo
    expect(rot.xCm).toBe(1160); expect(rot.yCm).toBe(80);
  });

  it("toPercent y layoutFromPercent: compatibles con posX/posY (0–100 %) de antes de la 0035", () => {
    expect(toPercent({ xCm: 600, yCm: 400 }, DEFAULT_FLOOR)).toEqual({ posX: 50, posY: 50 });
    expect(toPercent({ xCm: 1200, yCm: 0 }, DEFAULT_FLOOR)).toEqual({ posX: 100, posY: 0 });
    expect(layoutFromPercent({ posX: 50, posY: 50, shape: "RECT" }, DEFAULT_FLOOR)).toEqual({ xCm: 600, yCm: 400, widthCm: 160, depthCm: 80, rotation: 0 });
    expect(layoutFromPercent({ posX: 0, posY: 100, shape: "ROUND" }, DEFAULT_FLOOR)).toMatchObject({ xCm: 45, yCm: 755 });   // nunca medio fuera del salón
    expect(layoutFromPercent({ posX: 10, posY: 10, shape: "RARA" }, DEFAULT_FLOOR)).toMatchObject({ widthCm: 80, depthCm: 80 });
  });

  it("validación del salón y de la mesa", () => {
    expect(validateFloor({ widthCm: 1500, depthCm: 900, gridCm: 25 })).toEqual({ ok: true, floor: { widthCm: 1500, depthCm: 900, gridCm: 25 } });
    expect(validateFloor({ widthCm: 100, depthCm: 900, gridCm: 25 }).ok).toBe(false);
    expect(validateFloor({ widthCm: 1500, depthCm: 900, gridCm: 30 }).ok).toBe(false);
    expect(validateLayout({ xCm: 300, yCm: 300, widthCm: 20, depthCm: 80, rotation: 0 }, DEFAULT_FLOOR).ok).toBe(false);
    expect(validateLayout({ xCm: 300, yCm: 300, widthCm: 600, depthCm: 600, rotation: 45 }, { widthCm: 800, depthCm: 800, gridCm: 50 }).ok).toBe(false);   // girada no cabe
    expect(validateLayout({ xCm: "a", yCm: 1, widthCm: 80, depthCm: 80, rotation: 0 }, DEFAULT_FLOOR).ok).toBe(false);
    const v = validateLayout({ xCm: 5000, yCm: 300, widthCm: 80, depthCm: 80, rotation: 375 }, DEFAULT_FLOOR);
    expect(v).toEqual({ ok: true, layout: { xCm: 1151, yCm: 300, widthCm: 80, depthCm: 80, rotation: 15 } });   // girada 15°: su huella mide ~98 cm
  });

  it("escala legible", () => { expect(scaleLabel({ widthCm: 1250, depthCm: 800, gridCm: 50 })).toBe("1 cuadro = 50 cm · salón 12,5 × 8 m"); });
});

import { freeSpot, overlaps } from "@/lib/pos/floor-pure";
describe("mesas nuevas: primer hueco libre", () => {
  const floor = { widthCm: 600, depthCm: 400, gridCm: 50 as const };
  it("la primera va arriba a la izquierda (con un cuadro de margen) y la siguiente no la pisa", () => {
    const a = freeSpot([], { widthCm: 80, depthCm: 80 }, floor);
    expect(a).toMatchObject({ xCm: 100, yCm: 100 });
    const b = freeSpot([a], { widthCm: 80, depthCm: 80 }, floor);
    expect(overlaps(a, b)).toBe(false); expect(b.yCm).toBe(100);
  });
  it("con el salón lleno, cae en el centro (nunca falla)", () => {
    const full = Array.from({ length: 40 }, (_, i) => ({ xCm: (i % 8) * 80 + 40, yCm: Math.floor(i / 8) * 80 + 40, widthCm: 80, depthCm: 80, rotation: 0 }));
    expect(freeSpot(full, { widthCm: 80, depthCm: 80 }, floor)).toMatchObject({ xCm: 300, yCm: 200 });
  });
});
