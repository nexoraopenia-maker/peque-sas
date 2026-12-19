# Integración V2 en `integracion/v2-staging`

**Rama:** `integracion/v2-staging` (desde `main` = `8e062eb`). **Solo local:** sin push, sin tocar `main`, sin despliegue en Vercel.
**Migraciones:** ninguna nueva. La **0036 (SUNAT directa) no se ejecuta ni se modifica**: ni existe en esta rama (`v2-15-sunat-directa` NO se integra) ni se tocó nada en `prisma/`.
La base local queda en 35/35 migraciones (0001–0035).

## Orden de integración

| # | Rama (commit) | Resultado del merge |
|---|---|---|
| 1 | `v2-16-altas-reales` (04db902) | Limpio |
| 2 | `v2-16-circuito-ludoteca` (f4a1ae1) | Limpio |
| 3 | `v2-20-ajustes-personal` (5f0a7dd) | Limpio |
| 4 | `v2-19-importar-carta` (43f5891) | Limpio; ajustes semánticos abajo |
| 5 | `v2-18-qr-sin-friccion` (6171a86) | Limpio; `lib/menu/service.ts` revisado |
| 6 | `v2-17-carta-cola-rapida` (c8f4123) | **7 archivos en conflicto** |
| 7 | `v2-21-barra-cobro` (e0415f7) | **4 archivos en conflicto** |

## Conflictos y conciliaciones

**Puntos que se vigilaron y quedaron bien**
- `lib/playground/settings.ts` (v2-16-circuito): tolerancia por defecto **5 min**; v2-20 solo añade valores rápidos en la interfaz y no lo pisa.
- `users:manage` (v2-16-altas-reales / v2-20): sigue en `NEVER_GRANTABLE`, `PERMISSION_MODULE = STAFF`, denegado en modo soporte; `/settings/users/[id]` (v2-20) exige el permiso en el servidor.
- Cuentas vs. Ludoteca en vivo: módulos `ACCOUNTS` / `PLAYGROUND` separados (v2-16); la prueba de navegación «Ludoteca sin Cuentas» pasa.
- `lib/sunat/config.ts`: los **3 guardas `assertRealAccount`** (líneas ~36, 60 y 70) están intactos; al rebasar v2-15 sobre esta rama hay que conservarlos.
- `lib/menu/service.ts` (v2-16 `"POS"`→`"MENU"` + v2-18 QR sin fricción): los dos cambios conviven (`publicMenu` y `placeQrOrder` exigen `MENU`; solo el nombre es obligatorio y el límite por teléfono solo rige si hay teléfono).

**Cambios hechos al conciliar**
- **v2-19 + v2-16:** `app/(dashboard)/menu/import/page.tsx` y `actions/menu-import.ts` usaban `requireModule("POS")`; ahora `requireModule("MENU")` como el resto de la carta (sin el módulo «Carta digital (QR)» la importación daba 200 en vez de 403).
- **`kitchen/page.tsx`:** se conserva la versión V2-17 (`OrderQueue`, 2 listas) con `requireModule("KITCHEN")` de V2-16. La insignia «Cuenta de …» de V2-16 se pasó a `OrderQueue`. El enlace «Pantalla de cocina» de `/pos` solo aparece si el establecimiento tiene el módulo KITCHEN y el usuario `kitchen:use`.
- **`pos/page.tsx`:** se conserva el cajón único de V2-17 (no se duplica el panel de V2-16). `AutoRefresh showStatus` de V2-16 se mantiene en la lista. El cajón recibe `targets` (solo niño/evento) y `cashOpen`.
- **`order-builder.tsx`:** base V2-17 (selector «Carta digital | Cupón 5D», chips de categoría) + orden de categorías por `sortOrder` y «Cargar a cuenta» de V2-16 + `OrderBar` y relleno inferior de V2-21.
- **`order-bar.tsx`** (V2-21 ampliada): para llevar / mostrador, **«Cobrar ahora»** (V2-16) ocupa el lugar de «Enviar a caja» (ambos hacían lo mismo: crear la comanda y abrir la cuenta en el cobro); «Cargar a cuenta» va en la misma barra; la acción compacta es «Enviar pedido». En mesa/cuenta queda «Enviar a caja».
- **`createOrderAction`:** orden de destino: cargar a cuenta → cupón → caja (`redirect` con `?ok=` ANTES de `#cobrar`) → vuelta a la cola → cuenta.
- **Descargas:** `downloadHeaders` (V2-16) aplicado a `reports/invoices/[id]/file` (PDF/XML) y a la plantilla de importación de la carta (v2-19). En el árbol actual **no hay ruta de CDR**: llegará con v2-15 y debe usar `downloadHeaders` desde el principio.
- **Tarjeta QR:** la cola mostraba «Pedido QR»; ahora «Para llevar» (con insignia «QR» y nombre), como esperaba `menu.spec.ts`.
- **Etiquetas visibles** (`tests/form-labels.test.ts`): importador de la carta (celdas de tabla con `aria-labelledby`) y selector de la barra de pedido.
- **`.env.example`:** `MENU_IMPORT_AI_EFFORT`, `MENU_IMPORT_AI_PER_HOUR`, `MENU_IMPORT_AI_PER_DAY` (v2-19 no las documentaba y una prueba lo exige).
- **Dependencia nueva (v2-19):** `xlsx` 0.20.3 desde `cdn.sheetjs.com` (el paquete de npm está abandonado). Solo servidor. El doc de v2-19 pide aprobación expresa del propietario: **queda pendiente de su visto bueno** antes de publicar.

