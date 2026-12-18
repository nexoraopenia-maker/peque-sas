import { describe, expect, it } from "vitest";
import { assertSafeTestDb } from "./support/guard-db";

describe("salvaguarda de pruebas contra bases reales", () => {
  it("admite una base local y bases Turso de desarrollo/pruebas", () => {
    expect(() => assertSafeTestDb("file:./.dev/dev.db")).not.toThrow();
    expect(() => assertSafeTestDb("libsql://peque-sas-dev-org.aws-us-east-1.turso.io")).not.toThrow();
    expect(() => assertSafeTestDb("libsql://peque-sas-test.turso.io")).not.toThrow();
  });
  it("admite un servidor libSQL LOCAL (127.0.0.1/localhost) pero no un host remoto que lo imite", () => {
    expect(() => assertSafeTestDb("http://127.0.0.1:8088")).not.toThrow();
    expect(() => assertSafeTestDb("http://localhost:8080")).not.toThrow();
    expect(() => assertSafeTestDb("http://127.0.0.1.evil.example.com:8080")).toThrow(/no parece de desarrollo/);
    expect(() => assertSafeTestDb("https://localhost.example.com")).toThrow(/no parece de desarrollo/);
    expect(() => assertSafeTestDb("libsql://127.0.0.1.peque-sas-org.turso.io")).toThrow(/no parece de desarrollo/);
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
