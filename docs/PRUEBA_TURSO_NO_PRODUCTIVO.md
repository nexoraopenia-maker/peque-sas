# Compatibilidad por el protocolo remoto con un servidor libSQL NO productivo (18/12/2026)

**Esto NO es Turso Cloud.** Es el **servidor libSQL oficial de Turso** ejecutándose en esta máquina, solo en `127.0.0.1`, con datos **anonimizados**. Sirve para probar el protocolo remoto, las transacciones, los lotes y la concurrencia con el mismo motor; **no** prueba la red real, TLS, el token, los límites del plan ni la latencia de Turso Cloud. Esa prueba sigue **PENDIENTE** (`docs/PRUEBA_TURSO_REAL.md`).

## 1. Entorno
| | |
|---|---|
| Imagen | `ghcr.io/tursodatabase/libsql-server` (digest `sha256:df2fc3d8753aa096b0df0d1f2a16d6009442992f62b2bc6292d96b8a3f5f6de9`), `sqld 0.24.33` (compilación del 16/12/2026), contenedor Docker propio y efímero |
| Exposición | Solo `127.0.0.1` (sin TLS ni JWT); contenedores y datos destruidos al terminar cada prueba |
| Datos | Copia **anonimizada** del estado de producción (25 migraciones, 78 tablas, 332 filas) cargada con `db-restore.mjs` por el mismo protocolo que usa la aplicación |
| Lo que comparte con Turso | Motor SQLite/libSQL, protocolo remoto por HTTP, transacciones interactivas, **lotes atómicos también con DDL**, WAL, claves foráneas **impuestas por defecto** |
| Lo que NO comparte | Red real y su latencia, TLS, autenticación por token, límites y cuotas del plan, regiones/réplicas, comportamiento de la nube ante transacciones largas |

## 2. Resultados
### 2.1 Ensayo migración por migración (`rehearse-remote.mjs`, también dentro de `turso-dev-rehearsal.sh`)
| Comprobación | Resultado |
|---|---|
| Fallo inyectado al 75 % en **cada** una de las 8 | El servidor revierte el lote entero; datos, esquema y registro idénticos al estado previo |
| Tablas previas intactas, tablas nuevas vacías, `integrity_check`, claves foráneas | Correcto tras cada migración |
| Escrituras **concurrentes** desde otro cliente mientras se migra | 0 errores en las 8; latencia máxima de una escritura 9–31 ms |
| Reversión escalonada (0033 → 0026) | Tras cada paso, estado idéntico al previo; al final, esquema de producción |
| **Cliente interrumpido a mitad de un lote lento** (500 ms y 1 500 ms) | El servidor **descarta** el lote entero: nada a medias ni registro suelto |
| Reaplicación | Mismo esquema final que la primera aplicación |

### 2.2 Aplicación guiada con latencia de red simulada (150 ms por petición)
`prod-preflight --phase=pre` → `db-apply-guarded --execute` → `prod-preflight --phase=post`: **16 s en total**; cada lote de escritura de una migración **0,19–0,40 s** (el único instante con escritura bloqueada). Antes de optimizar las lecturas eran 2 042 peticiones (~7,5 min); ahora la instantánea de la base son **2 peticiones** (idéntica a la lectura completa: huellas y esquema verificados).

### 2.3 Suites de la aplicación por el protocolo remoto
| Suite | Resultado |
|---|---|
| Integración (protocolo remoto, base migrada, datos anonimizados) | 31 archivos, **374 pruebas pasaron**; el archivo `clients` no llegó a ejecutarse la primera vez por una restricción de **mi auxiliar de pruebas** (solo aceptaba `libsql://`/`file:`) → corregido; después **12/12** sobre una base limpia (un primer fallo era un resto de mi pasada abortada). `remote.account-moves` (auditoría 0028) y `remote.pos` pasan por HTTP |
| Navegador (Chromium) — **cinco corridas, todas conservadas** | Ver §3 |

## 3. Navegador por el protocolo remoto: las cinco corridas
| Corrida | Qué es | Resultado |
|---|---|---|
| 1 | Completa, base **limpia**, carga del equipo 10–25 (otras sesiones) | 103 aprobadas · **7 fallos** · 22 sin ejecutar (dependientes de los fallos) |
| 2 | **Solo los 7 archivos** que fallaron, aislados | 37 aprobadas · **1 fallo persistente** (`pickup.spec` «guardería sin DNI») · 2 sin ejecutar (dependientes). Los otros 6 fallos **pasan** |
| 3 | `pickup.spec` con la prueba corregida | **7/7** |
| 4 | Completa, base limpia, con la corrección de `pickup` | 122 aprobadas · **2 fallos** (`inventory-v2` «receta…» y `menu` «el dueño publica la carta…») · 8 sin ejecutar (dependientes) |
| 5 | `inventory-v2` + `menu`, con la prueba de inventario corregida | **12/12** |
**Diagnóstico de cada fallo (ninguno era del producto):**
1. *Carreras de las pruebas con una base remota más lenta* (2 casos): `pickup` («guardería sin DNI») y `inventory-v2` («receta…») pulsaban «Salida»/«Cobrar» y **navegaban a otra página sin esperar** a que la acción se guardara; con latencia la navegación **cancela la acción en curso** y el retiro/la venta nunca se registra. Se corrigió esperando la señal de que se guardó (el botón «Salida» desaparece / la redirección a la ficha de la venta). En archivo local pasa siempre porque es muy rápido.
2. *`menu` «Carta de ejemplo»* supera el límite de 15 s de la prueba cuando el equipo está cargado: la acción hace **669 peticiones** a la base (ver §4). Pasa cuando la carga es normal (corridas 2 y 5).
3. Los demás (`clients`, `import`, `ludoteca`, `ludoteca-v2`) fallaron solo en la corrida 1 por carga y **pasan aislados** (corrida 2).
Referencia previa en archivo local (sin red): **132/132** (corridas de integración anteriores).

## 4. Hallazgo de rendimiento (no bloqueante): «Cargar carta de ejemplo» es muy conversadora
`seedDemoMenu` (pantalla `/menu`, acción única para cargar 8 platos de ejemplo) hace **669 peticiones secuenciales** a la base: **3,2–3,8 s** contra un servidor local; con la red real de Turso serían del orden de **7 s (10 ms/petición) a ~100 s (150 ms/petición)**. La acción no fija `maxDuration` y en Vercel Hobby el límite por defecto de una función puede ser de 10 s. **Es reanudable** (omite lo ya creado), no es una pantalla crítica y no afecta a nada existente; pero puede **fallar o tardar** en producción. Recomendación (cambio de código, **no hecho**, decide el propietario): agrupar las inserciones (`createMany`/un solo lote) y/o fijar `export const maxDuration = 60` en esa ruta. La prueba contra Turso real (`--with-suites`) lo medirá con latencia verdadera. Otras acciones de V2 podrían tener el mismo patrón: las suites por red dan un buen indicio, pero **no se ha medido el número de peticiones de cada una**.

## 5. Qué queda sin probar (y por qué importa)
- **Latencia y TLS reales**, token, límites del plan (tamaño de petición, filas leídas/escritas, tiempo de transacción) y comportamiento de la nube ante transacciones largas.
- Comportamiento de **Vercel** (funciones, tiempos máximos) con las acciones más largas.
Todo ello lo cubre `docs/PRUEBA_TURSO_REAL.md` (tú ejecutas, o me das un archivo protegido de desarrollo).
