# Informe final previo a la actualización de producción — 18/12/2026

> **Actualizado el mismo día por `docs/INFORME_GO_NOGO.md`** (recomendación GO/NO-GO, auditoría 0028 corregida, compatibilidad remota, recuperación, herramientas operativas y correcciones a este informe). Lo que contradiga a ese documento queda superado por él.

**Para:** el propietario (decisión de autorizar o no la actualización productiva).
**Estado:** todo ensayado en copias anonimizadas y aisladas. **Producción no se ha tocado**: sin migraciones, sin escrituras, sin publicar ramas, sin push, sin despliegue, sin recursos nuevos en Vercel ni variables modificadas. Las únicas lecturas de producción fueron la transacción de lectura del respaldo, una comparación posterior y la consulta de `/api/health` y de Vercel (solo lectura).

## 1. Qué contiene el paquete y dónde está
| | |
|---|---|
| Rama con **todo** el código y las migraciones 0026–0033 | `v2-10-integracion` (local, sin publicar). Contiene las 9 ramas de fase completas. |
| Código que hoy corre en producción | `586e33d` = `origin/main` (confirmado en Vercel). |
| Diferencia entre ambos en migraciones | 16 archivos **añadidos** (8 migraciones × `migration.sql` + `rollback.sql`); 0001–0025 idénticas. |
| Commit por migración | 0026 `4ede9db` · 0027 `eb65361` · 0028 `f96acaf` · 0029 `b0086ad` · 0030 `fdb7eda` · 0031/0032 `a71424b` · 0033 `a5b133d` |
| Puntos de restauración del código | etiquetas `restore/v2-10-pre-v2-6`, `restore/v2-10-integrado`; paquetes `.bundle` verificados en `~/peque-sas-backups/` |
| Respaldo de producción | cifrado (AES-256), clave en el Llavero, verificado y restaurado en entorno aislado: `docs/RESPALDO_PRODUCCION.md` |

## 2. Evidencias (ver cada documento)
| Condición que pediste | Resultado | Evidencia |
|---|---|---|
| 1. Ensayo acumulado 0026–0033 sobre copia reciente anonimizada | **15/15 pasos**, repetido sobre una copia nueva derivada del respaldo (sin volver a leer producción) | `docs/ENSAYO_ACUMULADO_FINAL.md`, `docs/evidencia/ensayo-matriz-20261218.json` |
| 2. Integridad de las 78 tablas y de las nuevas | 77 tablas de producción + `_app_migrations`: **sin cambios** tras cada migración (filas y definición); 52 tablas nuevas, **vacías** al nacer; `integrity_check=ok`; 0 claves foráneas rotas; con claves foráneas **desactivadas y activadas** | `docs/MATRIZ_MIGRACIONES.md` §4 |
| 3. Funcionalidades anteriores y nuevas | Por fase sobre el establecimiento real anonimizado: V2-1 (4), V2-2 (3), V2-3 (3), V2-4…V2-8 (6) = **16/16**. Código nuevo sobre la base migrada: integración **374/374**, navegador **132/132**, unitarias **709/709**. **Código actual de producción sobre la base migrada: integración 287/287, navegador 81/81** | `MATRIZ_MIGRACIONES.md` §6 |
| 4. Sin migraciones duplicadas, incompatibles ni dependencias que impidan actualizar | Numeración 0001–0033 sin huecos ni repetidos; ningún objeto repetido; ninguna referencia a algo inexistente; única cadena obligatoria **0028 → 0031 → 0032**; el resto, independientes. **Prueba permanente** (`tests/migrations-deps.test.ts`, 7 casos) | `MATRIZ_MIGRACIONES.md` §2 |
| 5. Orden, recuperación y fallo a mitad | Orden por nombre; cada migración, un lote atómico con su registro. Fallo al 75 % de **cada** migración: se revierte entera (8 × 2 modos). Fallo a mitad de la cadena (en la 0030): quedan 0026–0029 y se retoma al corregir. Reversión escalonada: tras cada paso, estado **idéntico** al anterior. Reaplicación: esquema final idéntico | `MATRIZ_MIGRACIONES.md` §4–§5 |
| 6. Matriz | Hecha: fase, tablas, objetos, riesgo y resultado por migración | `docs/MATRIZ_MIGRACIONES.md` |
| 7. Commit y rama exactos | Ver §1 | `MATRIZ_MIGRACIONES.md` §1 |
| 8. Respaldo confidencial, cifrado y separado; sin datos de menores en pruebas | Cifrado y fuera del repo (copias en claro eliminadas tras verificar). Copia de pruebas anonimizada: 12 comprobaciones por recuento en 0 **y** comparación columna a columna contra la copia real: solo coinciden datos de negocio (nombres de productos, tarifas, planes, espacios, nombre del establecimiento), códigos y rutas de pantalla sin parámetros; **ningún** nombre, DNI, teléfono, correo ni texto libre de menores o apoderados | `RESPALDO_PRODUCCION.md` §6 |

