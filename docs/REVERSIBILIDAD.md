# Reversibilidad de la actualización: esquema, datos y código son TRES cosas distintas

**Regla general:** no hay un «botón de deshacer» único. Cada capa se revierte por separado, con sus condiciones, y **un rollback de esquema que pueda borrar datos generados después de las migraciones NO se considera seguro** (la herramienta lo rechaza).

## 1. Las tres reversiones
| | **Código** | **Esquema** (`rollback.sql`) | **Datos** (restauración) |
|---|---|---|---|
| Qué devuelve | La versión anterior de la aplicación (`586e33d`) | Las tablas, índices y disparadores de antes (las 52 tablas nuevas desaparecen; el disparador de `AccountLine` vuelve al original; la 0034 vuelve al disparador de la 0028) | Los **datos** de un instante pasado, en una base **nueva** |
| Cómo | Vercel → Deployments → «Promote» (o *Instant Rollback*) del despliegue anterior | `scripts/db-rollback-guarded.mjs --to=0026_ludoteca_v2 --execute` (de la 0034 a la 0026, cada una en un lote atómico) | PITR de Turso o respaldo cifrado → base nueva → cambiar variables → redeploy (`docs/RECUPERACION_TURSO.md`) |
| Rapidez | Segundos | Segundos | Minutos (más el redeploy) |
| ¿Pierde datos? | **No** (los datos nuevos se quedan en la base, ignorados por el código antiguo) | **SÍ si alguna tabla nueva tiene filas** y no recupera cargos que ya cambiaron de cuenta | **SÍ: todo lo posterior al punto elegido** |
| ¿Seguro? | **Sí**: el código actual de producción pasa su suite completa sobre la base migrada (integración 287/287, navegador 81/81) | Solo si `db-rollback-check`/`db-rollback-guarded` dicen «seguro» (todo vacío) | Solo para corrupción o pérdida real |
| Autorización | La da quien despliega | **Expresa** del propietario (`CONFIRM_PRODUCTION_ROLLBACK`) | **Expresa** del propietario |

## 2. Qué usar según la situación
| Situación | Qué hacer | Por qué |
|---|---|---|
| Falla una migración **durante** la aplicación | **Nada que revertir**: el lote fallido se revierte solo; quedan aplicadas las anteriores. Corregir y volver a ejecutar | Cada migración es todo-o-nada (probado) |
| Terminó la migración y **antes de desplegar** hay un problema | Dejar el esquema (es aditivo y el código actual funciona) **o**, si todo está vacío, revertir el esquema con la herramienta guiada | El código actual no usa las tablas nuevas |
| El **código nuevo** ya desplegado falla o se comporta mal | **Promover el despliegue anterior de Vercel.** NO tocar el esquema ni los datos | Es la reversión sin pérdida; el esquema nuevo no estorba al código antiguo |
| Se **usó** lo nuevo (hay ventas del POS, membresías, cargos movidos…) y hay que «volver atrás» | **Código anterior** y dejar el esquema. Si de verdad se quiere quitar el esquema, primero **exportar/respaldar** y decidir qué se pierde: **la herramienta se niega** mientras haya filas | Un rollback de esquema borraría esas ventas/membresías |
| **Corrupción o pérdida de datos** | Restaurar datos a una base nueva (PITR o respaldo cifrado) y apuntar la aplicación a ella | Es lo único que recupera datos; pierde lo posterior al punto |
| Producción **inalcanzable** | Revisar Turso/Vercel; no tocar nada hasta saber qué falló | — |

## 3. Qué NO se puede deshacer con `rollback.sql` (límites reales)
1. **Los datos de las tablas nuevas** (ventas con reparto por áreas y pagos, membresías, talleres, carta, permisos por usuario, auditoría con valores…): el rollback las **borra**. Detectado por `db-rollback-check.mjs` (cuenta filas de las 52 tablas).
2. **Cargos que cambiaron de cuenta** (dividir/unir): `AccountLine.accountId` es una columna de una tabla **existente** que el código nuevo modifica; `rollback.sql` no puede devolver cada cargo a su cuenta de origen (el registro está en `AccountMove`, que el propio rollback borra). La herramienta lo detecta y se niega.
3. **La 0032 degrada plantillas**: al revertirla, los platos con plantilla SHAKE/DESSERT/DRINK pasan a GENERIC (se conserva el resto).
4. **Ventas hechas con el código nuevo** quedan en `Sale`/`SaleItem` (tablas antiguas) pero pierden su desglose en las tablas nuevas.
5. **Nada restaura el estado de la base de datos «a un instante»** salvo PITR o el respaldo.

## 4. Verificado
- Reversión escalonada (0033 → 0026) sobre copia anonimizada y sobre el servidor libSQL: tras **cada** paso el estado es exactamente el previo; al final, esquema **idéntico al de producción** (`9089afaa…`); reaplicar reproduce el esquema final.
- `db-rollback-guarded`: con la base **vacía** revierte y vuelve al esquema original; con **un solo cargo movido** o filas en cualquier tabla nueva **se niega** (código 1, sin tocar nada); permite revertir solo las migraciones posteriores vacías (0033, 0032) aunque la 0028 tenga datos; **sin confirmación** se niega a ejecutar contra una base que no sea de pruebas.
- Código anterior sobre base migrada: suites completas (integración 287/287, navegador 81/81).

## 5. Recomendación
Tratar la actualización como **«solo hacia adelante» para el esquema** y apoyarse en la reversión de **código** (segura). Usar la reversión de esquema únicamente en la ventana entre «migrar» y «desplegar/usar», cuando todo está vacío. Hacer la copia de datos inmediatamente anterior (Turso + `db-backup.mjs`) siempre.

## 6. La 0034 (añadida el 18/12/2026)
Su reversión **no toca datos** (solo restaura el texto exacto del disparador de la 0028): es la única reversión de esquema siempre segura. Revertirla devuelve el esquema a la huella de la 0033 (`d2b46d71…`).

