import { createHash, createHmac } from "node:crypto";

// Firma AWS Signature Version 4 para S3 y servicios compatibles (Cloudflare R2, Backblaze B2, Wasabi, MinIO…), sin dependencias.
// Se verifica con los ejemplos publicados en la documentación de AWS (tests/storage-pure.test.ts).
export const sha256Hex = (d: string | Uint8Array) => createHash("sha256").update(d).digest("hex");
const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data).digest();

/** Codificación de URI de AWS: todo salvo A-Z a-z 0-9 - _ . ~ (y «/» si es una ruta). */
export const awsEncode = (s: string, keepSlash = false) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(/%2F/g, keepSlash ? "/" : "%2F");

export type SignInput = {
  method: string; url: URL; headers: Record<string, string>; payloadHash: string; region: string; service?: string;
  accessKeyId: string; secretAccessKey: string; amzDate: string;           // amzDate = 20130524T000000Z
};

/** Devuelve el valor de la cabecera Authorization (las demás cabeceras firmadas las pone el llamador). */
export function authorization(i: SignInput): { authorization: string; signature: string; signedHeaders: string } {
  const service = i.service ?? "s3", date = i.amzDate.slice(0, 8), scope = `${date}/${i.region}/${service}/aws4_request`;
  const canonicalUri = i.url.pathname.split("/").map((seg) => awsEncode(decodeURIComponent(seg))).join("/") || "/";
  const q = [...i.url.searchParams.entries()].map(([k, v]) => [awsEncode(k), awsEncode(v)] as const).sort(([a, av], [b, bv]) => (a === b ? (av < bv ? -1 : 1) : a < b ? -1 : 1));
  const canonicalQuery = q.map(([k, v]) => `${k}=${v}`).join("&");
  const h = Object.entries(i.headers).map(([k, v]) => [k.toLowerCase(), v.trim().replace(/\s+/g, " ")] as const).sort(([a], [b]) => (a < b ? -1 : 1));
  const canonicalHeaders = h.map(([k, v]) => `${k}:${v}\n`).join("");
  const signedHeaders = h.map(([k]) => k).join(";");
  const canonicalRequest = [i.method.toUpperCase(), canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, i.payloadHash].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", i.amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${i.secretAccessKey}`, date), i.region), service), "aws4_request");
  const signature = createHmac("sha256", key).update(stringToSign).digest("hex");
  return { authorization: `AWS4-HMAC-SHA256 Credential=${i.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`, signature, signedHeaders };
}

export const amzDateOf = (d: Date) => d.toISOString().replace(/[:-]|\.\d{3}/g, "");
