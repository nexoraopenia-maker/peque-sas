import { describe, expect, it } from "vitest";
import { amzDateOf, authorization, awsEncode, sha256Hex } from "@/lib/storage/sigv4";
import { MAX_IMAGE_BYTES, detectImage, keyBelongsTo, productImageKey, validateImage } from "@/lib/storage/image";
import { MemoryStorage, S3Storage } from "@/lib/storage/s3";

const AK = "AKIAIOSFODNN7EXAMPLE", SK = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";

describe("firma SigV4: ejemplos publicados en la documentación de AWS S3", () => {
  it("GET Object con cabecera Range (ejemplo «GET Object»)", () => {
    const r = authorization({
      method: "GET", url: new URL("https://examplebucket.s3.amazonaws.com/test.txt"), region: "us-east-1", accessKeyId: AK, secretAccessKey: SK, amzDate: "20130524T000000Z",
      headers: { host: "examplebucket.s3.amazonaws.com", range: "bytes=0-9", "x-amz-content-sha256": sha256Hex(""), "x-amz-date": "20130524T000000Z" }, payloadHash: sha256Hex(""),
    });
    expect(r.signedHeaders).toBe("host;range;x-amz-content-sha256;x-amz-date");
    expect(r.signature).toBe("f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
  });
  it("PUT Object con carácter especial en la llave (test$file.text) y cabecera de clase de almacenamiento", () => {
    const body = "Welcome to Amazon S3.";
    const r = authorization({
      method: "PUT", url: new URL("https://examplebucket.s3.amazonaws.com/test$file.text"), region: "us-east-1", accessKeyId: AK, secretAccessKey: SK, amzDate: "20130524T000000Z",
      headers: { date: "Fri, 24 May 2013 00:00:00 GMT", host: "examplebucket.s3.amazonaws.com", "x-amz-content-sha256": sha256Hex(body), "x-amz-date": "20130524T000000Z", "x-amz-storage-class": "REDUCED_REDUNDANCY" }, payloadHash: sha256Hex(body),
    });
    expect(sha256Hex(body)).toBe("44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072");
    expect(r.signature).toBe("98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd");
  });
  it("codificación de URI y fecha", () => {
    expect(awsEncode("a b/ñ$")).toBe("a%20b%2F%C3%B1%24");
    expect(awsEncode("a/b", true)).toBe("a/b");
    expect(amzDateOf(new Date("2013-05-24T00:00:00.000Z"))).toBe("20130524T000000Z");
  });
});

describe("imágenes validadas por sus bytes", () => {
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const webp = new Uint8Array([...Buffer.from("RIFF"), 1, 0, 0, 0, ...Buffer.from("WEBP")]);
  it("acepta JPG, PNG y WebP; rechaza el resto aunque diga ser imagen", () => {
    expect(detectImage(jpg)?.mime).toBe("image/jpeg"); expect(detectImage(png)?.ext).toBe("png"); expect(detectImage(webp)?.mime).toBe("image/webp");
    expect(validateImage(new Uint8Array(Buffer.from("<svg onload=alert(1)>")))).toMatchObject({ ok: false });
    expect(validateImage(new Uint8Array(Buffer.from("GIF89a....")))).toMatchObject({ ok: false });
    expect(validateImage(new Uint8Array())).toMatchObject({ ok: false });
  });
  it("rechaza más de 2 MB", () => {
    const big = new Uint8Array(MAX_IMAGE_BYTES + 1); big.set(jpg);
    expect(validateImage(big)).toEqual({ ok: false, error: "La imagen supera los 2 MB" });
  });
  it("las llaves son del establecimiento y no se pueden escapar", () => {
    const k = productImageKey("t1", "p1", "abc", "jpg");
    expect(k).toBe("tenants/t1/products/p1/abc.jpg");
    expect(keyBelongsTo("t1", k)).toBe(true);
    expect(keyBelongsTo("t2", k)).toBe(false);
    expect(keyBelongsTo("t1", "tenants/t1/../t2/x.jpg")).toBe(false);
  });
});

describe("S3Storage con un doble del servicio", () => {
  it("guarda, lee y borra con firma, ruta por bucket y sin enviar la clave secreta", async () => {
    const seen: { method: string; url: string; auth: string; hash: string; hasSecret: boolean }[] = [];
    const store = new Map<string, Uint8Array>();
    const fetchImpl = (async (input: URL | string, init: RequestInit) => {
      const u = new URL(String(input)); const h = init.headers as Record<string, string>;
      seen.push({ method: init.method!, url: u.href, auth: h.Authorization!, hash: h["x-amz-content-sha256"]!, hasSecret: JSON.stringify(h).includes(SK) });
      if (init.method === "PUT") { store.set(u.pathname, init.body as Uint8Array); return new Response(null, { status: 200 }); }
      if (init.method === "DELETE") { store.delete(u.pathname); return new Response(null, { status: 204 }); }
      const b = store.get(u.pathname); return b ? new Response(b as BodyInit, { status: 200, headers: { "content-type": "image/png" } }) : new Response(null, { status: 404 });
    }) as unknown as typeof fetch;
    const s3 = new S3Storage({ endpoint: "https://s3.example-provider.test", region: "auto", bucket: "peques", accessKeyId: AK, secretAccessKey: SK, fetchImpl, now: () => new Date("2026-12-17T10:00:00Z") });
    const data = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7]);
    await s3.put("tenants/t1/products/p1/a b.png", data, "image/png");
    expect(seen[0]!.url).toBe("https://s3.example-provider.test/peques/tenants/t1/products/p1/a%20b.png");
    expect(seen[0]!.auth).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20261217\/auto\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
    expect(seen[0]!.hash).toBe(sha256Hex(data));
    expect(seen.every((x) => !x.hasSecret)).toBe(true);
    expect((await s3.get("tenants/t1/products/p1/a b.png"))?.contentType).toBe("image/png");
    await s3.delete("tenants/t1/products/p1/a b.png");
    expect(await s3.get("tenants/t1/products/p1/a b.png")).toBeNull();
  });
  it("exige https (salvo local) y falla con un mensaje claro si el servicio responde error", async () => {
    expect(() => new S3Storage({ endpoint: "http://s3.example.test", region: "r", bucket: "b", accessKeyId: AK, secretAccessKey: SK })).toThrow(/https/);
    const bad = (async () => new Response("denied", { status: 403 })) as unknown as typeof fetch;
    await expect(new S3Storage({ endpoint: "https://s3.example.test", region: "r", bucket: "b", accessKeyId: AK, secretAccessKey: SK, fetchImpl: bad }).put("k", new Uint8Array([1]), "image/png")).rejects.toThrow(/HTTP 403/);
  });
  it("el almacenamiento en memoria sirve para pruebas", async () => {
    const m = new MemoryStorage(); await m.put("k", new Uint8Array([1, 2]), "image/png");
    expect((await m.get("k"))?.bytes).toEqual(new Uint8Array([1, 2])); await m.delete("k"); expect(await m.get("k")).toBeNull();
  });
});
