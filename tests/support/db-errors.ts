import { expect } from "vitest";

/**
 * Comprueba que una operación directa a la base falló por un trigger/restricción cuyo texto es `re`.
 * Según el motor, Prisma deja ese texto en el mensaje (Turso remoto) o solo en `meta.driverAdapterError.cause.originalMessage`
 * (SQLite local, que además lo etiqueta como P2003): se acepta cualquiera de los dos sitios.
 */
export async function expectDbRejection(p: Promise<unknown>, re: RegExp) {
  let err: unknown;
  try { await p; } catch (e) { err = e; }
  expect(err, "la operación debía ser rechazada por la base de datos").toBeDefined();
  const e = err as { message?: string; meta?: { driverAdapterError?: { cause?: { originalMessage?: string } } } };
  const text = `${e.message ?? ""}\n${e.meta?.driverAdapterError?.cause?.originalMessage ?? ""}`;
  expect(text).toMatch(re);
}
