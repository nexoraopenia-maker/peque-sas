import { describe, expect, it } from "vitest";
import { clientSchema, waDigits, waLink } from "@/lib/superadmin/client-pure";
import { escapeHtml, inviteEmail, sendEmail, type FetchLike } from "@/lib/email/resend";
import { hashInviteToken } from "@/lib/auth/invite";
import { isValidRuc } from "@/lib/sunat/pure";

const ok = { name: "Peques Feliz", businessType: "ludoteca", ownerName: "Ana Quispe", ownerEmail: "ANA@Example.com ", planId: "p1" };
const ruc = (() => { for (let n = 20000000001; ; n++) if (isValidRuc(String(n))) return String(n); })();

describe("alta de cliente: validación", () => {
  it("acepta lo mínimo y normaliza el correo; la prueba es de 7 días por defecto", () => {
    const r = clientSchema.parse(ok);
    expect(r.ownerEmail).toBe("ana@example.com"); expect(r.trialDays).toBe(7); expect(r.modules).toEqual([]); expect(r.ruc).toBeUndefined();
  });
  it("valida el RUC con dígito verificador", () => {
    expect(clientSchema.safeParse({ ...ok, ruc }).success).toBe(true);
    expect(clientSchema.safeParse({ ...ok, ruc: "20123456789" }).success).toBe(isValidRuc("20123456789"));
    expect(clientSchema.safeParse({ ...ok, ruc: "12345" }).success).toBe(false);
    expect(clientSchema.safeParse({ ...ok, ruc: "2000000000a" }).success).toBe(false);
  });
  it("rechaza datos inválidos con mensajes en español", () => {
    expect(clientSchema.safeParse({ ...ok, name: "ab" }).error?.issues[0]?.message).toMatch(/nombre comercial/);
    expect(clientSchema.safeParse({ ...ok, ownerEmail: "x" }).error?.issues[0]?.message).toMatch(/correo/);
    expect(clientSchema.safeParse({ ...ok, businessType: "otra-cosa" }).success).toBe(false);
    expect(clientSchema.safeParse({ ...ok, trialDays: 0 }).success).toBe(false);
    expect(clientSchema.safeParse({ ...ok, trialDays: 61 }).success).toBe(false);
    expect(clientSchema.safeParse({ ...ok, modules: ["HACK"] }).success).toBe(false);
  });
  it("limpia caracteres de control", () => {
    expect(clientSchema.parse({ ...ok, name: "Peques\n\tFeliz  SAC" }).name).toBe("Peques Feliz SAC");
  });
});

describe("enlace de WhatsApp", () => {
  it("acepta celulares peruanos con o sin prefijo y descarta el resto", () => {
    expect(waDigits("999 888 777")).toBe("51999888777");
    expect(waDigits("+51 999-888-777")).toBe("51999888777");
    expect(waDigits("012345678")).toBeNull(); expect(waDigits("")).toBeNull(); expect(waDigits(undefined)).toBeNull();
  });
  it("codifica el mensaje", () => expect(waLink("51999888777", "Hola & chao")).toBe("https://wa.me/51999888777?text=Hola%20%26%20chao"));
});

describe("invitación y correo", () => {
  it("el hash del token es SHA-256 (64 hex) y determinista", () => {
    expect(hashInviteToken("abc")).toMatch(/^[0-9a-f]{64}$/); expect(hashInviteToken("abc")).toBe(hashInviteToken("abc")); expect(hashInviteToken("abc")).not.toBe(hashInviteToken("abd"));
  });
  it("el correo escapa HTML del nombre", () => {
    const m = inviteEmail({ ownerName: '<script>x</script>', tenantName: "A&B", link: "https://app.test/activate/t", hours: 72 });
    expect(m.html).not.toContain("<script>"); expect(m.html).toContain("A&amp;B"); expect(m.text).toContain("https://app.test/activate/t");
  });
  it("escapeHtml", () => expect(escapeHtml(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;"));
});

describe("Resend (con fetch simulado)", () => {
  const mail = { to: "a@b.test", subject: "s", text: "t", html: "<p>t</p>", idempotencyKey: "k1" };
  const withEnv = async (vars: Record<string, string | undefined>, fn: () => Promise<void>) => {
    const old = { k: process.env.RESEND_API_KEY, f: process.env.EMAIL_FROM };
    for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    try { await fn(); } finally { if (old.k === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = old.k; if (old.f === undefined) delete process.env.EMAIL_FROM; else process.env.EMAIL_FROM = old.f; }
  };
  it("sin configuración devuelve NOT_CONFIGURED y no llama a la red", async () => {
    await withEnv({ RESEND_API_KEY: undefined, EMAIL_FROM: undefined }, async () => {
      let called = false; const f: FetchLike = async () => { called = true; return { ok: true, status: 200, json: async () => ({}) }; };
      expect(await sendEmail(mail, f)).toEqual({ ok: false, reason: "NOT_CONFIGURED" }); expect(called).toBe(false);
    });
  });
  it("envía a la API de Resend con Bearer, idempotencia y remitente", async () => {
    await withEnv({ RESEND_API_KEY: "re_test", EMAIL_FROM: "Peques <no@x.test>" }, async () => {
      let seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> } | null = null;
      const f: FetchLike = async (url, init) => { seen = { url, headers: init.headers, body: JSON.parse(init.body) }; return { ok: true, status: 200, json: async () => ({ id: "1" }) }; };
      expect(await sendEmail(mail, f)).toEqual({ ok: true });
      expect(seen!.url).toBe("https://api.resend.com/emails"); expect(seen!.headers.Authorization).toBe("Bearer re_test"); expect(seen!.headers["Idempotency-Key"]).toBe("k1");
      expect(seen!.body).toMatchObject({ from: "Peques <no@x.test>", to: ["a@b.test"], subject: "s" });
    });
  });
  it("un error HTTP o de red devuelve FAILED sin lanzar ni filtrar la clave", async () => {
    await withEnv({ RESEND_API_KEY: "re_secret_key", EMAIL_FROM: "x@x.test" }, async () => {
      const bad: FetchLike = async () => ({ ok: false, status: 403, json: async () => ({ message: "domain not verified" }) });
      const r1 = await sendEmail(mail, bad); expect(r1).toMatchObject({ ok: false, reason: "FAILED" }); expect(JSON.stringify(r1)).not.toContain("re_secret_key"); expect(JSON.stringify(r1)).toContain("403");
      const boom: FetchLike = async () => { throw new TypeError("fetch failed"); };
      expect(await sendEmail(mail, boom)).toMatchObject({ ok: false, reason: "FAILED" });
    });
  });
});
