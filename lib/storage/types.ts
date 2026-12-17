/** Almacenamiento de objetos (fotos de productos, logos). Compatible con S3; el proveedor lo elige el propietario y NO se contrata nada sin su autorización. */
export type StoredObject = { bytes: Uint8Array; contentType: string };
export interface ObjectStorage {
  readonly name: string;
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<StoredObject | null>;
  delete(key: string): Promise<void>;
}
export class StorageError extends Error {}
