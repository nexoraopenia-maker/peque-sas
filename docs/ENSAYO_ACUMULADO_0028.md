# Ensayo acumulado 0026 → 0028 sobre una copia anonimizada del estado real de producción

**Resultado: las tres migraciones pendientes (0026, 0027 y 0028) se aplican de forma segura, en orden, desde el estado real de producción (25 migraciones).** Ensayado el 17/12/2026. **No se escribió ni se aplicó nada en producción**: el único acceso fue la lectura del clonado (`scripts/db-clone.mjs`, que no escribe en el origen y no copia credenciales de WhatsApp/SUNAT, códigos del portal ni intentos de inicio de sesión). Evidencia: [evidencia/ensayo-acumulado-0026-0028.json](evidencia/ensayo-acumulado-0026-0028.json) (solo recuentos y nombres de tablas).

```
node scripts/rehearse-migration.mjs 0028_pos_caja <directorio> .env.prod.local --from=0026_ludoteca_v2
```

| Condición pedida | Resultado |
|---|---|
| Producción protegida | Solo lectura para clonar; todo lo demás sobre archivos `file:` locales (el script rechaza ejecutarse con una URL remota en el entorno) |
| Anonimización verificada | Copia de 307 filas y 77 tablas. Verificación independiente por recuento (12 comprobaciones): 0 usuarios con correo real; 0 apoderados, menores, autorizados a recoger y contactos de reserva con datos reales; 0 credenciales de WhatsApp, tokens de SUNAT, códigos del portal e intentos de acceso; 0 mensajes y comprobantes con texto real |
| Respaldo previo | Copia del archivo antes de migrar; verificada idéntica a la original (huella de cada tabla) tras todo el ensayo |
| Migraciones consecutivas | 0026 (21 sentencias), 0027 (37) y 0028 (48), cada una en su propio lote transaccional; 28 aplicadas, 0 pendientes |
| Integridad | **77 tablas existentes idénticas** (filas, contenido y columnas); 30 tablas nuevas, vacías; `integrity_check` ok; 0 claves foráneas rotas |
| Fallo a mitad de la última migración | Inyectada una sentencia inválida al 75 % de la 0028: falló y no dejó **ninguna** tabla de más ni cambió ninguna; tablas, índices y disparadores idénticos al estado posterior a la 0027; las correctas se aplicaron después |
| Reversibilidad | `rollback.sql` en orden inverso (0028 → 0027 → 0026): tablas, columnas, índices y disparadores **idénticos a los de producción** (incluido el `AccountLine_immutable` original), integridad ok; se reaplicaron y el resultado fue idéntico al de la primera vez |
| Recuperación desde el respaldo | La copia previa restaura la base original sin diferencias |
| Compatibilidad: integración | Toda la suite sobre la estructura acumulada: **26 archivos, 328 pruebas** |
| Compatibilidad: navegador | Toda la suite: **106 pruebas** |
| Ensayos sobre datos reales anonimizados | Un archivo por migración (`tests/remote.rehearsal*.test.ts`, cada uno sobre su propia copia): 0026 (4), 0027 (3) y 0028 (3) pruebas |
| POS y caja | Sobre el establecimiento real anonimizado: medio de pago configurable, mesa, comanda con inventario real, división y unión de cuentas, cobro mixto (con referencia), retiro de efectivo, devolución, reporte por áreas y cierre de caja; las ventas reales anteriores a la migración suman exactamente lo vendido por área y por medio |
| Inventario y cocina | Descuento único, concurrencia, cancelaciones, recetas y movimientos: pruebas de la V2-2 y V2-3 (`remote.inventory-v2`, `remote.pos`) ejecutadas sobre la estructura acumulada |
| Limpieza | Copias temporales eliminadas y verificado (ver abajo) |

Un fallo del propio ensayo (no del producto): la prueba de la 0028 pedía un rango de más de 366 días al reporte; se ajustó al rango real de ventas y se repitió sobre una copia nueva (3/3).

Detalle de la copia: producción tenía ya 307 filas (el ensayo anterior, 245): la base real sigue siendo pequeña, así que el ensayo valida estructura, integridad y compatibilidad, **no** rendimiento con volúmenes grandes.

## Para aplicar en producción (cuando se autorice expresamente)

1. Respaldo previo (punto de restauración de Turso o `.dump`) y verificación de `/api/health`.
2. `node --env-file=.env.prod.local scripts/db-migrate.mjs` aplica 0026, 0027 y 0028 en orden, cada una todo o nada.
3. Verificar `/api/health` (28/28) y, si hiciera falta, revertir con los `rollback.sql` en orden inverso (solo sin datos nuevos que conservar; las migraciones son aditivas, así que volver al código anterior no exige revertir).
