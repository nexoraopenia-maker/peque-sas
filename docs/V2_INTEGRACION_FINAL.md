# Actualización integral V2 — integración, pruebas finales y procedimiento de despliegue

**Rama de integración:** `v2-10-integracion` = `v2-1` → `v2-2` → `v2-3` → `v2-4` → `v2-5` → `v2-7` → `v2-8` → `v2-9` → `v2-10` + V2-6 (`a71424b`, fusionada con `--no-ff`; 4 conflictos resueltos y documentados en `docs/ENSAYO_ACUMULADO_FINAL.md`).
**V2-6 (carta QR y Food Experience) está incluida:** el propietario aprobó `three` con tres condiciones (carga optimizada, alternativa 2D y sin perjuicio móvil); se importa solo con `next/dynamic` y `ssr:false`, con detección de WebGL2 y alternativa 2.5D. **Punto de restauración previo a la integración:** etiqueta `restore/v2-10-pre-v2-6` (commit `3baf496`) y paquete verificado fuera del repositorio.
**Producción no se ha tocado:** ninguna migración aplicada, ninguna rama publicada, ningún despliegue.

## Estado por fase (tras la verificación final de esta rama)
| Fase | Qué es | Estado |
|---|---|---|
| V2-1 | Ludoteca inteligente (0026) | Implementada y probada local; ensayada sobre copia anonimizada |
| V2-2 | Catálogo, recetas e inventario (0027) | Ídem |
| V2-3 | POS, caja por áreas, comandas, cocina, mesas (0028) | Ídem (ensayo acumulado 0026→0028) |
| V2-4 | Membresías, paquetes y fidelización (0029) | Implementada y probada; **ensayada sobre copia anonimizada (acumulado 0026→0033)** |
| V2-5 | Talleres (0030) | Ídem |
| V2-6 | Carta QR y configuradores (0031, 0032) | Implementada, commiteada e integrada; ensayada sobre copia anonimizada; 3D no probado en móviles reales |
| V2-7 | Portal de padres (sin migración) | Implementada y probada local |
| V2-8 | Permisos por usuario y auditoría con valores (0033) | Implementada y probada; ensayada sobre copia anonimizada; investigación SUNAT sin implementar |
| V2-9 | Informe de modo sin conexión | Solo documento (aprobado como documentación; **el modo sin conexión NO está implementado**; sin cobros ni movimientos de caja sin conexión) |
| V2-10 | Integración, aislamiento, rendimiento, restauración | Pruebas y este documento |

## Verificación final (rama `v2-10-integracion` con V2-1…V2-10 completas)
TypeScript sin errores · ESLint 0 advertencias · `prisma validate` · build de producción · **702 pruebas unitarias · 374 de integración · 132 de navegador** (Chromium) · todas pasan. Las mismas suites de integración y navegador se repitieron contra la **copia anonimizada ya migrada** (ver `docs/ENSAYO_ACUMULADO_FINAL.md`: 132/132 de navegador; integración 372/374 y las 2 restantes, tiempos de espera por contención, pasan aisladas).
Pruebas de V2-10: índices por establecimiento, **camino acumulado 0025 → 0033 sobre datos sembrados** y sobre **copia anonimizada de producción** (15 pasos: idénticas las 77 tablas existentes, 52 nuevas vacías, fallo a mitad revertido, reversión inversa idéntica a producción, reaplicación idéntica, restauración desde respaldo), **reversión y reaplicación de la 0032 con datos de las plantillas nuevas**, simulacro de respaldo y restauración, humo de rendimiento (5 000 menores, 6 000 sesiones, 4 000 ventas, 1 500 membresías; < 4 s) y guardas de aislamiento del establecimiento.

## Qué NO está verificado
- Nada se probó en producción ni en equipos reales (iPhone, Android, tablets, impresoras ESC/POS); la vista 3D de los configuradores solo tiene detección de WebGL2 y alternativa 2.5D.
- El ensayo sobre la copia anonimizada valida estructura, integridad y compatibilidad; la copia es pequeña (307 filas), así que **no** valida rendimiento con volumen real.
- Integraciones externas sin verificar con cuentas reales: Meta WhatsApp, Nubefact/SUNAT, pasarela de pago, almacenamiento S3/R2 de fotos.
- Rendimiento: el humo es local (SQLite); no hay prueba de carga contra Turso/Vercel.
- Variables de entorno de Vercel (Preview y Production): **revisión preparada** (`docs/VERCEL_ENV_REVISION.md`, `scripts/env-compare.mjs`) pero **no ejecutada** sobre los valores reales; esta máquina no tiene la CLI de Vercel ni el proyecto enlazado.

