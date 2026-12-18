# V2-3 · POS, caja por áreas, comandas, cocina y mesas

Tercera fase de la actualización integral V2 (`docs/AUDITORIA_V2.md`, §7). Rama `v2-3-pos-cocina` (basada en `v2-2-catalogo`); migración **0028** (`0028_pos_caja`), aditiva, **solo aplicada en la base local**. Nada de esto está en producción ni en GitHub.

## 1. Qué había y qué se añadió

| Requisito | Antes | Ahora |
|---|---|---|
| Caja central con separación por áreas (ludoteca, cafetería, talleres, cumpleaños, membresías, productos adicionales) | Una sola caja; las ventas tenían un «tipo» (ludoteca, cuponera, mensualidad, venta, reserva) | Cada venta nueva guarda su **reparto por áreas** (la suma de las áreas es el total). Una cuenta de ludoteca con consumo se reparte entre Ludoteca y Cafetería; las cuponeras van a Membresías, las reservas a Cumpleaños y eventos, las mensualidades a Guardería. Cada producto tiene su **área** configurable. Las ventas anteriores se reparten con la misma regla al leer (no cambia nada ya cobrado) |
| Métodos de pago (efectivo, Yape, Plin, tarjeta, transferencia, otros configurables) | 4 fijos (Yape y Plin juntos) | **Configurables por establecimiento**: Yape y Plin por separado, más los que se agreguen (Link de pago, vales…). Cada método suma en una «columna de caja» (solo Efectivo toca el cajón y su arqueo). Hasta **4 medios en una misma venta**, con n.º de operación cuando se exige y «dividir en partes iguales». Cada venta guarda cómo se pagó |
| Ingresos y retiros | Solo gastos del cajón | **Ingresos y retiros de efectivo** del turno, con motivo, responsable y autorizador (OWNER/ADMIN); entran en el efectivo esperado y en el resumen del cierre. Un retiro solo se registra si hay efectivo suficiente (misma sentencia: sin carreras) |
| Devoluciones | Solo adelantos de reservas | **Devolución de ventas** (POS y ludoteca) como **registro aparte**: la venta cerrada no se modifica. Límite por medio de cobro garantizado por la base (también con devoluciones simultáneas); en efectivo sale del cajón del turno abierto; se resta de ingresos, reportes y dashboard |
| Faltantes y sobrantes | Diferencia con signo | Se rotulan «Faltante»/«Sobrante»/«Cuadra» en el historial de turnos (el aviso a WhatsApp por más de S/ 5 sigue como antes) |
| Reportes diarios, semanales, mensuales y personalizados | Reporte financiero por periodo | **Caja por áreas** (`/cash-register/areas`): ventas, devoluciones y neto por área; cobros por medio de pago; por trabajador y por día; atajos hoy/ayer/semana/mes y rango propio |
| Comandas con flujo de estados | No existían | Recibido → Confirmado → En preparación → Listo → Entregado, o **Cancelado con motivo**; en preparación o lista exige **autorización** de un administrador. Bitácora inmutable de cada cambio |
| Pantalla e impresión de cocina | No existían | `/kitchen`: tres columnas, espera con color de urgencia, notas por ítem, se actualiza sola cada 5 s; comanda imprimible (80 mm) |
| Mapa de mesas | No existía | `/pos`: mapa visual con estados (libre, ocupada, pedido pendiente, en preparación, lista, cuenta solicitada); crear, editar, ubicar y desactivar mesas; asignar comandas; **transferir**, **dividir**, **unir** y cerrar cuentas; **para llevar** y **mostrador** |
| Kits de cumpleaños y eventos | Descontaban stock directo | Usan **el mismo motor de inventario**: movimiento etiquetado como consumo con su origen, recetas incluidas, sin descuento doble, con faltante registrado |

## 2. Decisiones de diseño

- **Una cuenta de mesa es una cuenta de consumo (`Account`) más una fila `TabInfo`.** Se reutiliza todo lo de la Fase 7: los cargos descuentan inventario (con recetas) al cargar, se anulan devolviendo el stock y se cobran como una venta. La base solo admite cuatro tipos de cuenta (restricción de la 0025), por eso una mesa es un `GROUP` con fila de servicio; las pantallas de «Cuentas» la excluyen y las acciones antiguas la rechazan (y viceversa).
- **Una comanda es una ronda de pedido.** Una mesa recibe varias comandas sobre la misma cuenta. El inventario se descuenta **al confirmar** (cuando los ítems pasan a ser cargos de la cuenta), nunca dos veces: clave de operación por comanda y por ítem. Un pedido que llega por QR (V2-6) queda «recibido» sin descontar nada hasta que el personal lo confirme.
- **Dividir y unir cuentas** mueven cargos entre cuentas abiertas; no se reescribe nada de un cargo salvo su cuenta. El disparador `AccountLine_immutable` ya no vigila `accountId` y uno nuevo (`AccountLine_move_logged`) exige un registro en `AccountMove` (inmutable) y que ambas cuentas estén abiertas y el cargo sin anular. Es el **único objeto existente que toca la 0028**; la reversión lo restaura tal cual.
- **Métodos de pago:** el código y la etiqueta son del establecimiento; la «base» (efectivo, billetera, tarjeta, transferencia) decide en qué columna de la venta suma, de modo que el arqueo, los totales por turno y todo lo anterior siguen funcionando sin cambios. El detalle (Yape aparte de Plin) vive en `SalePayment`.
- **Áreas:** se calculan al vender con una función pura (`lib/pos/areas.ts`) y se guardan inmutables en `SaleArea`. Los descuentos se reparten en proporción sin perder un céntimo. Un producto sin área configurada suma en Cafetería.
- **Autorización:** `pos:authorize` (cancelar en preparación) y `cash:authorize` (retiros, ingresos, devoluciones) son de OWNER/ADMIN; el servidor lo comprueba y queda en la bitácora y en la auditoría. Módulo nuevo **«Cafetería y comandas»** (`POS`, requiere Inventario): sin él, 403 real en `/pos`, `/kitchen` y sus acciones.
- **Tiempo real:** Vercel Hobby no admite conexiones permanentes; la cocina y el mapa se actualizan por consulta cada 5–20 s (los tiempos de espera salen del servidor).
- **Compatibilidad antes de migrar:** sin la 0028 las ventas y la caja funcionan igual (la prueba por etapas lo verifica), las pantallas nuevas explican qué falta y todo se activa solo al migrar.

