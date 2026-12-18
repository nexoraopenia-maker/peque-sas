# V2-8 — Seguridad: permisos por usuario y auditoría con valores anteriores y nuevos (migración 0033)

**Estado:** implementada y probada localmente; la migración 0033 **no está aplicada en producción**.
**Rama:** `v2-8-seguridad` (basada en `v2-7-portal`). **Numeración:** en esta rama la migración es la `0033`; V2-6 usa la 0031 (y el trabajo en curso la 0032). Al integrar, el orden queda 0031 → 0032 → 0033 sin cambios de nombre, pero hay que resolver a mano los conflictos de `lib/db/expected-migrations.ts` y de las listas de `tests/schema-compat.test.ts`.

## Permisos por usuario
- Cada trabajador sigue teniendo los permisos de su rol. El propietario puede **permitir** (GRANT) algo extra o **quitar** (DENY) algo a una persona concreta, en `/settings/users/[id]/permissions` (enlace «Permisos» en Trabajadores).
- Sin filas en `UserPermission` el comportamiento es exactamente el anterior. Se lee en cada petición, así que un cambio rige desde la siguiente pantalla del trabajador (sin cerrar sesión).
- **Reglas (en servidor, no en la pantalla):** el propietario y el SuperAdmin no admiten excepciones; `users:manage` y `settings:manage` no se pueden conceder; no se puede conceder lo que ya incluye el rol ni quitar lo que no incluye; nadie cambia sus propios permisos; quien concede debe tener él mismo el permiso; el usuario debe ser del mismo establecimiento (también lo exige un disparador de la base). Una excepción inválida guardada por error **se ignora**: nunca da más acceso.
- **El módulo contratado sigue mandando:** un permiso concedido no abre un módulo que el establecimiento no tiene (403 real).
- **Dónde rige:** `requirePermission` y `userCan` (páginas, acciones y rutas), el menú lateral, el dashboard y la asignación de conversaciones de WhatsApp. Las ~20 pantallas que decidían botones solo por el rol pasaron a `userCan`, así que botones y servidor coinciden.

## Auditoría con valores anteriores y nuevos
- `auditChange` registra el evento de siempre **y** una fila por campo modificado (`AuditDiff`: valor anterior y nuevo). Si nada cambió no registra nada. Las filas no se editan (disparador).
- **Privacidad:** los campos secretos (contraseñas, tokens, hashes, llaves) y los datos de salud de menores (alergias, alertas médicas, seguro, grupo sanguíneo…) **nunca se guardan**: solo consta que cambiaron, enmascarados. Valores de hasta 500 caracteres y 40 campos por evento.
- **Ya audita con detalle:** permisos de trabajadores, activar/desactivar trabajadores, cambios de producto (precio, costo, mínimo, estado…) y la configuración SUNAT (el token se enmascara). El resto de eventos sigue registrándose como antes; se puede extender llamando a `auditChange` en más acciones.
- **Pantalla `/settings/audit`** (solo propietario): filtros por acción, entidad y fechas, quién y cuándo, marca de «modo soporte» y los cambios campo por campo.

## Pruebas
Unitarias `tests/audit-pure.test.ts` (12), integración `tests/remote.security.test.ts` (6), compatibilidad por etapas en `tests/schema-compat.test.ts` (código nuevo sobre una base sin la 0033) y navegador `e2e/security.spec.ts` (2: el propietario quita y concede, recepción pierde y gana acceso con 403 real y menú, y la auditoría muestra el antes y el después, incluido un cambio de precio).

## Límites conocidos
- Solo hay detalle de cambios en las operaciones listadas; el resto de ~180 eventos de auditoría conserva su metadata actual.
- No hay plantillas de permisos ni permisos por sede/horario.
- La auditoría no se exporta todavía.
- Nota de débito, SIRE, UBL y firma: ver `docs/SUNAT_NOTA_DEBITO_SIRE.md` (investigación; **no implementado**).
