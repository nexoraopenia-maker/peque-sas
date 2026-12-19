# V2-20 — Ajustes de tiempo y gestión de personal

Rama `v2-20-ajustes-personal` (desde `main` 8e062eb, worktree `../peque-sas-v2-20`). **Sin migraciones** (0036 intacta). No publicada ni desplegada.

## Ajustes de tiempo (Ludoteca → «Tarifas, alertas y cuponeras»)
Ya existían en `PlaygroundSettings` (migración 0025) y alimentan el panel en vivo, el dashboard, las alertas y el cobro. Cambios:
- Tolerancia y aviso previo con valores rápidos táctiles (0/5/10/15/20 y 3/5/10/15 min) y cifra exacta editable (`components/playground/time-rules-fields.tsx`).
- Al guardar se revalida también dashboard, caja y tickets.
- El portal de padres usaba un aviso fijo de 5 min: ahora usa el configurado.
- Los tickets ya emitidos conservan las condiciones con las que se entregaron (inmutables por la 0026); los nuevos usan los valores vigentes.

## Trabajadores (`/settings/users/[id]`, solo `users:manage` = propietario)
- Editar nombre y correo (único en todo el sistema; cambiar el correo cierra sus sesiones).
- Restablecer contraseña (indicada, mín. 10, o temporal generada; se muestra una vez): obliga a cambiarla, quita bloqueos y cierra todas las sesiones.
- Eliminar (confirmación escribiendo ELIMINAR): sin historial = borrado definitivo; con historial (se detecta leyendo TODAS las tablas del catálogo de la base) = baja: inactivo, sin acceso, correo liberado y nombre conservado en el historial. La auditoría *sobre* la cuenta (su alta) no cuenta como historial; lo que ella hizo, sí.
- Reglas: nunca a uno mismo, nunca al propietario, nunca otro establecimiento (404 igual que inexistente), no con turno de caja abierto.
- Auditoría: `user.update`, `user.password_reset`, `user.delete`, `user.retire` (nunca la contraseña).
