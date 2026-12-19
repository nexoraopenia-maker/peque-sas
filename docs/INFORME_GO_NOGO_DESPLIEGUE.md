# PequesSaaS V2: GO/NO-GO de integración, push y despliegue (19/12/2026)

Revisión de solo lectura. No se ha hecho push, no se ha integrado nada en `main` local ni remoto, no se ha desplegado, no se han tocado variables y no se ha ejecutado ninguna migración.

## GitHub
- Repositorio `nexoraopenia-maker/peque-sas`: **PÚBLICO**. `origin/main` = `586e33d`. Nada de V2 publicado.
- Rama candidata **`v2-10-release`**. Contiene V2-1…V2-10, `main` local (`b03e90e`, +1 commit de navegación) y `origin/main`. Publicarla es un avance directo de `586e33d`, sin conflictos.
- **Hallazgo crítico (corregido en la candidata).** El commit `ee87259` de `v2-10-integracion` incluía por error el archivo `pragma quick_check;`. Era una **copia sin cifrar de la base de producción** (78/78 tablas idénticas al respaldo: usuarios con hashes de contraseña, apoderados, menores; 2 establecimientos DEMO), creada por un comando mal formado durante la prueba de restauración. Nunca salió del equipo.
  - `v2-10-release` rehace los 4 commits locales afectados **sin** ese archivo.
  - Se comprobó cada objeto del historial publicable: 0 bases SQLite, 0 respaldos, 0 tokens.
  - `v2-10-integracion` y las etiquetas `restore/v2-10-checklist-final`, `restore/v2-10-paquete-autorizacion` y `restore/v2-10-post-migracion` **sí contienen ese archivo**. Se conservan solo en local y **nunca deben publicarse** (nada de `--tags` ni push de esa rama).
- Documentos: se quitaron del árbol publicable el host de la base de producción y las rutas locales. Quedan 3 rutas locales con el nombre de usuario en el historial de documentos antiguos (riesgo menor).
- Cambios revisados respecto a `main`: 387 archivos (+26 464/−388), solo en las áreas de V2 y en documentos y herramientas.
  - Borrados: únicamente `actions/products.ts` y `app/(dashboard)/products/forms.tsx`, sustituidos por el catálogo de V2-2. Ninguna importación los referencia y `/products` sigue existiendo.
  - Las credenciales AWS que aparecen en las pruebas son las de ejemplo de la documentación de AWS (`AKIAIOSFODNN7EXAMPLE`).
  - Dependencias nuevas: `three`, `@types/three`, `qrcode-generator`.