## Procedimiento de despliegue (NO ejecutar sin las autorizaciones indicadas)
Producción está en las migraciones 0001–0025 (`main` = `586e33d`). Las migraciones nuevas son solo tablas nuevas (aditivas): el código anterior sigue funcionando sin revertirlas.
1. ~~Decidir V2-6~~ **Hecho:** `three` aprobado, V2-6 commiteada (`a71424b`) e integrada con verificación completa.
2. **Revisar variables en Vercel** (Production y Preview apuntan cada una a SU base; Preview/Development nunca a producción; `AUTH_SECRET` y `CRON_SECRET` distintos) con `docs/VERCEL_ENV_REVISION.md` y `node scripts/env-compare.mjs` (no imprime valores). **Hecho en solo lectura el 18/12/2026:** Production correcto; **Preview y Development no tienen variables** (decisión del propietario: crear base de desarrollo).
3. ~~Ensayo~~ **Hecho (autorizado el 18/12/2026, solo lectura):** `node scripts/rehearse-migration.mjs 0033_security <directorio> .env.prod.local --from=0026_ludoteca_v2` — 15 pasos correctos; informe en `docs/ENSAYO_ACUMULADO_FINAL.md`.
4. ~~Respaldo verificado de producción~~ **Hecho (autorizado el 18/12/2026):** `scripts/db-backup.mjs` + `scripts/db-backup-verify.mjs`; 78 tablas, 342 filas, restauración de prueba aislada correcta; ubicación, huellas y método en `docs/RESPALDO_PRODUCCION.md`. Recomendado además: punto de restauración propio de Turso desde su consola.
5. **Aplicar** `node --env-file=.env.prod.local scripts/db-migrate.mjs` (todo o nada por migración) — **requiere autorización expresa tras 3 y 4**.
6. **Integrar a `main` y publicar** (subir `main` despliega a producción; subir cualquier otra rama crea una vista previa pública porque el repositorio es público) — solo con tu orden.
7. **Verificar en producción:** `/api/health` (migraciones aplicadas = esperadas), rutas principales por rol, logs de Vercel, cron protegido, ningún dato de prueba. Plan de vuelta atrás: promover el despliegue anterior en Vercel (instantáneo); las migraciones no necesitan revertirse.

## Limitaciones restantes (resumen)
Renovación automática de membresías y avisos por WhatsApp no implementados · paquetes de talleres por membresía no implementados · mapa de mesas sin arrastrar y soltar · devoluciones solo de dinero · nota de débito, SIRE y firma sin implementar (ver `docs/SUNAT_NOTA_DEBITO_SIRE.md`) · sin modo sin conexión (ver `docs/OFFLINE_PWA_INFORME.md`) · fotos requieren proveedor S3/R2 sin contratar · sin pasarela de pago · «5D» nunca se afirma: solo interactividad visual.

## Actualización 18/12/2026 (tarde): ensayo por migración, matriz e informe final
Ver `docs/MATRIZ_MIGRACIONES.md` (matriz, dependencias, orden, fallos y recuperación), `docs/ENSAYO_ACUMULADO_FINAL.md`, `docs/RESPALDO_PRODUCCION.md` (respaldo cifrado) y **`docs/INFORME_FINAL_PRE_PRODUCCION.md`** (evidencias, hallazgos, riesgos y procedimiento). Pruebas nuevas: `tests/migrations-deps.test.ts` (7), `tests/migration-0032-rollback.test.ts` (5), `tests/remote.rehearsal-final.test.ts` (6, con `REHEARSAL_DB=1`). Herramientas nuevas: `scripts/db-backup.mjs`, `scripts/db-backup-verify.mjs`, `scripts/rehearse-matrix.mjs`, `scripts/env-compare.mjs`. Producción sin tocar.

## Actualización 18/12/2026 (noche): auditoría 0028, compatibilidad remota, herramientas operativas y GO/NO-GO
**Recomendación vigente: NO-GO para aplicar hoy; GO condicionado** a (1) prueba en Turso real de desarrollo y (2) punto de restauración propio de Turso — `docs/INFORME_GO_NOGO.md`. Procedimiento: `docs/RUNBOOK_APLICACION_PRODUCCION.md`; herramientas: `docs/HERRAMIENTAS_OPERATIVAS.md`; reversibilidad: `docs/REVERSIBILIDAD.md`; recuperación: `docs/RECUPERACION_TURSO.md`; auditoría: `docs/AUDITORIA_0028.md`; remoto: `docs/PRUEBA_TURSO_NO_PRODUCTIVO.md`; Turso real: `docs/PRUEBA_TURSO_REAL.md`. Producción sin tocar.