## 3. Base de datos (migración 0028, solo local)

12 tablas nuevas: `PaymentMethodConfig`, `SalePayment`, `SaleArea`, `ProductArea`, `CashMovement`, `SaleRefund`, `DiningTable`, `TabInfo`, `PosOrder`, `PosOrderItem`, `PosOrderEvent`, `AccountMove`. **Ninguna columna nueva** en tablas existentes. Restricciones `CHECK` (importes, estados, áreas, motivos), claves únicas (número de comanda por establecimiento, clave de idempotencia), claves foráneas compuestas por establecimiento y disparadores: inmutabilidad de lo registrado, turno abierto para retiros y devoluciones, **límite de devolución por medio de cobro** y registro obligatorio al mover un cargo de cuenta. `rollback.sql` incluido (manual).

## 4. Verificación

Ejecución del 17/12/2026 sobre la rama `v2-3-pos-cocina` (base local, con 0001–0028 aplicadas):

| Comprobación | Resultado |
|---|---|
| TypeScript estricto, ESLint (0 avisos), `prisma validate`, `next build` | Pasan |
| Unitarias | **616** (18 nuevas de áreas, pagos configurables, flujo de comandas y estado de mesas; las de módulos, permisos, guardias de acciones y cobertura de la conversión de demos se actualizaron con lo nuevo) |
| Integración (`test:remote`) | **328** (16 nuevas en `tests/remote.pos.test.ts` + etapa nueva de compatibilidad «con 0027 pero sin 0028»); los archivos de ensayo se omiten fuera de una copia |
| Navegador (Playwright) | **106** (9 nuevas en `e2e/pos.spec.ts`) |
| Reversión de la 0028 | `rollback.sql` deja la base **idéntica** (tablas, columnas, índices y disparadores, incluido el `AccountLine_immutable` original) a la de la 0027 y se puede reaplicar (comprobado sobre una base local nueva con las 28 migraciones) |

Lo que prueban las nuevas (resumen): reparto por áreas que suma el total (incluida ludoteca + consumo, descuentos y crédito de cuponera) y ventas antiguas sin reparto guardado; Yape y Plin por separado sumando en la misma columna; medio inactivo, sin referencia o importes que no cuadran rechazados sin dejar ventas; retiros/ingresos con efectivo esperado, clave repetida y **retiros simultáneos** (solo cabe uno); devoluciones sin modificar la venta, límite por medio incluso en simultáneo, sin turno y ajenas a otro establecimiento; reporte financiero y dashboard que restan las devoluciones; comanda con receta que descuenta **una sola vez** (doble envío y envíos simultáneos), flujo de estados y **dos cocineros a la vez** (solo uno avanza), comanda fallida que no deja nada a medias, cancelación con/sin autorización y devolución de inventario, anulación de un ítem, dividir/unir/transferir/cobrar con pagos mixtos sin descontar inventario otra vez, cargar la cuenta a la sesión de un menor, aislamiento entre establecimientos, kits de evento por el motor de inventario (recetas, faltante registrado, sin doble descuento) y el módulo opcional (403 real sin «Cafetería y comandas»).

## 5. Qué no está hecho / límites

- **Sin pruebas con impresora térmica real**: la comanda se imprime con el navegador (hoja de 80 mm); ESC/POS directo queda pendiente (V2-8/V2-10).
- **Mapa:** la ubicación se define con coordenadas (0–100) y vista previa; arrastrar y soltar queda pendiente.
- **Devoluciones:** dinero únicamente; no devuelven stock automáticamente (se corrige con un movimiento de inventario). No aplican a ventas con comprobante electrónico (nota de crédito), reservas, mensualidades, cuponeras ni ventas con cupón o puntos.
- **Pedidos por QR y talleres** (V2-6 y V2-5) usarán esta misma estructura (`PosOrder` con origen `QR`, área `TALLERES`); hoy no hay entrada pública.
- **Tiempo real por consulta**, no por conexión permanente (límite de Vercel Hobby).
- **Exportación:** CSV de la caja por áreas disponible; PDF pendiente.
- **Rendimiento con volúmenes reales:** no medido (local, un establecimiento de prueba).

## 6. Pendientes de autorización (no bloquean el desarrollo)

- **Ensayo de la 0028 sobre una copia anonimizada de producción:** requiere leer producción para clonar; el OK recibido cubrió solo la 0027. Se hará con `node scripts/rehearse-migration.mjs 0028_pos_caja <dir> .env.prod.local` cuando se autorice, y conviene ensayar también el camino acumulado 0026 → 0028 desde el estado real (25 migraciones).
- **Aplicar 0026, 0027 y 0028 en producción** y publicar ramas: sin autorización, nada se aplica ni se sube.
