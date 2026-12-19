# V2-16 — Altas reales, módulos por cuenta y catálogo de ejemplo

Rama `v2-16-altas-reales` (desde `main` 8e062eb). **Sin migraciones** (la 0036 de SUNAT sigue bloqueada y no se toca).

## 1. Por qué se bloqueaban las altas reales

Diagnóstico sobre el estado real de producción (solo lectura, 19/12/2026):

- **No existía ningún plan comercial**: solo los dos planes «Demo – …». El asistente «Nuevo cliente» terminaba en «Aún no hay planes comerciales» y la conversión de una demo exigía crear antes un plan en otra pantalla. Ese era el bloqueo real; el servicio de conversión funcionaba (reproducido con una demo igual a la de producción).
- **La conversión dejaba la «Carta de ejemplo»**: 79 platos e insumos sin marca de demo se quedaban en la cuenta real.
- Los intentos rechazados no dejaban rastro en la auditoría.

Cambios:

- **Plan a medida** en el asistente y en la conversión: precio, periodo y usuarios propios; sus módulos son exactamente los marcados (alta) o los que ya tiene la demo (conversión). Se crea en la **misma transacción** que el alta o la conversión (todo o nada) y queda auditado (`superadmin.plan.create` con `custom: true`).
- Sin planes comerciales, el asistente empieza en «Plan a medida» en lugar de bloquear.
- Auditoría de rechazos: `superadmin.client.create_rejected` y `superadmin.demo.convert_rejected` (solo el motivo, sin datos personales).
- Permisos y endpoints sin cambios: todo sigue exigiendo SuperAdmin activo en servidor.

## 2. Cuentas reales y demos

- El alta de un cliente real crea **solo el propietario** (nunca «Recepción Demo», «Profesora Demo» ni «Administración Demo»); la conversión borra los usuarios de ejemplo (o los desactiva si dejaron rastro real) y ahora también el catálogo de ejemplo sin historia (opción marcada por defecto).
- Aviso permanente «Cuenta de demostración» dentro de la app de una demo.
- Las métricas globales del SuperAdmin (ventas y comprobantes) cuentan **solo cuentas reales**.
- Una demo **no puede configurar el proveedor real de SUNAT** (guardar, probar ni activar): solo el de prueba. Guarda mínima en `lib/sunat/config.ts` vía `lib/tenancy/real-account.ts`. Al rebasar `v2-15-sunat-directa` hay que conservar esas tres llamadas a `assertRealAccount` (y añadirla al proveedor DIRECT).

### Módulos por cuenta

Nuevos módulos con interruptor propio: **Cuentas** (`ACCOUNTS`, requiere Ludoteca), **Carta digital (QR)** (`MENU`, requiere Cafetería) y **Cocina** (`KITCHEN`, requiere Cafetería). El panel agrupa los interruptores; «Operación diaria» = Ludoteca, Cuentas, Reservas, Cafetería, Carta, Cocina, Inventario.

**Compatibilidad sin migrar datos:** `Tenant.modules` y `Plan.modules` son listas JSON. Las guardadas antes no nombran los módulos nuevos: al leer, se **heredan** de su padre (nadie pierde nada). Las que se guardan desde V2-16 llevan la marca `+V2-16` y son **exactas** (lo apagado queda apagado). La marca nunca se interpreta como módulo. Lo que llega de un formulario se trata siempre como lista explícita.

Qué bloquea cada uno: Carta → `/menu`, la carta pública y los pedidos por QR; Cocina → `/kitchen` e impresión de comandas; Cuentas → `/playground/accounts` y sus acciones exclusivas (abrir, cargar, cobrar y cerrar). Lo compartido con la ludoteca en vivo (anular una línea, extras de sesión) sigue dependiendo de Ludoteca.

## 3. Catálogo: borrar de verdad

- **Borrar** en la fila del catálogo (propietario o administración; nunca en modo soporte), con confirmación.
- **Limpiar catálogo de ejemplo** de golpe (Inventario) y al convertir una demo.
- Se borra solo lo que **no tiene historia**. Bloquean el borrado: ventas, comandas, cargos en cuentas, consumos de ludoteca o por receta, compras, kits de reservas, movimientos de venta/consumo/compra/devolución, y ser ingrediente o insumo de la carta de **otro** producto que se queda. En ese caso se explica el motivo y se ofrece desactivar (el historial se conserva).
- Aislamiento: toda consulta filtra por el establecimiento de la sesión; un id de otro establecimiento responde «Producto no encontrado».
- Se borra en orden, en una transacción, lo propio del producto (ficha, historial de precios, receta, grupos/opciones/incompatibilidades de carta, áreas y movimientos manuales) y su foto. Auditoría: `product.delete` e `inventory.sample.purge`.

## Pruebas

- Unitarias: `tests/modules-pure.test.ts` (herencia, marca, grupos), `tests/nav-dashboard-pure.test.ts`.
- Integración: `tests/remote.v2-16.test.ts` (alta a medida, rechazos auditados, conversión como la de producción, borrado con bloqueos y aislamiento, limpieza que respeta lo vendido y sus insumos, SUNAT en demos, módulos explícitos). Pruebas antiguas ajustadas para comparar los módulos efectivos.
- Navegador: `e2e/v2-16.spec.ts`.
