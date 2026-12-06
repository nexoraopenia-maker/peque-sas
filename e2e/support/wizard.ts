import { expect, type Page } from "@playwright/test";

export type WizardOpts = { name: string; ownerEmail: string; planName: string; trialDays?: number; template?: string; sample?: boolean; ruc?: string };

/** Recorre el asistente «Nuevo cliente» de principio a fin con valores razonables y devuelve el id del establecimiento creado. */
export async function createClientViaWizard(page: Page, o: WizardOpts): Promise<{ tenantId: string; inviteUrl: string }> {
  await page.goto("/superadmin/clients/new");
  await page.getByLabel("Nombre comercial").fill(o.name);
  if (o.ruc) await page.getByLabel("RUC (opcional)").fill(o.ruc);
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByLabel("Nombre del propietario").fill("Propietaria Asistente");
  await page.getByLabel("Correo del propietario").fill(o.ownerEmail);
  await page.getByRole("button", { name: "Siguiente" }).click();
  const planValue = await page.locator('select[name="planId"] option', { hasText: new RegExp(`^${o.planName} ·`) }).getAttribute("value");
  await page.getByLabel("Plan", { exact: true }).selectOption(planValue!);
  if (o.trialDays) await page.getByLabel("Días de prueba").fill(String(o.trialDays));
  await page.getByRole("button", { name: "Siguiente" }).click();
  if (o.template) await page.getByLabel("Plantilla").selectOption({ label: o.template });
  await page.getByRole("button", { name: "Siguiente" }).click();
  if (o.sample) await page.getByRole("checkbox", { name: /^Cargar datos de ejemplo/ }).check();
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByRole("button", { name: "Crear cliente" }).click();
  await expect(page.getByText(`Cliente creado: ${o.name}`)).toBeVisible();
  const inviteUrl = await page.getByLabel("Enlace de activación").inputValue();
  await page.getByRole("link", { name: "Ver establecimiento" }).click();
  await expect(page).toHaveURL(/\/superadmin\/tenants\//);
  return { tenantId: page.url().split("/tenants/")[1]!.split(/[?#]/)[0]!, inviteUrl };
}
