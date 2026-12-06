import { createElement as h } from "react";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup as render } from "react-dom/server";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Modal } from "@/components/ui/modal";

describe("componentes base", () => {
  it("Field asocia la etiqueta, la ayuda y el error al control", () => {
    const html = render(h(Field, { label: "Nombre", hint: "Como en el DNI", children: h(Input, { name: "n" }) }));
    const id = /for="([^"]+)"/.exec(html)![1]!;
    expect(html).toContain(`id="${id}"`);
    expect(html).toContain(`aria-describedby="${id}-hint"`);
    const err = render(h(Field, { label: "Nombre", error: "Obligatorio", children: h(Input, { name: "n" }) }));
    expect(err).toContain('aria-invalid="true"');
    expect(err).toContain('role="alert"');
    expect(err).not.toContain("Como en el DNI");
  });
  it("Alert: los errores se anuncian como alert y el resto como status", () => {
    expect(render(h(Alert, { tone: "danger" }, "x"))).toContain('role="alert"');
    expect(render(h(Alert, { tone: "success" }, "x"))).toContain('role="status"');
  });
  it("Badge usa tokens semánticos (sin colores fijos)", () => {
    expect(render(h(Badge, { tone: "warning" }, "x"))).toContain("text-warning-fg");
  });
  it("EmptyState muestra título, descripción y acción", () => {
    const html = render(h(EmptyState, { title: "Aún no hay reservas", description: "Crea la primera", action: h("a", { href: "/reservations/new" }, "Crear") }));
    expect(html).toContain("Aún no hay reservas"); expect(html).toContain("Crea la primera"); expect(html).toContain("/reservations/new");
  });
  it("Skeleton es decorativo (aria-hidden)", () => expect(render(h(Skeleton, { className: "h-4" }))).toContain('aria-hidden="true"'));
  it("Modal renderiza un disparador que NO envía formularios (type=button)", () => {
    expect(render(h(Modal, { trigger: "Abrir", title: "T", children: "contenido" }))).toContain('type="button"');
  });
});

describe("regresión: los códigos HTTP de autorización no se pierden", () => {
  it("no hay loading.tsx en rutas protegidas: con streaming, forbidden()/notFound() dentro de la página responderían 200 en vez de 403/404", () => {
    const { execSync } = require("node:child_process") as typeof import("node:child_process");
    expect(execSync("find app -name 'loading.tsx'", { encoding: "utf8" }).trim()).toBe("");
  });
});

describe("regresión: sin colores fijos de estado en la UI", () => {
  it("los componentes de la app usan tokens semánticos en lugar de amber/red/green/sky/zinc-N", async () => {
    const { execSync } = await import("node:child_process");
    const out = execSync(`grep -rlE '(text|border)-(amber|red|green|sky|zinc|indigo)-[0-9]+|bg-(amber|red|green|sky|zinc|indigo)-[0-9]+/' app components || true`, { encoding: "utf8" }).trim();
    expect(out).toBe("");
  });
  it("el layout raíz monta el Toaster y existen las pantallas de error/no encontrado", () => {
    expect(readFileSync("app/layout.tsx", "utf8")).toContain("<Toaster />");
    for (const f of ["error", "not-found", "global-error"]) expect(() => readFileSync(`app/${f}.tsx`, "utf8")).not.toThrow();
  });
});
