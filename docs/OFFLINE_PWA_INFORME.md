# V2-9 — Informe de diseño: modo sin conexión y PWA

**Estado:** solo diseño. **No se implementó nada de modo sin conexión** y no se hará sin aprobación expresa del propietario (la guarda datos de menores en los dispositivos y toca caja, aforo e inventario).
**Rama:** `v2-9-offline-informe` (solo documentación).

## 1. Qué existe hoy (nivel 0, implementado y probado)
- Aplicación **instalable**: `app/manifest.ts`, íconos (incluido maskable), `public/sw.js` y `public/offline.html`; prueba de navegador `e2e/pwa.spec.ts` (3).
- El service worker guarda **solo** recursos estáticos con hash (`/_next/static/*`, íconos) y la página «Sin conexión». **Nunca** guarda pantallas, respuestas ni datos que dependan de la sesión (decisión de privacidad por la Ley 29733 y por tratarse de menores). Solo intercepta GET del mismo origen.
- Sin internet, el personal ve «Sin conexión» y **no puede operar**: no hay datos ni cola de operaciones locales.

## 2. Qué problema se quiere resolver
Cortes de internet de minutos u horas en recepción, ludoteca o cafetería. El impacto real es: no registrar ingresos/salidas, no cobrar, no tomar pedidos. Conviene medir cuántas veces ocurre antes de invertir (no hay datos todavía).

## 3. Restricciones técnicas del sistema actual
- Las acciones son **Server Actions de Next.js** (POST con identificador de acción): no se pueden encolar ni reenviar de forma fiable desde un service worker. Un modo con cola exige **rutas de sincronización propias** (Route Handlers) con operaciones firmadas.
- Ya existen **llaves de idempotencia** en cobros, comandas, membresías, talleres, compras y cuentas (más de 500 referencias en `lib/`), la base de la reconciliación segura: reenviar una operación no la duplica.
- Lo decisivo se valida en la base con sentencias atómicas y disparadores: aforo, stock, saldos de cuponera/membresía, caja y números de comanda. **Offline no puede garantizar nada de eso**: dos dispositivos desconectados podrían aceptar el mismo último cupo o el mismo último producto.
- El cronómetro de ludoteca ya se calcula con marcas de tiempo guardadas (no con un reloj del navegador), lo que ayuda; pero la hora del dispositivo puede estar mal y hay que acotarla.
- iOS Safari **no admite Background Sync**: la cola solo se vaciaría con la app abierta.
- La sesión es una cookie firmada de 12 h, con `sessionVersion` y control de usuario activo: un trabajador desactivado seguiría operando hasta sincronizar.

## 4. Niveles de diseño propuestos
| Nivel | Qué permite | Riesgo | Recomendación |
|---|---|---|---|
| **0** (hecho) | Instalar la app; página «Sin conexión» | Ninguno | Mantener |
| **1. Plan de contingencia imprimible** | Lista de niños presentes, hora de entrada y tiempo contratado, impresa o en PDF cada hora (o a demanda); formato en papel para anotar ingresos/salidas | Bajo (el papel es un dato personal: custodia) | **Recomendado primero**: costo mínimo, sin guardar datos en dispositivos |
| **2. Lectura sin conexión** | Ver los niños presentes, alergias y contactos de emergencia aunque se caiga internet | **Alto**: datos de menores en el dispositivo | Solo con aprobación: cifrado con WebCrypto, clave ligada a la sesión, caducidad corta (p. ej. 2 h), borrado al cerrar sesión, aviso visible, y consentimiento/política actualizada |
| **3. Cola de operaciones limitadas** | Registrar ingresos/salidas de ludoteca y tomar comandas **sin cobro** y sin descontar stock; se sincronizan al volver | Medio-alto: aforo y stock se validan al sincronizar, pueden rechazarse operaciones ya «hechas» | Solo si el nivel 2 está aprobado y la medición de cortes lo justifica |
| **4. Cobros y caja sin conexión** | Todo | **Inaceptable** sin un diseño aparte (doble cobro, descuadres, comprobantes SUNAT) | **No recomendado** |

## 5. Diseño del nivel 3 (si se aprueba)
- **Cola local** en IndexedDB, cifrada; cada operación lleva `idempotencyKey`, `clientAt` (hora del dispositivo), `deviceId` y versión del esquema. Se firma con un token de corta duración emitido por el servidor al abrir el turno.
- **Endpoint de sincronización** (`/api/sync`): valida sesión vigente, usuario activo, permisos y módulos **al sincronizar** (no al encolar), aplica cada operación con las mismas funciones de servicio de hoy y responde por operación: aplicada, duplicada o rechazada (con motivo).
- **Reglas de conflicto:** el servidor manda; `clientAt` solo se acepta dentro de una ventana (p. ej. ±10 min respecto de la hora del servidor al sincronizar) y se guarda aparte de la hora real de registro; una operación rechazada se muestra al personal para resolverla a mano (nunca se descarta en silencio).
- **Seguridad y privacidad:** no se cachean pantallas; se guarda solo lo mínimo de la operación; se purga la cola y los datos al cerrar sesión, al desactivar al usuario o a las 24 h; el dispositivo debe estar registrado.
- **Pruebas necesarias:** navegador con red cortada y restablecida (Playwright admite modo sin conexión), doble envío, dos dispositivos con el último cupo, reloj desfasado, usuario desactivado durante el corte, expiración de la sesión y cierre de caja con operaciones pendientes.

## 6. Esfuerzo estimado y dependencias
- Nivel 1: pequeño (informe y PDF desde datos existentes), sin migración.
- Nivel 2: mediano, sin migración; requiere decisión de privacidad.
- Nivel 3: grande; probablemente una tabla nueva de operaciones sincronizadas (aditiva) y mucho trabajo de pruebas. No se debe iniciar sin los niveles anteriores.

## 7. Decisión que se pide al propietario
1. ¿Se aprueba el **nivel 1** (plan de contingencia imprimible)? Es lo único que recomiendo hacer ya.
2. ¿Se quiere evaluar el nivel 2 o 3? Antes, registrar cuántos cortes de internet ocurren y su duración durante 30 días.
3. Confirmar que **cobros y caja sin conexión quedan fuera de alcance**.
