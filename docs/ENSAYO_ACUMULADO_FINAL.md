# Ensayo acumulado 0026 → 0033 sobre una copia anonimizada del estado real de producción

**Resultado: las 8 migraciones pendientes (0026 a 0033) se aplican de forma segura, en orden, desde el estado real de producción (25 migraciones).** Ensayado el 18/12/2026 sobre la rama `v2-10-integracion` con V2-6 integrada (commit de V2-6: `a71424b`). **No se escribió nada en producción**: el único acceso fue la lectura de `scripts/db-clone.mjs` (solo `SELECT` sobre el origen; las escrituras van al archivo local de destino).

```
node scripts/rehearse-migration.mjs 0033_security <directorio> .env.prod.local --from=0026_ludoteca_v2
```

| Condición pedida | Resultado |
|---|---|
| Producción protegida | Solo lectura para clonar. El script se niega a ejecutarse con una URL remota en el entorno y todo lo demás corre sobre archivos `file:` locales. |
| Anonimización verificada | Copia de 307 filas y 77 tablas (70 clonadas; las tablas de credenciales no se copian). 78 columnas anonimizadas y 12 comprobaciones independientes por recuento, todas en 0: sin correos, nombres, DNI, teléfonos, tokens de WhatsApp/SUNAT, códigos del portal, intentos de inicio de sesión ni mensajes reales. |
| Respaldo previo | Copia del archivo antes de migrar (`backup.db`); tras todo el ensayo restaura la base original sin diferencias (huella de cada tabla). |
| Migraciones consecutivas | 0026 (21 sentencias), 0027 (37), 0028 (48), 0029 (26), 0030 (24), 0031 (19), 0032 (5) y 0033 (9); cada una en su propio lote transaccional. 33 aplicadas, 0 pendientes. |
| Integridad | **77 tablas existentes idénticas** (filas, contenido y columnas); **52 tablas nuevas, todas vacías**; `integrity_check` ok; 0 claves foráneas rotas (antes también 0). |
| Fallo a mitad de la última migración | Inyectada una sentencia inválida al 75 % de la 0033: falló y no dejó ninguna tabla de más ni cambió ninguna; tablas, índices y disparadores idénticos al estado previo. Reintento correcto. |
| Reversibilidad | `rollback.sql` en orden inverso (0033 → 0032 → 0031 → 0030 → … → 0026): tablas, columnas, índices y disparadores **idénticos a los de producción**; integridad ok. Reaplicar da un resultado idéntico al de la primera aplicación. |
| Recuperación desde el respaldo | La copia previa restaura la base original sin diferencias. |
| 0032 (reconstrucción de `MenuProduct`) | Prueba dedicada con datos de las plantillas nuevas (`tests/migration-0032-rollback.test.ts`, 5 pruebas): aplicar conserva las filas idénticas y el índice único; revertir conserva **todas** las filas, degrada solo SHAKE/DESSERT/DRINK a GENERIC y restaura el CHECK anterior; reaplicar vuelve a funcionar; revertir 0032 y 0031 elimina las tablas de la carta sin tocar el catálogo. Integridad y claves foráneas bien en cada paso. |
| Compatibilidad: navegador | Toda la suite de Chromium contra la **copia migrada**: **132 de 132**. |
| Compatibilidad: integración | Toda la suite de integración contra la copia migrada: 372 de 374 en la primera corrida; las 2 que fallaron (`remote.integration` «email único global y hash verificable», 60 s; `remote.superadmin` «demo», 360 s) fueron **tiempos de espera por contención** (corrían a la vez que otros procesos pesados) y **pasan aisladas sobre una copia nueva: 23 de 23**. |
| Establecimiento real anonimizado | `tests/remote.rehearsal-final.test.ts` (6 pruebas, activas solo con `REHEARSAL_DB=1` y una base `file:`): todos los modelos del esquema se consultan; las ventas reales anteriores siguen sumando exactamente lo vendido y las tablas nuevas nacieron vacías; venta de membresía con cobro en caja y doble envío sin duplicar; taller con horario, sesiones sin duplicar e inscripción cobrada (área TALLERES = S/ 40,00); carta QR publicada con los 8 platos de ejemplo (incluidas las 3 plantillas de la 0032), precio fijado por el servidor y pedido por QR sin tocar el inventario; permiso `DENY` sobre un usuario, auditoría con valor anterior y nuevo y secreto enmascarado. Verificado que escribe solo en la copia (la copia migrada sigue con 0 filas en las tablas nuevas). |
| Limpieza | Copias temporales eliminadas al terminar (ver abajo). |

## Resultados de la rama integrada (base local)
TypeScript, ESLint (0 advertencias), `prisma validate` y build correctos · **697 unitarias, 374 de integración y 132 de navegador** · más 5 pruebas nuevas de la 0032 (unitarias) y 6 de ensayo sobre la copia.

## Incidencias de la integración de V2-6 y su solución
1. **Conflictos de fusión (4 archivos):** `lib/db/expected-migrations.ts` (orden 0031, 0032, 0033), `prisma/schema.prisma` (unión de ambos lados; verificado que no se pierde ninguna línea de ninguna rama), `tests/schema-compat.test.ts` (13 listas de pendientes y la etapa V2-6 antes de la V2-8, 33 migraciones esperadas) y `docs/PROGRESO.md`. No se renumeró ni se modificó ninguna migración.
2. **Permiso sin etiqueta:** V2-6 añadió `menu:manage` y V2-8 exige etiqueta y grupo para cada permiso asignable por usuario; se añadió a `lib/rbac/labels.ts` (grupo «Cafetería y cocina»). La prueba de etiquetas lo detectó.
3. **Cliente de Prisma desactualizado** tras el merge (generado con el esquema aún roto): provocó falsos fallos de tipos, integración y navegador. Se regeneró y la batería pasó completa. No es un fallo del producto.
4. **Del lado de V2-6 (informado por su sesión):** `e2e/inventory-v2.spec.ts:183` usa `localhost:3100` fijo; con puertos por defecto pasa. Una prueba intermitente (`inventory-v2:87`) pasó en la repetición.

## Lo que sigue sin verificarse
- La vista 3D de los configuradores en celulares y tabletas reales: solo hay detección de WebGL2 y alternativa 2.5D (`three` se importa con `next/dynamic` y `ssr:false`).
- La copia de producción es pequeña (307 filas): el ensayo valida estructura, integridad y compatibilidad, **no rendimiento con volumen real**.
- Producción se ensayó con datos anonimizados; el contenido real puede tener casos no previstos (por eso el procedimiento exige respaldo y el código anterior sigue funcionando con las migraciones aplicadas).

## Para aplicar en producción (solo con autorización expresa)
1. Revisión de variables de Vercel (`docs/VERCEL_ENV_REVISION.md`).
2. Respaldo previo: punto de restauración de Turso, y comprobar `/api/health`.
3. `node --env-file=.env.prod.local scripts/db-migrate.mjs` aplica 0026–0033 en orden, cada una todo o nada. Las migraciones son aditivas (la 0032 solo reconstruye una tabla que nace en la 0031).
4. Verificar `/api/health` (33/33) y, si hiciera falta, revertir con los `rollback.sql` en orden inverso.
