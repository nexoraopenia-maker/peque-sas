# Ensayo de la migración 0026 (`0026_ludoteca_v2`) sobre una copia anonimizada de producción

**Resultado: la migración es segura de aplicar.** Se ensayó el 17/12/2026 sobre una copia local y anonimizada del estado real de producción (25 migraciones). **No se aplicó nada en producción** ni se modificó la base productiva: el único acceso a producción fue la lectura del clonado (`scripts/db-clone.mjs` no escribe en el origen y no copia credenciales de WhatsApp/SUNAT, códigos del portal ni intentos de inicio de sesión).

## Cómo se hizo (reproducible)

```
node scripts/rehearse-migration.mjs 0026_ludoteca_v2 <directorio_de_trabajo> .env.prod.local
```
1. Base local en la migración 0025 (igual que producción) → 2. clonado de solo lectura → 3. **anonimización inmediata** (`scripts/anonymize-copy.mjs`: nombres, DNI, teléfonos, correos, direcciones, notas, contactos y mensajes de WhatsApp, datos de comprobantes, fechas de nacimiento desplazadas, contraseñas y códigos reemplazados; solo acepta bases `file:` y no imprime datos) → 4. huella (filas + contenido + columnas) de cada tabla → 5. respaldo → 6. aplicar con el mismo `scripts/db-migrate.mjs` de producción → 7. comparar → 8. simular fallo → 9. revertir y reaplicar → 10. restaurar. Evidencia: [docs/evidencia/ensayo-0026.json](evidencia/ensayo-0026.json) (solo recuentos y nombres de tablas; sin datos personales).

Se verificó con consultas de recuento que la copia quedó anonimizada: 0 menores, 0 apoderados y 0 usuarios con datos originales; 0 filas de configuración de WhatsApp/SUNAT.

## Resultados

| Comprobación pedida | Resultado |
|---|---|
| Aplicación de la migración | Aplicada en **un solo lote transaccional** (21 sentencias); registrada; 26 aplicadas, 0 pendientes |
| Integridad de las tablas existentes | **77 tablas idénticas** antes y después (filas, contenido y definición de columnas); `integrity_check = ok`; claves foráneas rotas: 0 (antes 0). 8 tablas nuevas, vacías |
| Compatibilidad con los 77 modelos actuales | Los **85** modelos de Prisma (77 + 8 nuevos) se consultan sin error contra la base migrada |
| Funcionamiento de las funcionalidades anteriores | Toda la suite de integración (**25 archivos, 302 pruebas**) y toda la suite de navegador (**90 pruebas**) pasan con la aplicación apuntando a la copia migrada |
| Funcionamiento de las funciones nuevas V2-1 | Prueba sobre el establecimiento real anonimizado (`tests/remote.rehearsal.test.ts`): panel principal con los indicadores nuevos, ingreso con zona, aforo y excepción autorizada, ticket (PDF), ocupación y cobro con regla por bloque; más las pruebas propias de la V2-1 (11 de integración y 8 de navegador) |
| Recuperación ante un fallo | (a) **Fallo a mitad de la migración**: se inyectó una sentencia inválida al 75 %; la migración falló, **0 tablas nuevas quedaron y 0 tablas existentes cambiaron** (todo o nada); la migración correcta se aplicó después sin problemas. (b) **Reversión** con `rollback.sql`: tablas, columnas, índices y disparadores quedaron idénticos a los originales; se pudo reaplicar. (c) **Restauración** desde el respaldo (copia del archivo): idéntica a la original |

Errores encontrados en el ensayo: ninguno en la migración. Dos ajustes de las propias pruebas del ensayo (no del producto): el recuento de modelos esperado era 85 y no 77 (77 antes + 8 nuevos), y la prueba del ensayo no es repetible sobre una copia ya usada (se reinicia la copia antes de cada pasada).

## Recuperación en producción (cuando se autorice aplicarla)

1. Respaldo previo: punto de restauración de Turso (o `turso db shell … .dump`) y verificación de `/api/health`.
2. `node --env-file=.env.prod.local scripts/db-migrate.mjs` aplica **todo o nada**; si falla no deja nada a medias.
3. La reversión manual está en `prisma/migrations/0026_ludoteca_v2/rollback.sql` (solo si no hay datos que conservar; las migraciones son aditivas, así que volver al código anterior **no** exige revertir).

## Límites del ensayo

- La copia es de un establecimiento DEMO con 245 filas: valida estructura, integridad y compatibilidad, **no** el rendimiento con volúmenes reales.
- SQLite local no reproduce la latencia de Turso remoto; la atomicidad del lote es la misma (`client.batch(..., "write")`).
- Las integraciones externas (Meta, Nubefact) siguen sin verificarse con cuentas reales.
