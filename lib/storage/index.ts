import "server-only";
import type { ObjectStorage } from "./types";
import { S3Storage } from "./s3";

let override: ObjectStorage | null | undefined;
/** Solo para pruebas: fuerza un almacenamiento (o ninguno con null). */
export function __setStorage(s: ObjectStorage | null | undefined) { override = s; }

/** El almacenamiento configurado por variables de entorno, o null si no hay (las fotos quedan desactivadas con un aviso claro; nada más se afecta). */
export function getStorage(): ObjectStorage | null {
  if (override !== undefined) return override;
  const e = process.env;
  if (!e.S3_ENDPOINT || !e.S3_BUCKET || !e.S3_ACCESS_KEY_ID || !e.S3_SECRET_ACCESS_KEY) return null;
  return new S3Storage({ endpoint: e.S3_ENDPOINT, region: e.S3_REGION || "auto", bucket: e.S3_BUCKET, accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY, pathStyle: e.S3_PATH_STYLE !== "0" });
}
export const STORAGE_HINT = "El almacenamiento de fotos no está configurado (variables S3_*). El resto del catálogo funciona igual.";
