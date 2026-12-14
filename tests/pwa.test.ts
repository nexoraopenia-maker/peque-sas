import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";
import manifest from "@/app/manifest";

/** Lee el ancho y alto de un PNG (cabecera IHDR) sin dependencias. */
function pngSize(path: string) {
  const b = readFileSync(path);
  expect(b.subarray(0, 8).toString("hex"), `${path} no es un PNG`).toBe("89504e470d0a1a0a");
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

describe("PWA: manifiesto e íconos", () => {
  const m = manifest();
  it("es instalable: nombre, pantalla completa, inicio y alcance", () => {
    expect(m).toMatchObject({ name: "PequesSaaS", display: "standalone", start_url: "/dashboard", scope: "/", lang: "es-PE" });
    expect(m.shortcuts?.map((s) => s.url)).toEqual(["/playground/live", "/reservations", "/families"]);
  });
  it("tiene íconos PNG reales de 192 y 512, uno maskable, y los archivos existen con el tamaño declarado", () => {
    const icons = m.icons ?? [];
    for (const want of [{ size: "192x192", purpose: "any" }, { size: "512x512", purpose: "any" }, { size: "512x512", purpose: "maskable" }]) {
      const i = icons.find((x) => x.sizes === want.size && x.purpose === want.purpose && x.type === "image/png");
      expect(i, `falta ${want.size} ${want.purpose}`).toBeTruthy();
      expect(existsSync(`public${i!.src}`)).toBe(true);
      const { w, h } = pngSize(`public${i!.src}`);
      expect(`${w}x${h}`).toBe(want.size);
    }
    expect(pngSize("public/icons/apple-touch-icon.png")).toEqual({ w: 180, h: 180 });
  });
  it("la página sin conexión es autosuficiente: sin recursos externos y en español", () => {
    const html = readFileSync("public/offline.html", "utf8");
    expect(html).toContain('lang="es"');
    expect(html).not.toMatch(/(src|href)\s*=\s*["']https?:/i);
    expect(html).toMatch(/no se guarda en este dispositivo/);
  });
});

// ---- El service worker se ejecuta aquí en un entorno simulado para comprobar QUÉ guarda y qué no ----
type Listener = (e: unknown) => void;
function loadSW(origin = "https://app.example.test") {
  const listeners: Record<string, Listener> = {};
  const store = new Map<string, Map<string, Response>>();
  const cacheOf = (name: string) => { if (!store.has(name)) store.set(name, new Map()); return store.get(name)!; };
  const key = (r: Request | string) => (typeof r === "string" ? r : r.url);
  const caches = {
    open: async (name: string) => { const c = cacheOf(name); return { addAll: async (urls: string[]) => { for (const u of urls) c.set(new URL(u, origin).href, new Response("precache")); }, put: async (r: Request, res: Response) => { c.set(key(r), res); }, keys: async () => [...c.keys()].map((u) => new Request(u)), delete: async (r: Request) => c.delete(key(r)) }; },
    match: async (r: Request | string) => { for (const c of store.values()) { const hit = c.get(key(r) as string) ?? c.get(new URL(key(r), origin).href); if (hit) return hit.clone(); } return undefined; },
    keys: async () => [...store.keys()], delete: async (n: string) => store.delete(n),
  };
  const network: { calls: string[]; fail: boolean } = { calls: [], fail: false };
  const fetchImpl = async (r: Request) => { network.calls.push(r.url); if (network.fail) throw new TypeError("offline"); const res = new Response("net:" + r.url, { status: 200 }); Object.defineProperty(res, "type", { value: "basic" }); return res; };
  const self = { location: { origin }, addEventListener: (t: string, f: Listener) => { listeners[t] = f; }, skipWaiting: async () => undefined, clients: { claim: async () => undefined } };
  vm.runInNewContext(readFileSync("public/sw.js", "utf8"), { self, caches, fetch: fetchImpl, URL, Promise, Response, Request, console });
  const fire = async (type: string, init: Record<string, unknown> = {}) => {
    const waits: Promise<unknown>[] = []; let responded: Promise<Response> | undefined;
    listeners[type]!({ ...init, waitUntil: (p: Promise<unknown>) => waits.push(p), respondWith: (p: Promise<Response>) => { responded = p; } });
    await Promise.all(waits);
    return responded ? await responded : undefined;
  };
  // Node no admite crear un Request con mode «navigate»: el worker solo lee method, url y mode, así que se usa un objeto equivalente
  const req = (path: string, init: RequestInit & { mode?: string } = {}) => (init.mode === "navigate" ? { url: new URL(path, origin).href, method: "GET", mode: "navigate" } as unknown as Request : new Request(new URL(path, origin), init));
  return { fire, req, store, network, origin };
}

describe("PWA: service worker (privacidad: no guarda datos de menores)", () => {
  it("al instalarse solo guarda la página sin conexión y los íconos", async () => {
    const sw = loadSW();
    await sw.fire("install");
    const keys = [...sw.store.get("pq-static-v1")!.keys()].map((u) => new URL(u).pathname).sort();
    expect(keys).toEqual(["/icons/icon-192.png", "/icons/icon-512.png", "/offline.html"]);
  });
  it("las páginas, la API y las acciones NUNCA se guardan: con red van a la red y sin red solo se muestra la página sin conexión", async () => {
    const sw = loadSW(); await sw.fire("install");
    const before = [...sw.store.get("pq-static-v1")!.keys()].length;
    for (const path of ["/dashboard", "/families", "/playground/live", "/parent-portal", "/reservations/abc"]) {
      const res = await sw.fire("fetch", { request: sw.req(path, { mode: "navigate" }) });
      expect(await res!.text()).toBe(`net:${sw.origin}${path}`);
    }
    expect([...sw.store.get("pq-static-v1")!.keys()].length).toBe(before);                 // nada nuevo en la caché
    sw.network.fail = true;
    const off = await sw.fire("fetch", { request: sw.req("/families", { mode: "navigate" }) });
    expect(await off!.text()).toBe("precache");                                              // solo la página sin conexión, jamás una copia de /families
    // lo que no es navegación ni recurso estático (datos, API, fetch del cliente) ni siquiera se intercepta
    for (const path of ["/api/health", "/families?q=ana", "/api/webhooks/whatsapp"]) expect(await sw.fire("fetch", { request: sw.req(path) })).toBeUndefined();
  });
  it("solo intercepta GET del mismo origen: POST (acciones de formulario) y otros dominios pasan directo", async () => {
    const sw = loadSW(); await sw.fire("install");
    expect(await sw.fire("fetch", { request: sw.req("/families", { method: "POST", body: "x" }) })).toBeUndefined();
    expect(await sw.fire("fetch", { request: new Request("https://otro-dominio.test/_next/static/x.js") })).toBeUndefined();
    expect(await sw.fire("fetch", { request: sw.req("/dashboard", { method: "DELETE" }) })).toBeUndefined();
  });
  it("los recursos estáticos inmutables se sirven de la caché la segunda vez", async () => {
    const sw = loadSW(); await sw.fire("install");
    const url = "/_next/static/chunks/app-abc123.js";
    expect(await (await sw.fire("fetch", { request: sw.req(url) }))!.text()).toBe(`net:${sw.origin}${url}`);
    sw.network.calls.length = 0;
    expect(await (await sw.fire("fetch", { request: sw.req(url) }))!.text()).toBe(`net:${sw.origin}${url}`);   // copia guardada
    expect(sw.network.calls).toHaveLength(0);                                                                   // ya no fue a la red
    sw.network.fail = true;
    expect((await sw.fire("fetch", { request: sw.req(url) }))!.ok).toBe(true);                                  // y funciona sin conexión
  });
  it("al activarse borra cachés de versiones anteriores de la app (y solo las suyas)", async () => {
    const sw = loadSW(); await sw.fire("install");
    sw.store.set("pq-static-v0", new Map()); sw.store.set("otra-app", new Map());
    await sw.fire("activate");
    expect([...sw.store.keys()].sort()).toEqual(["otra-app", "pq-static-v1"]);
  });
  it("no hay forma de guardar páginas: el código solo hace cache.put para rutas estáticas", () => {
    const src = readFileSync("public/sw.js", "utf8");
    expect((src.match(/\.put\(/g) ?? []).length).toBe(1);
    expect(src).toMatch(/isStatic\(url\)/);
    expect(src).not.toMatch(/localStorage|indexedDB|IndexedDB/);
  });
});
