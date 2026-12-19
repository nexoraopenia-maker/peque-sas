import { describe, expect, it } from "vitest";
import { buildDrafts, checkRows, draftsFromAi, finalize, guessMapping, nameKey, parseAvailable, parsePrice, retiredBy, type DraftRow, type ExistingIndex } from "@/lib/menu/import-pure";

const row = (p: Partial<DraftRow>): DraftRow => ({ key: Math.random().toString(36), name: "Lomo saltado", category: "Platos", price: "25.00", description: "", available: true, ...p });
const none: ExistingIndex = new Map();

describe("parsePrice", () => {
  it.each([
    ["12.50", 1250], ["12,5", 1250], ["S/ 12.50", 1250], ["S/.12", 1200], ["s/12,90", 1290], ["12 soles", 1200], ["PEN 8", 800], ["1,200.50", 120050], ["1.200,50", 120050], [" 7 ", 700], [12.5, 1250], [3, 300], [0.1 + 0.2, 30],
  ])("%s → %i céntimos", (raw, cents) => expect(parsePrice(raw)).toEqual({ ok: true, cents }));
  it.each([["", "Falta el precio"], ["0", "mayor que 0"], ["-5", "negativo"], ["12.345", "2 decimales"], ["doce", "inválido"], ["12.5.3", "inválido"], ["10000", "demasiado alto"], ["$12", "inválido"]])("rechaza «%s»", (raw, msg) => {
    const r = parsePrice(raw); expect(r.ok).toBe(false); if (!r.ok) expect(r.error).toMatch(new RegExp(msg, "i"));
  });
  it("número de Excel con más de 2 decimales se rechaza", () => expect(parsePrice(12.345).ok).toBe(false));
});

describe("parseAvailable", () => {
  it.each([["", true], ["Sí", true], ["si", true], ["X", true], ["1", true], ["No", false], ["agotado", false], ["NO DISPONIBLE", false], ["0", false], ["quizás", null]])("%s → %s", (raw, v) => expect(parseAvailable(raw)).toBe(v));
});

describe("guessMapping", () => {
  it("reconoce la plantilla", () => {
    const g = guessMapping([["Nombre", "Categoría", "Precio", "Descripción", "Disponible"]]);
    expect(g).toEqual({ hasHeader: true, mapping: { name: 0, category: 1, price: 2, description: 3, available: 4 } });
  });
  it("reconoce títulos propios en otro orden y con adornos", () => {
    const g = guessMapping([["Precio (S/)", "PRODUCTO", "Sección", "Detalle"]]);
    expect(g.mapping).toEqual({ name: 1, category: 2, price: 0, description: 3, available: -1 });
  });
  it("sin títulos: el precio por contenido y el nombre la primera columna de texto", () => {
    const g = guessMapping([["Lomo saltado", "25"], ["Ají de gallina", "S/ 20"], ["Chicha", "5.5"]]);
    expect(g.hasHeader).toBe(false);
    expect(g.mapping.price).toBe(1); expect(g.mapping.name).toBe(0);
  });
});

describe("buildDrafts", () => {
  it("filas de sección dan la categoría a las siguientes; el precio se normaliza", () => {
    const t = [["Nombre", "Precio"], ["BEBIDAS", ""], ["Chicha morada", "S/ 5"], ["Limonada", "6,5"], ["POSTRES", ""], ["Flan", "8"]];
    const g = guessMapping(t);
    const d = buildDrafts(t, g.mapping, g.hasHeader);
    expect(d.map((r) => [r.name, r.category, r.price])).toEqual([["Chicha morada", "BEBIDAS", "5.00"], ["Limonada", "BEBIDAS", "6.50"], ["Flan", "POSTRES", "8.00"]]);
  });
  it("conserva el precio inválido como texto para corregirlo y avisa de Disponible ilegible", () => {
    const t = [["Nombre", "Precio", "Disponible"], ["Café", "gratis", "tal vez"]];
    const g = guessMapping(t);
    const [r] = buildDrafts(t, g.mapping, g.hasHeader);
    expect(r!.price).toBe("gratis"); expect(r!.available).toBe(true); expect(r!.note).toMatch(/no se entiende/);
  });
});

describe("checkRows / finalize", () => {
  it("marca precio inválido y duplicados (sin tildes ni mayúsculas)", () => {
    const c = checkRows([row({ name: "Café" }), row({ name: "CAFE ", price: "abc" }), row({ name: "Té", price: "0" })], none);
    expect(c[0]!.errors).toEqual([]);
    expect(c[1]!.errors.join()).toMatch(/Precio inválido.*Duplicado|Duplicado/);
    expect(c[1]!.errors.some((e) => /Duplicado: «CAFE» ya está en la fila 1/.test(e))).toBe(true);
    expect(c[2]!.errors).toContain("El precio debe ser mayor que 0");
    expect(c.map((x) => x.status)).toEqual(["new", "blocked", "blocked"]);
  });
  it("distingue nuevo / actualiza / choque con un insumo", () => {
    const ex: ExistingIndex = new Map([[nameKey("Lomo Saltado"), "carta"], [nameKey("Leche"), "other"]]);
    const c = checkRows([row({}), row({ name: "Leche" }), row({ name: "Pisco sour" })], ex);
    expect(c.map((x) => x.status)).toEqual(["update", "blocked", "new"]);
  });
  it("finalize rechaza si hay errores y limpia si no", () => {
    expect(finalize([row({ price: "x" })], none)).toEqual({ ok: false, error: expect.stringMatching(/^Fila 1:/) });
    const f = finalize([row({ name: "  Ceviche   mixto ", category: " ", price: "S/ 30", description: "" })], none);
    expect(f).toEqual({ ok: true, rows: [{ name: "Ceviche mixto", key: "ceviche mixto", category: null, priceCents: 3000, description: null, available: true }] });
    expect(finalize([], none).ok).toBe(false);
  });
  it("nombre demasiado largo y sin nombre", () => {
    const c = checkRows([row({ name: "x".repeat(81) }), row({ name: "  " })], none);
    expect(c[0]!.errors[0]).toMatch(/largo/); expect(c[1]!.errors[0]).toBe("Falta el nombre");
  });
});

describe("IA y reemplazo", () => {
  it("draftsFromAi: precio nulo queda vacío (error «Falta el precio»)", () => {
    const d = draftsFromAi([{ category: "Bebidas", name: "Inca Kola", price: 4, description: null }, { category: null, name: "Pie de limón", price: null, description: "porción" }]);
    expect(d.map((r) => r.price)).toEqual(["4.00", ""]);
    expect(checkRows(d, none)[1]!.errors).toContain("Falta el precio");
  });
  it("retiredBy: solo lo publicado que no viene en la lista", () => {
    expect(retiredBy(["cafe", "te", "flan"], [{ name: "Café" }, { name: "FLAN" }])).toEqual(["te"]);
  });
});
