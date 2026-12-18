import * as THREE from "three";
import { presetOf } from "@/lib/menu/presets";

/**
 * Modelos 3D de los ingredientes de hamburguesa y pizza, hechos para PequesSaaS con geometría paramétrica sencilla (cilindros, esferas aplastadas, toros) y el color de cada
 * preset. Son representaciones esquemáticas de la composición, NO fotografías ni escaneos. Convención: una capa de hamburguesa apoya en y = 0 y tiene radio ≈ 1; la masa de pizza
 * tiene radio 1.3 y las piezas van centradas en el origen (la posición la pone `stage-3d.tsx`).
 */
const rand = (seed: number) => () => { seed = (Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x9e3779b9) >>> 0; return (seed >>> 8) / 16777216; };
const mat = (color: THREE.ColorRepresentation, roughness = 0.75, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, ...extra });
const mesh = (g: THREE.BufferGeometry, m: THREE.Material, y = 0) => { const o = new THREE.Mesh(g, m); o.position.y = y; o.castShadow = o.receiveShadow = true; return o; };
const group = (...c: THREE.Object3D[]) => { const g = new THREE.Group(); g.add(...c); return g; };
const disc = (r: number, h: number, color: THREE.ColorRepresentation, rough = 0.8, seg = 40) => mesh(new THREE.CylinderGeometry(r, r, h, seg), mat(color, rough), h / 2);
const flatTorus = (r: number, tube: number, color: THREE.ColorRepresentation, y: number) => { const t = mesh(new THREE.TorusGeometry(r, tube, 12, 40), mat(color, 0.6), y); t.rotation.x = Math.PI / 2; return t; };
const colorOf = (key: string, fallback: string) => presetOf(key)?.color ?? fallback;

const BUN = { "bun-brioche": "#d9952f", "bun-sesame": "#d4a04a", "bun-integral": "#8b5a2b" } as Record<string, string>;
function bunTop(key: string) {
  const dome = mesh(new THREE.SphereGeometry(1, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2), mat(BUN[key] ?? "#d9952f", 0.55));
  dome.scale.set(1, 0.55, 1);
  const g = group(dome);
  if (key === "bun-sesame") {
    const next = rand(7), seedMat = mat("#f6e7b8", 0.5);
    for (let i = 0; i < 26; i++) {
      const a = next() * Math.PI * 2, phi = next() * 0.95;
      const s = mesh(new THREE.SphereGeometry(0.035, 8, 6), seedMat);
      s.scale.set(1.6, 0.7, 1);
      s.position.set(Math.sin(phi) * Math.cos(a), Math.cos(phi) * 0.55 + 0.01, Math.sin(phi) * Math.sin(a));
      s.rotation.y = a; g.add(s);
    }
  }
  return g;
}
const bunBottom = (key: string) => group(mesh(new THREE.LatheGeometry([[0, 0], [0.92, 0], [1, 0.05], [0.97, 0.2], [0, 0.2]].map(([x, y]) => new THREE.Vector2(x!, y!)), 40), mat(BUN[key] ?? "#d9952f", 0.6)));

function patty(color: string, rough: number, h: number) {
  const o = disc(0.95, h, color, rough); o.scale.set(1, 1, 1);
  const next = rand(3), g = group(o);
  for (let i = 0; i < 14; i++) { const a = next() * Math.PI * 2, r = Math.sqrt(next()) * 0.8; const b = mesh(new THREE.SphereGeometry(0.06, 8, 6), mat(color, 0.95)); b.position.set(Math.cos(a) * r, h, Math.sin(a) * r); b.scale.y = 0.4; g.add(b); }
  return g;
}
function cheeseSlice(color: string) { const s = mesh(new THREE.BoxGeometry(1.75, 0.04, 1.75), mat(color, 0.35), 0.02); s.rotation.y = Math.PI / 4; return group(s); }
function bacon() { const g = new THREE.Group(); for (let i = 0; i < 3; i++) { const s = mesh(new THREE.BoxGeometry(1.5, 0.035, 0.22), mat(i % 2 ? "#b5483a" : "#8f2f26", 0.5), 0.03 + i * 0.012); s.rotation.y = (i - 1) * 0.5; s.position.z = (i - 1) * 0.25; g.add(s); } return g; }
function lettuce() { const g = group(disc(0.9, 0.03, "#6fbf4a", 0.6)); const t = flatTorus(0.95, 0.05, "#58a83a", 0.05); t.scale.set(1, 1, 1); g.add(t, flatTorus(0.78, 0.04, "#7ccf55", 0.06)); return g; }
const tomato = () => group(disc(0.85, 0.09, "#d63a2a", 0.45), flatTorus(0.85, 0.045, "#b52a1e", 0.05));
const onionRings = () => group(flatTorus(0.8, 0.03, "#ead9f0", 0.04), flatTorus(0.55, 0.03, "#d9b9e6", 0.04), flatTorus(0.3, 0.03, "#ead9f0", 0.04));
const pickles = () => { const g = new THREE.Group(), p = [[0, 0.45], [0.4, -0.3], [-0.45, -0.25]]; for (const [x, z] of p) { const d = disc(0.28, 0.05, "#5b8a2e", 0.4); d.position.set(x!, 0, z!); g.add(d); } return g; };
function egg() { const white = mesh(new THREE.CylinderGeometry(0.85, 0.8, 0.05, 32), mat("#fbfaf2", 0.35), 0.025); const yolk = mesh(new THREE.SphereGeometry(0.28, 20, 12), mat("#f2b51c", 0.3), 0.06); yolk.scale.y = 0.55; return group(white, yolk); }
const sauceDisc = (color: string) => group(disc(0.9, 0.02, color, 0.25));