## Vercel (CLI oficial 69.5.1, solo lectura)
- Cuenta `nexoraopenia-maker`; proyecto `peque-sas` (equipo `nexoraopenia-makers-projects`); Next.js; Node 26.x; región `iad1`.
- **Rama de producción `main`, conectada a GitHub.** El despliegue actual (`dpl_99McxQ…`, `peque-rmcv43dk8…`, alias `peque-sas.vercel.app`) se creó 5 s después del commit `586e33d`. **Hacer push a `main` desplegará en producción automáticamente**: push y despliegue son el mismo acto.
- La CLI no expone el commit de un despliegue. Que el despliegue corresponde a `586e33d` se deduce de la hora; no se ha podido leer directamente.
- Variables de Production (solo nombres): `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `AUTH_SECRET`, `CRON_SECRET`, `APP_URL`, `PAYMENT_PROVIDER`, `BILLING_MANUAL_INSTRUCTIONS`, `NODE_ENV`. **Las obligatorias para el código nuevo están todas presentes.** La V2 no añade ninguna variable obligatoria; S3 es opcional y sin él solo se desactivan las fotos del catálogo.
- Plan Hobby: no admite uso comercial (requisito antes de tener clientes de pago).

## Turso
- `peque-sas` con 34 migraciones, 130 tablas, huella `baf7cec60e7a…`, integridad ok y 0 claves foráneas rotas. Datos previos idénticos al respaldo.
- Puntos de restauración `peques-pitr-12190035` y `peques-pitr-12182155`, más el respaldo cifrado `20261219T003422Z`.

## Compatibilidad código ↔ base
- El código candidato espera exactamente las 34 migraciones (`lib/db/expected-migrations.ts`, de la 0001 a la 0034).
- Una base local nueva migrada con la candidata da la misma huella que producción (`baf7cec60e7a`). Tras el despliegue, `/api/health` debe mostrar 34/34 y 0 pendientes.
- El código actual (`586e33d`) funciona con el esquema de 34 (287/287 integración, 81/81 navegador). Por eso es una vuelta atrás segura.

## Pruebas sobre `v2-10-release` (19/12, base local nueva con 34 migraciones)
| Prueba | Resultado |
|---|---|
| TypeScript, ESLint, Prisma validate | ✅ sin errores |
| Unitarias | ✅ 780 superadas (402 omitidas: son las de integración, que se ejecutan aparte) |
| Compilación de producción | ✅ 115 rutas |
| Integración | ✅ 386 superadas, 16 omitidas (requieren servicios externos o Turso real) |
| Navegador (Chromium) | ✅ 132/132 |
| Ensayo en Turso real (aplicar y revertir las 9) | ✅ (hecho antes con el mismo código de migraciones) |

Incidencia de la ronda: un primer intento no ejecutó la compilación ni la integración (mi comando abortó por un comodín de zsh) y el navegador corrió sobre la base de desarrollo. **Se descartó y se repitió completo.** Los resultados anteriores son los de la repetición.

**Pendiente, no verificable sin desplegar:** funcionamiento en producción del código nuevo, carta QR y Food Experience en móviles reales, tablets e impresoras, integraciones externas (WhatsApp, IA, SUNAT, Mercado Pago, Resend, S3).

## Riesgos
| Riesgo | Nivel | Mitigación |
|---|---|---|
| Repositorio público: todo el código y los documentos operativos quedarán visibles | Medio | Decisión tuya: hacerlo privado antes del push (Vercel sigue funcionando con repos privados) |
| Publicar por error la rama o las etiquetas que contienen la copia de la base | **Alto si ocurre** | Publicar solo `v2-10-release:main`, sin `--tags`; comprobar el rango antes del push |
| Push = despliegue automático | Medio | Hacerlo dentro de la ventana; reversión de código inmediata (abajo) |
| Primera ejecución del código V2 con Turso real desde Vercel (en frío, con concurrencia) | Bajo | Latencia medida en 14 ms; «Carta de ejemplo» agrupada; suite ensayada en Turso real |
| Sin copia externa del respaldo | Medio | Pendiente tuyo antes de tener clientes reales |
| Vercel Hobby (uso comercial) | Alto para vender | Pasar a Pro antes del primer cliente de pago |

## Procedimiento (solo con tu autorización expresa)
```bash
cd ~/peque-sas-v2-7
git log --oneline origin/main..v2-10-release -- "pragma quick_check;"   # debe salir vacío
git push origin v2-10-release:main                                     # avance directo 586e33d → candidata; SIN --tags; dispara el despliegue
git -C "<repositorio principal>" fetch . v2-10-release:main             # avance directo del main local (no reescribe nada)
```
Verificación posterior (solo lectura): `vercel inspect` del nuevo despliegue, `/api/health` (34/34, 0 pendientes, 0 errores de entorno), rutas principales, carta QR y Food Experience en móvil, y `prod-preflight --phase=post`.

## Reversión
1. **Código (inmediata, sin tocar la base):** `npx vercel rollback peque-rmcv43dk8-nexoraopenia-makers-projects.vercel.app` (o «Instant Rollback» en el panel) vuelve a `586e33d`, que es compatible con el esquema de 34. Después, `git revert` en `main` para que el siguiente push no vuelva a desplegar la V2.
2. **Base:** no hace falta para revertir el código. Si hiciera falta (solo con tablas nuevas vacías): `db-rollback-guarded` (`docs/REVERSIBILIDAD.md`). Para recuperar datos: el punto de restauración o el respaldo cifrado, restaurados a una base **nueva** (`docs/RECUPERACION_TURSO.md`).

## Dictamen
**GO técnico para solicitar la autorización** de integrar, hacer push y desplegar `v2-10-release`. Condición: publicar **solo** esa rama hacia `main`, sin etiquetas.

Recomendación previa, que decides tú: hacer privado el repositorio. Es una decisión, no un bloqueo técnico.
