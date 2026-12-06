import { describe, expect, it } from "vitest";
import { assertSafeTestDb } from "./support/guard-db";

describe("salvaguarda de pruebas contra bases reales", () => {
  it("admite una base local y bases Turso de desarrollo/pruebas", () => {
    expect(() => assertSafeTestDb("file:./.dev/dev.db")).not.toThrow();
    expect(() => assertSafeTestDb("libsql://peque-sas-dev-org.aws-us-east-1.turso.io")).not.toThrow();
    expect(() => assertSafeTestDb("libsql://peque-sas-test.turso.io")).not.toThrow();
  });
  it("rechaza una base que no parece de desarrollo", () => {
    expect(() => assertSafeTestDb("libsql://peque-sas-org.aws-us-east-1.turso.io")).toThrow(/no parece de desarrollo/);
    expect(() => assertSafeTestDb("")).toThrow();
  });
  it("se puede forzar explícitamente", () => {
    process.env.ALLOW_TESTS_ON_SHARED_DB = "1";
    try { expect(() => assertSafeTestDb("libsql://peque-sas-org.turso.io")).not.toThrow(); } finally { delete process.env.ALLOW_TESTS_ON_SHARED_DB; }
  });
});