**Doble cobro («Cobrar ahora» / «Enviar a caja»).** Ninguno de los dos botones cobra: crean UNA comanda (clave de operación; los botones se bloquean mientras se envía) y abren la cuenta en el cobro. El único camino que cobra es `settleTabAction` (clave de operación, exige turno, cierra la cuenta). El cobro rápido de la cola usa esa misma acción. Cubierto por `e2e/v2-21-barra-cobro.spec.ts` y `e2e/v2-17-cola-rapida.spec.ts`.

## Fallos E2E del log `e2e-v2-17.log` (5) y su causa

| Prueba | Causa | Solución |
|---|---|---|
| `menu.spec.ts:197` (y revalidar :231) | La cola mostraba «Pedido QR» en vez de «Para llevar» | `kitchenBoard`: un QR sin mesa muestra «Para llevar» (con insignia «QR» y el nombre). :231 (rechazar) pasa |
| `v2-6-food-experience.spec.ts:209` | Espera `/dashboard` tras el login, pero el mozo (recepción sin caja) aterriza en `/pos` por diseño de V2-17 | El helper acepta `/dashboard` o `/pos` |
| `security.spec.ts:22`, `workshops.spec.ts:160` | Igual que la anterior | Igual |
| `v2-17-cola-rapida.spec.ts:134` (mozo en tablet) | Igual: su helper de login solo esperaba `/dashboard` | Pasa con el helper corregido; la expectativa específica (recepción con caja → `/dashboard`, sin caja → `/pos`) se mantiene |

## Otras pruebas que hubo que adaptar al integrar (no eran bugs del producto)
- `pos.spec.ts`: el filtro `hasText: "Mesa T1"` coincidía con la opción «Mesa T1 (Salón)» del selector «Cargar a cuenta» de otra tarjeta; ahora busca el texto exacto del lugar.
- `time-accounts.spec.ts`: usa los campos de v2-20 (`warningMinutes-input`, `graceMinutes-input`).
- `v2-20-personal-ajustes.spec.ts`, `circuito.tablet.spec.ts`: el login pasa por `/inicio` (V2-17); aceptan `/dashboard`, `/pos` o `/change-password`.
- `v2-21-barra-cobro.spec.ts`: el pedido se toma en el cajón de V2-17 (se desliza el cajón, no la página); «Cobrar ahora» sustituye a «Enviar a caja» en para llevar/mostrador; «Enviar pedido» vuelve a la cola.
- `circuito.tablet.spec.ts`: total de Ana por diferencia (otras pruebas le cargan consumo), «Despachar» en vez de preparar→listo→entregar, despacho por número de los pedidos pendientes, y turno de caja idempotente en el escenario «solo ludoteca».

## Resultados de validación (commit final de la rama)
| Verificación | Resultado |
|---|---|
| `tsc --noEmit` | limpio |
| `eslint .` | limpio |
| Unitarias (`npm test`) | 71 archivos, **912 pasan** (44 archivos de integración se omiten sin `RUN_REMOTE_TESTS`) |
| Integración (`npm run test:remote`, base local `file:`) | 40 archivos, **430 pasan**, 16 omitidas |
| `npm run build` | OK |
| E2E completo (`npx playwright test`, chromium + iPad/WebKit emulado) | **166/166 pasan** (14,8 min) |
| Migraciones | `git diff main -- prisma` vacío; base local 35/35; **0036 ni existe ni se ejecutó** |

Notas honestas: la última pasada se hizo con otra sesión corriendo Playwright en `../peque-sas-caja` (carga alta); no hubo fallos de tiempo. La prueba en iPad **físico** sigue pendiente: ver `docs/CHECKLIST_IPAD_STAGING.md`. Las pruebas de integración se ejecutaron antes del último ajuste de la barra (solo interfaz, sin cambios de servidor).