/** Pizza: masa con borde, salsa, queso y piezas. */
function dough(key: string) {
  const thick = key === "dough-thick", thin = key === "dough-thin", h = thick ? 0.16 : thin ? 0.07 : 0.11;
  const g = group(disc(1.3, h, "#e3b768", 0.85, 56));
  const rim = mesh(new THREE.TorusGeometry(1.25, thick ? 0.12 : thin ? 0.05 : 0.085, 14, 56), mat("#dba755", 0.8), h);
  rim.rotation.x = Math.PI / 2; g.add(rim);
  return g;
}
const pizzaSauce = (color: string) => group(disc(1.18, 0.02, color, 0.3, 56), disc(1.18, 0.01, color, 0.3, 56));
function melted(extra: boolean) {
  const g = group(disc(1.14, 0.03, extra ? "#f9dc7a" : "#f6e4a0", 0.4, 56)), next = rand(extra ? 11 : 5);
  for (let i = 0; i < (extra ? 46 : 28); i++) { const a = next() * Math.PI * 2, r = Math.sqrt(next()) * 1.05, b = mesh(new THREE.SphereGeometry(0.1 + next() * 0.07, 10, 8), mat(extra ? "#f4cf56" : "#f1db8a", 0.4)); b.scale.y = 0.25; b.position.set(Math.cos(a) * r, 0.03, Math.sin(a) * r); g.add(b); }
  return g;
}
const slice = (color: string, r: number) => group(disc(r, 0.03, color, 0.5, 20));
function mushroom() { const cap = mesh(new THREE.SphereGeometry(0.2, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat("#d9c7a8", 0.6), 0.03); cap.scale.y = 0.6; const stem = disc(0.07, 0.05, "#efe3cc", 0.7, 10); return group(stem, cap); }
const olive = () => group(flatTorus(0.12, 0.05, "#2a2a1e", 0.05));
const pepperStrip = () => { const s = mesh(new THREE.BoxGeometry(0.5, 0.04, 0.09), mat("#3f9d3a", 0.4), 0.03); s.rotation.y = 0.5; return group(s); };
function basil() { const l = mesh(new THREE.SphereGeometry(0.16, 12, 8), mat("#2f8f3a", 0.5), 0.03); l.scale.set(1.3, 0.12, 0.8); return group(l); }
const bits = () => { const g = new THREE.Group(), n = rand(2); for (let i = 0; i < 3; i++) { const b = mesh(new THREE.BoxGeometry(0.14, 0.03, 0.06), mat("#a5382d", 0.5), 0.03); b.position.set((n() - 0.5) * 0.3, 0, (n() - 0.5) * 0.3); b.rotation.y = n() * 3; g.add(b); } return g; };

/** Modelo de un ingrediente por su llave de preset (null si no tiene modelo 3D: queda solo en la vista 2.5D). */
export function buildModel(key: string, variant?: "top" | "bottom"): THREE.Group | null {
  if (!presetOf(key)) return null;
  if (key.startsWith("bun-")) return variant === "bottom" ? bunBottom(key) : bunTop(key);
  if (key.startsWith("dough-")) return dough(key);
  switch (key) {
    case "beef": return patty("#5a3321", 0.9, 0.25);
    case "crispy-chicken": return patty("#c98a3a", 0.8, 0.28);
    case "grilled-chicken": return patty("#b88a5e", 0.7, 0.2);
    case "cheddar": return cheeseSlice("#f2a81d");
    case "swiss": return cheeseSlice("#f4d683");
    case "bacon": return bacon();
    case "lettuce": return lettuce();
    case "tomato": return tomato();
    case "onion": return onionRings();
    case "caramelized-onion": return group(disc(0.8, 0.06, "#8a5a1f", 0.5));
    case "pickles": return pickles();
    case "egg": return egg();
    case "avocado": return group(disc(0.85, 0.08, "#9bc46a", 0.5));
    case "sauce-mayo": case "sauce-ketchup": case "sauce-bbq": case "sauce-special": return sauceDisc(colorOf(key, "#f7ecc4"));
    case "pizza-sauce-tomato": case "pizza-sauce-bbq": case "pizza-sauce-white": return pizzaSauce(key === "pizza-sauce-tomato" ? "#c0321a" : key === "pizza-sauce-bbq" ? "#5c210c" : "#f1e6c8");
    case "pizza-mozzarella": return melted(false);
    case "pizza-extra-cheese": return melted(true);
    case "pepperoni": return slice("#b5281c", 0.2);
    case "ham": return slice("#e59aa0", 0.18);
    case "mushroom": return mushroom();
    case "olive": return olive();
    case "pizza-onion": return group(flatTorus(0.14, 0.02, "#ead9f0", 0.04));
    case "pepper": return pepperStrip();
    case "basil": return basil();
    case "pizza-bacon": return bits();
    case "pizza-tomato": return slice("#d63a2a", 0.17);
    default: return null;
  }
}
