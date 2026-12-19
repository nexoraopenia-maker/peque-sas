# Migración de producción 0026–0034: informe de ejecución (19/12/2026)

Autorizada por el propietario solo para las 9 migraciones. **No** incluye integrar en `main`, hacer push ni desplegar código nuevo.
Registros completos (fuera del repositorio): `~/peque-sas-backups/ensayos/migracion-prod-20261219T005759Z/` (01–11).

## Antes
| Comprobación | Resultado |
|---|---|
| Repositorio | `~/peque-sas-v2-7`, rama `v2-10-integracion`, commit `e8860b4`, árbol limpio |
| Destino | `<host de peque-sas (verificado)>` (comprobado también dentro del propio comando) |
| Manifiesto | 9 migraciones, 0026…0034; migración y reversión idénticas a las aprobadas |
| Respaldo `20261219T003422Z.tar.enc` | huella OK, clave en el Llavero; contenido de producción = respaldo (sin actividad desde las 00:34 UTC) |
| Punto de restauración | `peques-pitr-12190035` disponible (1,5 MB) |
| Copia fuera de esta Mac | **No realizada** (decisión del propietario); protección evaluada suficiente porque producción solo tenía 2 establecimientos DEMO |
| Ventana / aviso | Sin aviso al personal: no hay establecimientos reales; última actividad 18/12 00:48 UTC |

## Ejecución (01:16:02 → 01:16:14 UTC)
| Migración | Sentencias | Tiempo | Resultado |
|---|---|---|---|
| 0026_ludoteca_v2 | 21 | 0,17 s | ✓ 8 tablas nuevas |
| 0027_catalog_recipes | 37 | 0,15 s | ✓ 10 tablas nuevas |
| 0028_pos_caja | 48 | 0,19 s | ✓ 12 tablas nuevas; disparadores `AccountLine_*` reemplazados |
| 0029_memberships | 26 | 0,15 s | ✓ 7 tablas nuevas |
| 0030_workshops | 24 | 0,18 s | ✓ 6 tablas nuevas |
| 0031_menu_qr | 19 | 0,15 s | ✓ 7 tablas nuevas |
| 0032_menu_templates | 5 | 0,17 s | ✓ reconstruye `MenuProduct` (de la 0031): 0 tablas netas; el simulacro contaba el `CREATE TABLE` intermedio |
| 0033_security | 9 | 0,15 s | ✓ 2 tablas nuevas |
| 0034_account_move_hardening | 2 | 0,14 s | ✓ disparador `AccountLine_move_logged` endurecido |

Cada migración quedó con su integridad comprobada y las tablas previas intactas. No hubo errores ni recuperación.

## Después (solo lectura)
| Comprobación | Resultado |
|---|---|
| Migraciones | 34 registradas; las 9 nuevas con el checksum del repositorio |
| Esquema | 130 tablas (+52), huella `baf7cec60e7a…` = la ensayada |
| Integridad / claves foráneas | `integrity_check=ok`, 0 claves foráneas rotas |
| Datos anteriores | 77 de 78 tablas previas **idénticas** al respaldo; `_app_migrations` 25 → 34 filas (esperado). Las 52 tablas nuevas, vacías |
| Reversión de esquema | segura (ninguna tabla nueva tiene datos) |
| `/api/health` | 200, base conectada, 0 errores de entorno, 34 aplicadas (el código desplegado espera 25), 0 pendientes |
| Latencia Vercel → Turso | coste de la base ≈ **14 ms** (mediana) / 7 ms (mínimo) |
| Código desplegado `586e33d` | `/`, `/login` 200; `/dashboard`, `/playground` → `/login`; `/parent-portal` → su login. Compatibilidad funcional probada antes sobre el esquema de 34 (287/287 integración, 81/81 navegador) |

**Nota de verificación:** una primera comparación hecha con un script ad hoc marcó 12 tablas «distintas» con el mismo número de filas. La causa fue el script: leía los enteros sin `intMode: "bigint"`, a diferencia de las herramientas oficiales. Lo confirmé de dos maneras. Celda a celda contra el respaldo descifrado, las 12 tablas eran idénticas (después borré la copia descifrada). Repetida con el ajuste correcto, la comparación da 77 de 78 tablas idénticas.

**Límite:** no se probaron en producción flujos con sesión iniciada. Habría hecho falta usar credenciales reales y escribir datos, y ninguna de las dos cosas estaba autorizada.

## Dictamen para el siguiente paso
- **Migración: COMPLETADA y verificada.**
- **Despliegue del código nuevo: GO técnico para SOLICITAR la autorización.** No está autorizado todavía. Falta además la revisión de Vercel en solo lectura (proyecto, rama, variables), que necesita que el propietario permita o ejecute `npx vercel`.
