# Cierre técnico y UX (Fase 6c)

Estado: **implementado y probado** (unitarias, integración, compatibilidad por etapas y navegador). La migración **0024 NO está aplicada en producción**: hasta entonces todo
funciona salvo la importación de familias, que explica qué falta. El CI (GitHub Actions) está definido y se verifica con su primera ejecución real en GitHub.

## PWA instalable (sin datos fuera de línea)
- `app/manifest.ts`: nombre, pantalla completa, inicio en `/dashboard`, íconos PNG de 192 y 512 px, ícono *maskable* y accesos directos (Ludoteca en vivo, Reservas, Familias). Los íconos se
  generan con `node scripts/make-icons.mjs` a partir de `app/icon.svg`.
- `public/sw.js` (service worker) guarda **solo** recursos estáticos con hash (`/_next/static/*`), los íconos y `public/offline.html`. **Nunca** páginas, respuestas de la API ni nada que
  dependa de la sesión; solo intercepta GET del mismo origen. Sin internet se muestra «Sin conexión»: por privacidad de los menores (Ley 29733) no queda información del centro en el dispositivo.
  El worker se registra solo en producción, se sirve con `Cache-Control: no-cache` y limpia cachés de versiones anteriores.
- Botón «Instalar aplicación» en el menú (aparece cuando el navegador ofrece instalar).
- Pruebas: el worker se ejecuta en un entorno simulado para comprobar qué guarda (y qué NO) y e2e del manifiesto, íconos, worker y página sin conexión sin iniciar sesión.

## Búsqueda global (Ctrl/Cmd+K)
Paleta en el menú (escritorio y móvil): pantallas del menú (ya filtradas por rol y módulos), **familias** (menor, apoderado, DNI o teléfono, sin tildes) y **reservas** (contacto o teléfono).
Solo lo que el rol y los módulos permiten (`userCan`), siempre del establecimiento de la sesión, mínimo 2 caracteres y 6 resultados por tipo; flechas + Enter; un solo atajo por pantalla.

## Importación de familias (CSV) con vista previa y deshacer
`/families/import` (permiso `families:write`): una fila = un apoderado + un menor.
1. **Archivo**: coma, punto y coma o tabulación; BOM; comillas; hasta 500 filas y 1 MB; títulos con alias en español/inglés; plantilla descargable.
2. **Vista previa** (no crea nada): errores por fila (DNI, teléfono, correo, fechas, longitudes), filas repetidas omitidas, apoderados que ya existen (por DNI o teléfono) que se **vinculan sin duplicar**,
   menores ya registrados con ese apoderado que se omiten, y un mismo menor con fecha de nacimiento en dos filas (padre y madre) que queda como **un** menor con dos apoderados. Caduca a las 24 h.
3. **Confirmar** (una sola vez, una transacción): crea apoderados, menores y vínculos; guarda en `ImportBatchItem` exactamente lo creado; borra las filas del lote (datos personales).
4. **Deshacer**: elimina exactamente lo que creó el lote y solo si nada se ha usado (sesiones, matrículas, ventas, reservas, puntos, consentimientos, otros vínculos…); todo o nada y explica qué lo usa.
   Una prueba compara la lista de dependencias con las claves foráneas reales del esquema.
- **No registra consentimiento de marketing.** Los apoderados importados quedan autorizados a recoger (como al crear una familia a mano): revisar en Familias.
- Migración 0024: `ImportBatch` e `ImportBatchItem` (sin tocar `Guardian` ni `Child`).

## UX y responsivo
- `app/(dashboard)/error.tsx`: un error dentro de una pantalla conserva el menú y ofrece reintentar, con el código de soporte.
- Confirmación previa (`ConfirmSubmit`) en cancelar reserva, registrar devolución, quitar línea, quitar persona autorizada, confirmar y deshacer importaciones.
- Revisión automática a **390 px y 768 px** de las pantallas nuevas (panel, familias, importación, incidencias, automatizaciones, ludoteca en vivo, guardería, reservas, catálogo, ficha y hoja, caja, reportes,
  productos, trabajadores…): ninguna desborda horizontalmente; el detector tiene su propia prueba; menú inferior con «Más» y controles de formulario de al menos 36 px.

## Limpieza de lint
De **37 problemas (23 errores, 14 avisos) a 0**. El único `any` admitido está en un solo lugar documentado (`lib/utils/json.ts`, JSON de servicios externos sin esquema, que se lee con comprobaciones defensivas).
El CI exige `eslint . --max-warnings 0`.

## CI (GitHub Actions) — `.github/workflows/ci.yml`
Tres trabajos en paralelo en cada push y pull request: (1) `prisma validate`, tipos, ESLint sin avisos, pruebas unitarias y compilación; (2) pruebas de integración y compatibilidad contra una base **SQLite temporal**
creada con las migraciones; (3) pruebas de navegador con Playwright. **Sin secretos y sin acceso a producción** (valores de relleno; las pruebas se niegan a correr contra una base que no sea local).
`tests/ci-config.test.ts` impide quitar comprobaciones o añadir secretos sin darse cuenta.

## Compatibilidad sin la migración 0024
La importación muestra «Falta aplicar la migración 0024» y no cambia nada; el resto de Familias, la búsqueda, la PWA y todo lo demás funcionan igual. El panel del SuperAdmin y `/api/health` listan la 0024 como pendiente.

## Límites conocidos
- La PWA no funciona sin internet (a propósito); no hay notificaciones push.
- La búsqueda global no incluye ventas, productos ni conversaciones de WhatsApp.
- La importación no actualiza datos de familias existentes (solo crea y vincula) y no importa personas autorizadas a recoger ni matrículas.
- El CI no ejecuta pruebas contra Turso ni WhatsApp/SUNAT reales (siguen siendo «implementadas, probadas con dobles»).
