# «Cargar carta de ejemplo»: de 669 a 16 peticiones (mitigación aprobada el 18/12/2026)

**Commit:** `22b134c` (separado). **No se cambió `maxDuration` ni ningún límite de ejecución.**

## 1. Problema
`seedDemoMenu` (pantalla `/menu`, carga 8 platos de ejemplo con ~70 insumos, recetas, grupos, opciones e incompatibilidades) hacía **una consulta por fila**: **669 peticiones** a la base. Por la red de Turso eso podía tardar de segundos a minutos y, al no ser una transacción, un corte dejaba la carta a medias.

## 2. Cambio
Se calcula todo en memoria (identificadores propios) y se inserta con **una sentencia por tabla** (`createMany`) dentro de **una sola transacción**: categorías, productos, fichas, historial de precios, recetas, líneas de receta, carta, grupos, opciones e incompatibilidades. Resultado: **todo o nada**. Sigue siendo idempotente: no toca platos ni categorías que ya existan y reutiliza las categorías existentes, numerando las nuevas a partir de la última.

## 3. Evidencia
| Medida | Antes | Después |
|---|---|---|
| Peticiones a la base (servidor libSQL local por HTTP, medido 3 veces) | **669** | **16** |
| Tiempo (servidor libSQL local por HTTP) | 4 996 ms | **171 ms** |
| Estimación con la red real de Turso (10–150 ms por petición) | ~7 s a ~100 s | **~0,2 s a ~2,4 s** (a confirmar en Turso real: `scripts/turso-cloud-drill.sh … dev`) |
**Mismo resultado, fila por fila** (`tests/remote.menu-seed.test.ts`): se ejecutan la versión anterior (conservada **solo** para pruebas en `tests/support/demo-legacy.ts`) y la nueva en dos establecimientos y se comparan productos, fichas, categorías y su orden, historial de precios, recetas y sus líneas, carta, grupos, opciones (con su insumo) e incompatibilidades, normalizando identificadores y el usuario que ejecuta. Además: idempotencia, respeto de un plato y una categoría existentes, aislamiento entre establecimientos y, por protocolo remoto, **límite de < 60 peticiones** como guarda contra una regresión. Las 13 pruebas de integración de la carta siguen pasando.

## 4. Límites de ejecución en Vercel (verificados antes de decidir)
- Proyecto `peque-sas` (consulta de solo lectura a Vercel): **Fluid compute activado**, región de funciones `iad1`.
- Documentación oficial de Vercel ([duración máxima](https://vercel.com/docs/functions/configuring-functions/duration), [cambio de límites con Fluid compute](https://vercel.com/changelog/higher-defaults-and-limits-for-vercel-functions-running-fluid-compute)): con Fluid compute la duración **por defecto es 300 s en todos los planes** (Hobby: 300 s por defecto y máximo).
- Conclusión: **no hace falta tocar `maxDuration`** (y no se ha tocado); con 16 peticiones la acción queda muy por debajo del límite incluso con latencia alta.

## 5. Pendiente
Medir con la red real de Turso (paso `dev` del simulacro de Turso Cloud, que ejecuta la suite de integración y, con ella, `remote.menu-seed`, que imprime las peticiones y el tiempo).
