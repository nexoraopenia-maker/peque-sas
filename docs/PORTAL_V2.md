# V2-7 — Portal de padres: membresías, talleres, pagos pendientes y avisos

**Estado:** implementada y probada localmente. **Sin migración nueva** (solo lecturas sobre tablas de 0029 y 0030).
**Rama:** `v2-7-portal` (basada en `v2-5-talleres`; se integra con V2-6 al preparar el despliegue final).

## Qué había y qué se agrega
- Existían: acceso con código de un solo uso, resumen del menor, historial, finanzas, reservas, puntos y consentimiento de marketing.
- Se agrega, por menor:
  - **Membresías** (`/parent-portal/children/[childId]/memberships`): estado calculado (activa, por vencer, vencida, agotada, pago pendiente), saldos de visitas, minutos y crédito, vigencia, días permitidos, descuento y movimientos recientes.
  - **Talleres** (`.../workshops`): inscripciones (activas, lista de espera, terminadas), próximas sesiones, asistencia reciente y el progreso que el docente marcó como visible para padres.
  - **Pendiente de pago** (en `.../finances`): mensualidades (con vencidas), talleres sin pagar y membresías con pago pendiente, con total.
  - **Avisos** (inicio y resumen del menor): vencimientos de membresía (hoy, mañana, en N días; vencida hace menos de 30 días), saldo bajo (1 visita o 30 minutos), pago pendiente, talleres de hoy o mañana y mensualidades vencidas.

## Reglas de seguridad y privacidad
- Todas las lecturas reciben un `MyChild`, que solo se obtiene con `requireMyChild` (vínculo en `ChildGuardian` dentro del establecimiento de la sesión). Un menor ajeno da el mismo 404 que uno inexistente.
- Las pestañas y las páginas de Membresías y Talleres exigen el módulo contratado **en el servidor** (`tenantHasModule`): sin el módulo la dirección responde 404 y el menú no la muestra; tampoco se calculan sus avisos.
- No se exponen: nombres de trabajadores o docentes, notas internas, motivos de cancelación, quién registró cada cosa, observaciones no marcadas como visibles, ni datos de otros menores. Las pruebas lo comprueban con textos centinela.
- Sin las migraciones 0029/0030 las funciones devuelven vacío (no fallan).

## Decisiones de diseño
- Los avisos **se calculan al abrir la página**; no hay tabla de avisos, no hay envíos programados y **no se manda nada por WhatsApp ni por correo desde aquí** (la integración real con Meta sigue sin verificarse). Es una lectura de datos reales, no una simulación.
- El portal es informativo: no cobra ni cambia membresías o inscripciones (las compras y pagos se hacen en el establecimiento; no hay pasarela de pago).
- Función pura `buildNotices` (`lib/portal/notices-pure.ts`) separada de las lecturas para probarla sin base de datos.

## Pruebas
- Unitarias: `tests/portal-notices.test.ts` (6).
- Integración: `tests/remote.portal-v2.test.ts` (4): aislamiento entre menores y establecimientos, datos internos ausentes, pendientes, avisos y módulos.
- Navegador: `e2e/portal-v2.spec.ts` (2): inicio de sesión con código, avisos, membresías, talleres, finanzas, vista móvil sin desbordes y módulo desactivado (404).

## Límites conocidos
- Sin avisos enviados por WhatsApp/correo/notificaciones push; sin renovación ni pago en línea.
- La asistencia de talleres muestra estado y fecha, no notas.
- Las membresías compartidas muestran el saldo común sin revelar con qué otros menores se comparte.
