# Food Experience 5D — Auditoría previa (Nexara ↔ PequesSaaS)

Fecha: 2026-12-17 · Rama: `v2-6-carta-qr` · Alcance: solo lectura de Nexara; PequesSaaS conserva su arquitectura.

> **Qué es «5D» aquí.** Es el nombre comercial del módulo. Técnicamente combina: dibujo por capas 2.5D, vista 3D girable
> (cuando el equipo la soporta), precio y reglas en vivo, validación de insumos y envío a cocina. **No son fotografías**:
> toda imagen generada por el sistema se rotula «Ilustración de referencia».

Etiquetas: **V** verificado leyendo el código · **I** informado por la documentación de Nexara, **no reproducido** aquí.

## 1. Nexara (`/Users/…/app para restaurant`, «Nexara POS»)

| Capa | Hallazgo | Estado |
|---|---|---|
| Stack | Next 16, React 19, Prisma 7 sobre **PostgreSQL** con RLS, Zustand, Socket.io, Vercel Blob | V (`docs/AIMA-FOOD-EXPERIENCE-AUDITORIA.md`) |
| Plantillas | `FoodTemplate = 'BURGER' \| 'PIZZA' \| 'GENERIC'` (`src/shared/foodPresets.ts:10`). **No hay helado, waffle, postre, malteada ni bebida.** | V |
| 2.5D | `Stage2D.tsx` (134 líneas) + 40 capas `.webp` en `public/food/layers` (~550 KB) | V |
| 3D | `Stage3D.tsx` (284) + `three/models.ts` (871: geometría procedural PBR) + `stage.ts` + `textures.ts`. `buildModel()` solo conoce llaves de hamburguesa y pizza. Carga perezosa con `dynamic(..., {ssr:false})` y vuelta a 2.5D sin WebGL2. Dependencia: `three ^0.180.0` | V |
| Motor | `src/shared/foodBuilder.ts`: incluidos, extras, cantidades, obligatorios, quitar, incompatibilidades, mitades | V (el motor de PequesSaaS declara ser su adaptación) |
| Panel | Pestañas: Productos, Grupos, Biblioteca (subida de capas/GLB a Blob), Pedidos web (modalidades, zonas de delivery), Cupones, Estadísticas | V (archivos en `features/food/admin`) |
| Cocina | Tres columnas con opciones elegidas y quitadas | V |
| Pruebas | «69/69», «`test:all` 1982/1983» | **I** (no ejecutadas) |
| No existe en Nexara | Sucursales, pasarela de pago, costo de envío, fotos reales, modelos GLB reales | V |

**Incompatibilidades que impiden copiar código tal cual:** PostgreSQL + RLS (PequesSaaS usa SQLite/Turso con `CHECK` y triggers), Zustand
(no está en PequesSaaS), Vercel Blob (PequesSaaS usa S3/R2 sin contratar), tipos `Restaurant`/`restaurantId` (aquí `Tenant`/`tenantId`),
pedidos `Order`/`OrderItem` (aquí `PosOrder`/`PosOrderItem`/`Account`).

## 2. PequesSaaS — estado real antes de este trabajo (V, leído y ejecutado)

Existe en la rama `v2-6-carta-qr`, **sin confirmar en git**, con la migración **0031** aplicada solo en la base local (no en producción):

| Pieza | Archivo | Estado |
|---|---|---|
| Motor de reglas (adaptado de Nexara) | `lib/menu/engine.ts` | Probado: `tests/menu-pure.test.ts` (13) pasan |
| Plantillas | `lib/menu/presets.ts` → `BURGER, PIZZA, ICE_CREAM, WAFFLE, GENERIC` | Implementada |
| 2.5D | `components/menu/stage.tsx` + `public/food/layers` (hamburguesa/pizza por capas; helado/waffle SVG propio) | Implementada |
| Carta QR y pedido público | `app/carta/[slug]`, `lib/menu/service.ts` (`placeQrOrder`) | Implementada; antiabuso (honeypot, topes, idempotencia) |
| Precio solo en servidor | `priceSelection` | Implementada |
| Inventario por opción | `AccountLineOption`, `takeStock(..., {internal})`, devolución exacta al anular | Implementada |
| Cocina | `kitchenBoard` muestra opciones | Implementada; **`orderForPrint` descarta las opciones** (hallazgo) |
| Admin | `/menu`, `/menu/[productId]` (grupos, opciones, incompatibilidades) | Implementada |

**Defecto previo encontrado:** `tests/schema-compat.test.ts` (V2-6) falla: el tenant del ensayo no tiene el módulo `POS`, que `publicMenu` exige (correcto
por §22). Es un defecto de la prueba, no del servicio.

## 3. Brecha frente al encargo

| Requisito | Estado previo | Acción |
|---|---|---|
| Pizzas, hamburguesas, helados, waffles | Hecho (2.5D) | Mantener; añadir **tamaños** que cambian el dibujo |
| **Postres, malteadas, bebidas/especiales** | No existen como configurador | **Implementar** (plantillas `DESSERT`, `SHAKE`, `DRINK`); exige migración **0032** (el `CHECK` de `MenuProduct.template` solo admite 5 valores y la 0031 ya está aplicada: no se edita) |
| Tamaños, masas, quesos, salsas, toppings, frutas, complementos | Posible con grupos; sin efecto visual de tamaño | Tamaño visual en todas las plantillas |
| Dibujo dinámico | 2.5D | Añadir **vista 3D** (hamburguesa y pizza, como Nexara) con `three` cargado bajo demanda |
| Precio final automático y validación de insumos | Hecho | Mantener |
| Pedido personalizado a cocina | Solo por QR | **POS del personal** con el configurador |
| Carta QR · Catálogo · Recetas · Inventario · Caja | Hechos (caja: por cuenta/venta existente) | Verificar de punta a punta con prueba |
| Comandas | Cocina sí; **ticket impreso sin opciones** | Corregir |
| **Reportes** | Inexistentes para opciones/canal | **Implementar** reporte Food Experience |
| Biblioteca de capas propias, cupones, zonas de delivery, GLB propio | No (Nexara sí) | **Fuera de alcance**: requiere S3/R2 contratado, pasarela y diseño de reglas comerciales; se documenta como pendiente |

## 4. Decisiones

1. **Nexara es solo referencia; los sistemas son independientes.** Motor y composición ya estaban adaptados (V2-6); el 3D se escribe desde cero en PequesSaaS, tomando de Nexara solo el enfoque (carga perezosa, repliegue a 2.5D). No se copia código.
2. **`three`** es compatible (cliente, sin servidor, sin conflicto con React 19 / Next 16) y se carga solo al pedir la vista 3D. Es la única dependencia nueva.
3. **Migración 0032 aditiva y reversible**: reconstruye `MenuProduct` copiando todos los datos, con el `CHECK` ampliado. Respaldo del archivo local antes de aplicar. No se aplica en producción sin autorización.
4. **Sin cambios de esquema para tamaños**: son opciones con un dibujo de tamaño (`shape: "size"`).
5. **Verdad única del precio**: el servidor recalcula siempre; el POS del personal usa la misma función que el QR.
