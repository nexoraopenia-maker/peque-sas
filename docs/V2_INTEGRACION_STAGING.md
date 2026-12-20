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
| 8 | `v2-22-caja-simplificada` (afb0f7d) | **1 archivo en conflicto** (`cash-register/page.tsx`) |
| 9 | `v2-23-caja-limpia` (0c905a7) | Limpio (apilada sobre v2-22) |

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
- **Dependencia nueva (v2-19):** `xlsx` 0.20.3 desde `cdn.sheetjs.com` (el paquete de npm está abandonado). Solo servidor. **Aprobada por el propietario (20/12/2026) con vendorizado:** el `.tgz` vive en `vendor/xlsx-0.20.3.tgz` y `package.json` usa `file:vendor/xlsx-0.20.3.tgz`; el build/deploy ya no depende del CDN.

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

---

# Segunda ronda: pila de Caja (v2-22 + v2-23)

## Conciliación
- **`cash-register/page.tsx`**: base = vista «Cobrar» de v2-22 (pestañas «Cobrar» / «Cierre de turno»). La sección «Cuentas y estadías por cobrar» de v2-16 pasó a la vista «Cobrar» **fundida con «Sesiones y tiempo de uso»** de v2-22 en una sola lista: cada menor con sesión aparece UNA vez, con su semáforo, minutos restantes y estimado (`caja-session`) dentro de la tarjeta de la cuenta (`cash-account`: estadía, consumos, total, pedidos sin entregar, «Cargar consumo», cobro). Las sesiones sin tarjeta de cuenta (migración de cuentas sin aplicar) caen en la lista simple de v2-22.
- **Parámetros de URL**: `?pedido=<cuenta>` (para llevar / mostrador, selector de mesas de v2-22) y `?cuenta=<cuenta>` (resalta la cuenta por cobrar, enlace «Ir a cobrar en Caja» de Cuentas) conviven; probado con ambos a la vez (`e2e/v2-22-caja.spec.ts`, último test).
- **`SIMPLE_TABLE_LABEL.FREE` → «Disponible»** (antes «Libre» de v2-17); la leyenda del mapa de Cafetería y el selector de Caja dicen lo mismo. Prueba de `pos.spec.ts` actualizada.
- **Conservado**: «Cobrar ahora» en para llevar/mostrador y «Enviar a caja» en mesa/cuenta (`OrderBar`, incluido el pegado al borde del cajón `inSheet`); permiso `cash:use` (NO existe `cash:close`; ingresos/retiros siguen en `cash:authorize`); los 3 guardas `assertRealAccount` de `lib/sunat/config.ts`; sin cambios en `prisma/` (0036 no existe ni se ejecutó).
- **v2-23** (Cierre de turno solo con el cuadre de efectivo; gastos fuera de Caja, se registran en `/expenses`) se integró tal cual: `ShiftSummary` → `ShiftClose`.
- Pruebas adaptadas: `v2-22-caja.spec.ts` (`orderOn` usa «Enviar a caja» del cajón de v2-17/v2-21 en vez de «Abrir cuenta y enviar a cocina»), `circuito.tablet.spec.ts` (el enlace de salida de ludoteca en Caja es `caja-session-charge`).

## Origen y empaquetado de `xlsx` (para aprobar o bloquear)
| Dato | Valor |
|---|---|
| Qué es | SheetJS Community Edition `xlsx` **0.20.3**, licencia Apache-2.0, sin dependencias propias |
| De dónde viene | **Vendorizado (aprobado 20/12/2026):** `"xlsx": "file:vendor/xlsx-0.20.3.tgz"` (`package.json`). El `.tgz` se descargó de `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` y el lockfile lo fija con integridad (sin cambios) `sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==` |
| Por qué no el paquete de npm | el registro de npm sigue publicando `latest = 0.18.5` (verificado con `npm view`): versión abandonada con vulnerabilidades conocidas (por mis datos: CVE-2023-30533 prototype pollution y CVE-2024-22363 ReDoS, corregidas en 0.19.3 y 0.20.2; **no las he vuelto a verificar contra una base de avisos**) |
| Verificación hecha | Descargué el tarball del CDN a un directorio aparte (2 409 319 bytes) y su sha512 **coincide con el lockfile**. Sin scripts de ciclo de vida (`preinstall`/`install`/`postinstall`/`prepare`) → instalarlo no ejecuta código |
| Dónde se usa | solo `lib/menu/import-file.ts` (`import "server-only"`), para leer la hoja de «Importar carta». Opciones restrictivas: `cellFormula:false, cellHTML:false, cellStyles:false, bookVBA:false`, máx. 900 KB y `MAX_ROWS+101` filas, tipo decidido por los bytes (ZIP/OLE), solo valores. En el build **no está en los chunks de cliente** (el único chunk que contiene «xlsx» es el texto `accept=".xlsx,.xls,.csv"` del selector de archivo) |
| Riesgo que queda | (1) ~~dependencia del CDN~~ **resuelta**: `npm ci` en copia limpia instala desde `vendor/` sin tocar `cdn.sheetjs.com`, y la integridad del lockfile detecta cualquier alteración del `.tgz`; (2) se parsean archivos subidos por usuarios con una librería de formato binario complejo (ahí está el riesgo histórico de la librería) |
| Mitigaciones | a) **vendorizar — APLICADA** el `.tgz` en el repo (`vendor/xlsx-0.20.3.tgz`, `"xlsx": "file:vendor/xlsx-0.20.3.tgz"`, ~2,4 MB): elimina la dependencia del CDN; b) restringir la importación a CSV y retirar `xlsx` (pierde Excel/.xls); c) dejarlo como está |
| Decisión | **Aprobada con (a).** Para actualizar la librería: descargar el nuevo `.tgz`, verificar su sha512, reemplazar el archivo de `vendor/` y ejecutar `npm install`. (Recomendación original: si no se acepta un binario en el repo, aprobar tal cual sabiendo que el despliegue necesita el CDN, o bloquear y quedarse con CSV) |
