import { createServer, type Server } from "node:http";
import { createHash } from "node:crypto";

// Servidor S3 FALSO solo para pruebas de navegador (en memoria, en 127.0.0.1): comprueba que cada petición llega firmada con SigV4 y que el cuerpo
// coincide con su hash. NO es un proveedor real: la verificación contra un S3 real queda pendiente de que el propietario elija uno.
export const FAKE_S3_PORT = Number(process.env.E2E_S3_PORT ?? 3190);      // configurable para poder correr dos juegos de pruebas a la vez
export const fakeS3 = { objects: new Map<string, { body: Buffer; type: string }>(), requests: [] as { method: string; path: string; signed: boolean; hashOk: boolean }[] };
let server: Server | null = null;

export function startFakeS3(): Promise<void> {
  return new Promise((resolve) => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks), path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
        if (path === "/__state") { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ requests: fakeS3.requests, objects: [...fakeS3.objects.keys()] })); return; }      // estado para las pruebas (los workers corren en otro proceso)
        const auth = String(req.headers.authorization ?? "");
        const signed = /^AWS4-HMAC-SHA256 Credential=TESTKEY\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/.test(auth);
        const hashOk = String(req.headers["x-amz-content-sha256"]) === createHash("sha256").update(body).digest("hex");
        fakeS3.requests.push({ method: req.method ?? "", path, signed, hashOk });
        if (!signed || !hashOk) { res.writeHead(403).end("firma inválida"); return; }
        if (req.method === "PUT") { fakeS3.objects.set(path, { body, type: String(req.headers["content-type"] ?? "") }); res.writeHead(200).end(); return; }
        if (req.method === "DELETE") { fakeS3.objects.delete(path); res.writeHead(204).end(); return; }
        const o = fakeS3.objects.get(path);
        if (!o) { res.writeHead(404).end(); return; }
        res.writeHead(200, { "content-type": o.type }).end(o.body);
      });
    });
    server.listen(FAKE_S3_PORT, "127.0.0.1", () => resolve());
  });
}
/** Estado del servidor falso, consultado por HTTP desde las pruebas (el servidor vive en el proceso del ejecutor, no en el del worker). */
export async function fakeS3State(): Promise<{ requests: { method: string; path: string; signed: boolean; hashOk: boolean }[]; objects: string[] }> {
  return (await fetch(`http://127.0.0.1:${FAKE_S3_PORT}/__state`)).json();
}
export const stopFakeS3 = () => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
