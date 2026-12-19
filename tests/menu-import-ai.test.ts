import { describe, expect, it } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { interpret, readMenuPhoto, type MenuVision, type VisionReply } from "@/lib/menu/import-ai";

const reply = (body: unknown, stopReason = "end_turn"): VisionReply => ({ text: typeof body === "string" ? body : JSON.stringify(body), stopReason, inputTokens: 1500, outputTokens: 400, model: "claude-opus-5-5" });
const img = { data: "AAAA", mime: "image/jpeg" as const };
const item = (name: string, price: number | null, category: string | null = "Bebidas") => ({ category, name, price, description: null });

describe("interpret (respuesta de la IA)", () => {
  it("carta legible", () => {
    const r = interpret(reply({ quality: "ok", note: "", items: [item("Chicha morada", 5), item(" Café ", 6.5, null), item("  ", 3)] }));
    expect(r).toMatchObject({ ok: true, warning: null, items: [{ name: "Chicha morada", price: 5, category: "Bebidas" }, { name: "Café", price: 6.5, category: null }] });
  });
  it("lectura parcial y precios faltantes → aviso, no error", () => {
    const r = interpret(reply({ quality: "partial", note: "La parte inferior está cortada", items: [item("Flan", 8), item("Torta", null)] }));
    expect(r.ok).toBe(true); if (r.ok) expect(r.warning).toMatch(/cortada.*1 producto\(s\) sin precio/);
  });
  it.each([
    [{ quality: "blurry", note: "", items: [] }, "UNREADABLE", /borrosa/],
    [{ quality: "blurry", note: "", items: [item("x", 1)] }, "UNREADABLE", /borrosa/],
    [{ quality: "not_a_menu", note: "", items: [] }, "NO_MENU", /No se detectó una carta/],
    [{ quality: "ok", note: "", items: [item("A", null), item("B", null)] }, "NO_PRICES", /ningún precio/],
  ])("errores claros %#", (body, code, msg) => {
    const r = interpret(reply(body));
    expect(r).toMatchObject({ ok: false, code }); if (!r.ok) expect(r.error).toMatch(msg);
  });
  it("rechazo, corte por longitud y JSON roto", () => {
    expect(interpret(reply("", "refusal"))).toMatchObject({ ok: false, code: "REFUSED" });
    expect(interpret(reply("{\"quality\":", "max_tokens"))).toMatchObject({ ok: false, code: "TRUNCATED" });
    expect(interpret(reply("no es json"))).toMatchObject({ ok: false, code: "API" });
    expect(interpret(reply({ quality: "ok", items: "x" }))).toMatchObject({ ok: false, code: "API" });
  });
});

describe("readMenuPhoto", () => {
  it("sin clave: no llama a nada y lo dice", async () => expect(await readMenuPhoto(img, null)).toMatchObject({ ok: false, code: "NO_KEY", usage: null }));
  it("errores de la API se traducen (sin exponer detalles)", async () => {
    const failing = (e: unknown): MenuVision => ({ read: async () => { throw e; } });
    const headers = new Headers();
    expect(await readMenuPhoto(img, failing(new Anthropic.RateLimitError(429, undefined, "rate", headers)))).toMatchObject({ ok: false, code: "BUSY" });
    expect(await readMenuPhoto(img, failing(new Anthropic.BadRequestError(400, undefined, "bad", headers)))).toMatchObject({ ok: false, code: "UNREADABLE" });
    expect(await readMenuPhoto(img, failing(new Error("red")))).toMatchObject({ ok: false, code: "API" });
  });
  it("pasa la imagen tal cual y devuelve los productos", async () => {
    let seen: unknown = null;
    const ok: MenuVision = { read: async (i) => { seen = i; return reply({ quality: "ok", note: "", items: [item("Té", 3)] }); } };
    expect(await readMenuPhoto(img, ok)).toMatchObject({ ok: true, items: [{ name: "Té", price: 3 }] });
    expect(seen).toEqual(img);
  });
});