## 3. Hallazgos de esta ronda
1. **0028 modifica un objeto existente**: reemplaza el disparador `AccountLine_immutable` y añade `AccountLine_move_logged` (permite mover un cargo entre cuentas abiertas, con registro). Es lo único que toca de producción; la reversión lo restaura idéntico; el código actual de producción no mueve cargos y sus 287+81 pruebas pasan con la base migrada.
2. **La 0032 reconstruye una tabla** (`MenuProduct`, creada por la 0031): atómica, con datos conservados (probado con datos de las plantillas nuevas).
3. **Dependencia oculta detectada y fijada**: la 0032 depende de la 0031 sin referencia de clave foránea (reconstruye con `INSERT…SELECT`). El análisis anterior no la veía; ahora es una prueba permanente.
4. **Búsqueda global lenta con muchos registros** (código anterior a V2, sin tocar): 4–6,5 s con 5 000 menores y el equipo cargado. Hoy no afecta (decenas de registros por establecimiento). Mejora pendiente: columna normalizada con índice.
5. **Permiso `menu:manage` sin etiqueta** al integrar V2-6 con V2-8: corregido (lo detectó una prueba).
6. **Vercel**: Production correcto (validado por comportamiento, `errors: []`); **Preview y Development no tienen ninguna variable**: las vistas previas no pueden tocar producción, pero tampoco funcionan.
7. **`APP_URL` del respaldo local `.env.prod.local` no es https** (solo el archivo local; Production sí lo es).
8. **Tiempos de espera por carga**: con otras sesiones usando el equipo (carga 10–20) fallaron pruebas de rendimiento y navegador que pasan al repetirlas aisladas; está documentado, no oculto.

## 4. Riesgos pendientes (por orden de importancia)
| # | Riesgo | Mitigación | Quién |
|---|---|---|---|
| 1 | **Turso real no se ensayó con escrituras** (los ensayos son SQLite local). Latencia, tamaño de petición y bloqueos con tráfico real no medidos | Ejecutar con poco tráfico; el lote es el mismo mecanismo que las 25 migraciones ya aplicadas; respaldo y vuelta atrás listos | Se acepta al autorizar |
| 2 | La copia es pequeña (307 filas): no valida rendimiento con volumen | Las tablas nuevas nacen vacías; la carga de producción es pequeña | — |
| 3 | La reversión por `rollback.sql` **borra datos** de las tablas nuevas | Solo antes de usar lo nuevo; después, volver al despliegue anterior de Vercel (el código `586e33d` funciona sobre la base migrada) | Operación |
| 4 | Vista 3D (`three`) sin probar en celulares/tabletas reales | WebGL2 detectado y alternativa 2.5D; carga dinámica | Propietario (prueba manual) |
| 5 | Sin punto de restauración propio de Turso (no hay CLI/token aquí) | Crearlo desde la consola de Turso antes de migrar; el respaldo lógico cifrado ya existe | Propietario |
| 6 | Si se pierde el Llavero, el respaldo es irrecuperable | Guardar la clave en un gestor y una copia del `.tar.enc` fuera de este equipo | Propietario |
| 7 | Integraciones externas sin verificar con cuentas reales (Meta WhatsApp, SUNAT/Nubefact, pasarela, fotos S3/R2) | Siguen desactivadas/sin contratar; no se simulan | — |
| 8 | Preview/Development de Vercel sin base de desarrollo | Crear una base Turso de desarrollo y sus variables (recurso nuevo: necesita tu autorización) | Propietario |
| 9 | Pendientes funcionales conocidos: nota de débito, SIRE, firma digital; renovación automática de membresías y avisos por WhatsApp; modo sin conexión (solo informe) | Documentados; no bloquean la actualización | — |

## 5. Procedimiento propuesto (NADA se ejecuta sin tu autorización expresa)
1. Decidir los riesgos 4–6 y 8 (pruebas manuales, punto de restauración de Turso, custodia de la clave).
2. **Autorizar** la aplicación de 0026–0033 con `node --env-file=.env.prod.local scripts/db-migrate.mjs` (poco tráfico; antes, `--status` para ver las 8 pendientes y comprobar `/api/health` 25/25).
3. Verificar `/api/health` (33 aplicadas) y que el sitio actual (`586e33d`) sigue respondiendo.
4. **Autorizar** la integración en `main` y la publicación (subir `main` despliega en Vercel; subir otras ramas crea vistas previas públicas porque el repositorio es público).
5. Verificar en producción: `/api/health`, rutas principales por rol, módulos contratados, logs de Vercel, crons protegidos, sin datos de prueba.
6. Vuelta atrás: promover el despliegue anterior en Vercel (instantáneo). Las migraciones no necesitan revertirse.

## 6. Qué NO se hizo (por tus límites)
No se aplicó ninguna migración ni se escribió en producción; no se publicó ninguna rama ni se hizo push; no se desplegó; no se crearon recursos de desarrollo ni se modificaron variables de Vercel; no se contrató ningún servicio. Se creó una entrada en el Llavero local (clave del respaldo) y herramientas locales de respaldo/ensayo.

## 7. Qué necesito de ti
Revisar este informe y decidir; con tu autorización expresa avanzo con el paso 2 y, después, con el 4.
