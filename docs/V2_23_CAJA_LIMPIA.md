# V2-23 — Caja limpia: solo cobros y cuadre de efectivo

**Rama:** `v2-23-caja-limpia` (worktree `../peque-sas-caja2`), creada desde `main` (`8e062eb`) y **apilada sobre `v2-22-caja-simplificada`** (`afb0f7d`, que ya parte de `main`): las funciones que se piden conservar (mesa «Disponible», selector de mesas, vista de cobros) solo existen en V2-22; ni `main` ni `integracion/v2-staging` las tienen. **Sin migraciones, sin cambios de esquema** (no toca la 0036). Sin push ni deploy. `main` y las ramas congeladas, intactas.

## Qué queda en cada vista
- **Cobrar** (sin cambios respecto de V2-22): sesiones/tiempo de uso, mesas y cuentas abiertas con cobro en el sitio, venta directa, últimas 5 ventas, liberación automática de la mesa a «Disponible» al cobrar. Compatible con «Enviar a caja» (sigue abriendo `/pos/tab/<id>#cobrar`; un segundo cobro de la misma cuenta se rechaza).
- **Cierre de turno** (antes «Resumen y cierre»; la URL sigue siendo `?vista=resumen` para no romper enlaces ni redirecciones): solo el **cuadre del efectivo** — Sencillo inicial, Efectivo cobrado, Gastos pagados del cajón, Ingresos/retiros del cajón y **Efectivo esperado** (misma fórmula `expectedCash`) — más el formulario de arqueo (`Efectivo contado` → diferencia → `Confirmar cierre`), el formulario de ingreso/retiro de efectivo (solo `cash:authorize`, porque cambia el efectivo esperado) y «Cierres anteriores» (cierre, responsable, esperado, declarado, diferencia).

## Qué se quitó de Caja
- **KPIs y analítica:** «Ventas del turno» (n.º y total), Yape/Plin, Tarjeta, Transferencia, y «Ventas del turno por área». Eso es de **Reportes** y de **Caja por áreas** (`/cash-register/areas`, sin cambios). Nota: Caja nunca mostró ganancia, rentabilidad ni margen; lo retirado es lo analítico que sí había.
- **Gastos:** el formulario «Gasto del turno» ya no está en Caja. Se registran en **Gastos** (`/expenses`, mismo permiso `expenses:record`, mismo tope del cajero). Lo estrictamente necesario del cálculo queda como una tarjeta de solo lectura («Gastos pagados del cajón») y un enlace a Gastos, porque los gastos pagados con el efectivo del cajón **restan del efectivo esperado**. Probado de punta a punta: registrar S/ 5.00 en Gastos sube esa tarjeta y baja el esperado en S/ 5.00.
- **Diálogo de cierre:** sin el párrafo «Otros medios… ventas… en total». Conserva el desglose del efectivo, el esperado, el contado y la diferencia.
- **Columnas de «turnos cerrados»:** sin efectivo/Yape/tarjeta/transferencia por turno (siguen guardadas en la base y salen en Reportes).

## Qué NO cambia
- `closeCashSession` (servidor) sigue guardando todos los totales del turno; solo cambia lo que se muestra.
- Permisos: `cash:use` para ver Caja, cobrar y cerrar; **no** se creó `cash:close`. Ingresos/retiros siguen en `cash:authorize`.
- Cobro único por cuenta, aviso de descuadre > S/ 5.00 por WhatsApp, `Enviar a caja` (V2-21).

## Archivos (respecto de V2-22)
Modificados: `app/(dashboard)/cash-register/page.tsx` (pestaña «Cierre de turno»), `components/dashboard/close-cash-form.tsx` (`CloseSummary` solo con efectivo), `actions/cash.ts` y `actions/pos.ts` (solo comentarios), `e2e/v2-22-caja.spec.ts`, `e2e/pos.spec.ts`.
Renombrado y reescrito: `components/cash/shift-summary.tsx` → `components/cash/shift-close.tsx`.
Revertidos a `main` (dejan de tocarse): `actions/expenses.ts`, `components/dashboard/expense-form.tsx`.
Nuevo: este documento.

## Al integrar
- Esta rama **incluye V2-22**: integrar primero V2-22 (o esta, que lo trae) y resolver el choque de `cash-register/page.tsx` con V2-16 como indica `docs/V2_22_CAJA_SIMPLIFICADA.md`. La sección «Cuentas y estadías por cobrar» de V2-16 va en la vista «Cobrar»; el resto de este recorte no la afecta.
- Si `integracion/v2-staging` ya lleva V2-22 cuando se integre, `ShiftSummary` ya no existe: usar `ShiftClose`.
- `SIMPLE_TABLE_LABEL.FREE` de V2-17 sigue pendiente de unificarse a «Disponible» (ver V2-22).

## Pendiente
- «Caja por áreas» sigue colgando de `/cash-register/areas` y del menú de Caja: es un reporte; moverlo a Reportes es un cambio de navegación aparte (no pedido aquí).
- Probar en dispositivo físico (ver V2-22).
