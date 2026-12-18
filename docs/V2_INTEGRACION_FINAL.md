# Actualización integral V2 — integración, pruebas finales y procedimiento de despliegue

**Rama de integración:** `v2-10-integracion` = `v2-1` → `v2-2` → `v2-3` → `v2-4` → `v2-5` → `v2-7` → `v2-8` → `v2-9` → `v2-10` (en este orden y sin conflictos).
**V2-6 (carta QR y Food Experience) NO está incluida:** su trabajo está sin commit en el árbol principal, junto con el de otra sesión (migración 0032 y la dependencia `three`), y espera la decisión expresa del propietario sobre `three`.
**Producción no se ha tocado:** ninguna migración aplicada, ninguna rama publicada, ningún despliegue.

## Estado por fase (tras la verificación final de esta rama)
| Fase | Qué es | Estado |
|---|---|---|
| V2-1 | Ludoteca inteligente (0026) | Implementada y probada local; ensayada sobre copia anonimizada |
| V2-2 | Catálogo, recetas e inventario (0027) | Ídem |
| V2-3 | POS, caja por áreas, comandas, cocina, mesas (0028) | Ídem (ensayo acumulado 0026→0028) |
| V2-4 | Membresías, paquetes y fidelización (0029) | Implementada y probada local; **sin ensayo sobre copia de producción** |
| V2-5 | Talleres (0030) | Ídem |
| V2-6 | Carta QR y configuradores (0031, 0032) | **Implementada, sin commit; falta decisión sobre `three`** |
| V2-7 | Portal de padres (sin migración) | Implementada y probada local |
| V2-8 | Permisos por usuario y auditoría con valores (0033) | Implementada y probada local; investigación SUNAT sin implementar |
| V2-9 | Informe de modo sin conexión | Solo documento |
| V2-10 | Integración, aislamiento, rendimiento, restauración | Pruebas y este documento |

## Verificación final (rama `v2-10-integracion`, base local)
TypeScript sin errores · ESLint 0 advertencias · `prisma validate` · build de producción · **673 pruebas unitarias · 361 de integración · 121 de navegador** (Chromium) · todas pasan.
Pruebas nuevas de V2-10: índices por establecimiento (toda tabla con `tenantId` tiene un índice que empieza por él), **camino acumulado 0025 → última sobre datos sembrados** (ninguna fila antigua cambia, integridad y claves foráneas bien, reversión manual en orden inverso deja el esquema y los datos idénticos a producción, reaplicar reproduce el esquema final), simulacro de respaldo y restauración con `scripts/db-clone.mjs`, humo de rendimiento con 5 000 menores / 6 000 sesiones / 4 000 ventas / 1 500 membresías, y guardas estáticas de que el `tenantId` nunca viene del navegador.

## Qué NO está verificado
- Nada se probó en producción ni en equipos reales (iPhone, Android, tablets, impresoras ESC/POS).
- **Sin ensayo sobre una copia anonimizada de producción** para las migraciones 0029, 0030 y 0033 (y 0031/0032): lo hecho es el ensayo con datos sembrados descrito arriba. El ensayo real requiere leer producción (solo lectura) y necesita tu autorización.
- Integraciones externas sin verificar con cuentas reales: Meta WhatsApp, Nubefact/SUNAT, pasarela de pago, almacenamiento S3/R2 de fotos.
- Rendimiento: el humo es local (SQLite); no hay prueba de carga contra Turso/Vercel.
- Variables de entorno de Vercel (Preview y Production): **no revisadas**; esta máquina no tiene la CLI de Vercel ni el proyecto enlazado.

## Procedimiento de despliegue (NO ejecutar sin las autorizaciones indicadas)
Producción está en las migraciones 0001–0025 (`main` = `586e33d`). Las migraciones nuevas son solo tablas nuevas (aditivas): el código anterior sigue funcionando sin revertirlas.
1. **Decidir V2-6:** aprobar o retirar `three`; commit de V2-6 en `v2-6-carta-qr`; integrar en `v2-10-integracion` (conflictos esperados en `lib/db/expected-migrations.ts`, `tests/schema-compat.test.ts` y migraciones 0031/0032 antes de la 0033) y repetir la verificación completa.
2. **Revisar variables en Vercel** (Production y Preview apuntan cada una a SU base; Preview/Development nunca a producción; `AUTH_SECRET` y `CRON_SECRET` distintos). Lo hace el propietario o autoriza una CLI.
3. **Ensayo** de las migraciones pendientes sobre una copia anonimizada de producción: `node scripts/rehearse-migration.mjs <última> <directorio> .env.prod.local --from=0026_ludoteca_v2` (solo lectura sobre producción) — **requiere autorización expresa**.
4. **Respaldo verificado de producción:** punto de restauración de Turso (y `scripts/db-clone.mjs` a un archivo local para comparar conteos); comprobar `/api/health` antes.
5. **Aplicar** `node --env-file=.env.prod.local scripts/db-migrate.mjs` (todo o nada por migración) — **requiere autorización expresa tras 3 y 4**.
6. **Integrar a `main` y publicar** (subir `main` despliega a producción; subir cualquier otra rama crea una vista previa pública porque el repositorio es público) — solo con tu orden.
7. **Verificar en producción:** `/api/health` (migraciones aplicadas = esperadas), rutas principales por rol, logs de Vercel, cron protegido, ningún dato de prueba. Plan de vuelta atrás: promover el despliegue anterior en Vercel (instantáneo); las migraciones no necesitan revertirse.

## Limitaciones restantes (resumen)
Renovación automática de membresías y avisos por WhatsApp no implementados · paquetes de talleres por membresía no implementados · mapa de mesas sin arrastrar y soltar · devoluciones solo de dinero · nota de débito, SIRE y firma sin implementar (ver `docs/SUNAT_NOTA_DEBITO_SIRE.md`) · sin modo sin conexión (ver `docs/OFFLINE_PWA_INFORME.md`) · fotos requieren proveedor S3/R2 sin contratar · sin pasarela de pago · «5D» nunca se afirma: solo interactividad visual.
