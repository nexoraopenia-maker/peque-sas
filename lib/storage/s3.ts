import type { ObjectStorage, StoredObject } from "./types";
import { StorageError } from "./types";
import { amzDateOf, authorization, awsEncode, sha256Hex } from "./sigv4";

export type S3Config = { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string; pathStyle?: boolean; fetchImpl?: typeof fetch; now?: () => Date };

/**
 * Almacenamiento S3 compatible (AWS S3, Cloudflare R2, Backblaze B2, Wasabi, MinIO) con firma SigV4 propia. NO está verificado contra un proveedor real:
 * solo contra los ejemplos de firma de AWS y un doble del servicio; probarlo con el bucket del propietario es un paso pendiente.
 */
export class S3Storage implements ObjectStorage {
  readonly name = "s3";
  constructor(private cfg: S3Config) {
    const u = new URL(cfg.endpoint);
    if (u.protocol !== "https:" && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) throw new StorageError("El endpoint de almacenamiento debe usar https");
  }

  private urlFor(key: string): URL {
    const base = new URL(this.cfg.endpoint);
    const k = key.split("/").map((s) => awsEncode(s)).join("/");
    if (this.cfg.pathStyle === false) { base.hostname = `${this.cfg.bucket}.${base.hostname}`; base.pathname = `/${k}`; }
    else base.pathname = `${base.pathname.replace(/\/$/, "")}/${awsEncode(this.cfg.bucket)}/${k}`;
    return base;
  }

  private async call(method: "GET" | "PUT" | "DELETE", key: string, body?: Uint8Array, contentType?: string): Promise<Response> {
    const url = this.urlFor(key);
    const payloadHash = sha256Hex(body ?? "");
    const amzDate = amzDateOf((this.cfg.now ?? (() => new Date()))());
    const headers: Record<string, string> = { host: url.host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate };
    if (contentType) headers["content-type"] = contentType;
    const sig = authorization({ method, url, headers, payloadHash, region: this.cfg.region, accessKeyId: this.cfg.accessKeyId, secretAccessKey: this.cfg.secretAccessKey, amzDate });
    const { host: _host, ...send } = headers; void _host;
    return (this.cfg.fetchImpl ?? fetch)(url, { method, headers: { ...send, Authorization: sig.authorization }, body: body ? new Uint8Array(body) : undefined, signal: AbortSignal.timeout(15_000) });
  }

  async put(key: string, bytes: Uint8Array, contentType: string) {
    const r = await this.call("PUT", key, bytes, contentType);
    if (!r.ok) throw new StorageError(`No se pudo guardar el archivo (HTTP ${r.status})`);
  }
  async get(key: string): Promise<StoredObject | null> {
    const r = await this.call("GET", key);
    if (r.status === 404) return null;
    if (!r.ok) throw new StorageError(`No se pudo leer el archivo (HTTP ${r.status})`);
    return { bytes: new Uint8Array(await r.arrayBuffer()), contentType: r.headers.get("content-type") ?? "application/octet-stream" };
  }
  async delete(key: string) {
    const r = await this.call("DELETE", key);
    if (!r.ok && r.status !== 404) throw new StorageError(`No se pudo borrar el archivo (HTTP ${r.status})`);
  }
}

/** Almacenamiento en memoria: solo para pruebas y desarrollo sin proveedor. */
export class MemoryStorage implements ObjectStorage {
  readonly name = "memory";
  readonly objects = new Map<string, StoredObject>();
  async put(key: string, bytes: Uint8Array, contentType: string) { this.objects.set(key, { bytes: new Uint8Array(bytes), contentType }); }
  async get(key: string) { return this.objects.get(key) ?? null; }
  async delete(key: string) { this.objects.delete(key); }
}
