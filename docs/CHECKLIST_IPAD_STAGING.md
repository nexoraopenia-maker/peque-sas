# Checklist corto — prueba manual en iPad / Safari FÍSICO (`integracion/v2-staging`)

Todo lo automatizado corrió en WebKit **emulado** (motor de Safari, no el dispositivo). Esto es lo que solo se puede comprobar en el iPad real.
Usar un establecimiento de PRUEBA con turno de caja abierto, no uno con clientes reales. Marcar ✔ / ✘ y anotar iOS/iPadOS y el modelo.

1. **Vertical y horizontal** (Cafetería y mesas → tocar una mesa o «Nuevo pedido para llevar»)
   - [ ] La barra del pedido («N ítems · S/ X» + botones) queda pegada al borde inferior del cajón y a la vista al deslizar toda la carta, en vertical y en horizontal.
   - [ ] No la tapa el indicador de inicio de iPadOS (franja inferior) ni queda un hueco debajo.
   - [ ] Al girar el iPad con el cajón abierto no se pierde el pedido armado ni se desborda nada hacia los lados.
   - [ ] La última fila de productos se puede tocar (no queda detrás de la barra).

2. **Teclado sobre la nota**
   - [ ] Con el teclado en pantalla abierto en «Nota de <producto>» y en «Nota para cocina», el campo enfocado sigue visible y la barra no lo tapa.
   - [ ] Al cerrar el teclado, la barra vuelve a su sitio.

3. **Cocina al bloquear / desbloquear**
   - [ ] Con `/kitchen` abierta, bloquear el iPad 1 minuto y desbloquear: la pantalla se actualiza sola y el indicador «Actualizado…» no queda congelado (si queda, «Actualizar ahora» funciona).
   - [ ] Una comanda nueva enviada desde otro dispositivo aparece sin recargar a mano.
   - [ ] «Despachar» (1 toque) funciona y la comanda desaparece de la cola.

4. **Impresión y descargas**
   - [ ] Ticket de ludoteca (PDF), comanda de cocina («Imprimir») y comprobante: abren o se descargan con nombre legible (con acentos) y contenido correcto.
   - [ ] CSV de reportes y de caja por áreas se descargan desde Safari y se abren en Archivos.
   - [ ] Plantilla Excel/CSV de «Importar carta» se descarga.
   - [ ] (Cuando se integre SUNAT directa) XML y CDR deben bajar igual; hoy solo existe la descarga de PDF/XML de facturas.

5. **Doble cobro** (el que más importa)
   - [ ] «Cobrar ahora» / «Enviar a caja»: tocar dos veces rápido crea UNA sola comanda y abre la cuenta en el cobro SIN haber cobrado nada todavía.
   - [ ] En la cuenta, tocar «Cobrar» dos veces seguidas genera UNA sola venta; volver atrás (←) y reintentar no permite cobrar de nuevo (la cuenta figura «Cerrada»).
   - [ ] Cobrar desde la cola («Cobrar ahora · S/ X») y luego intentar «Enviar a caja»/cobrar la misma cuenta en otra pestaña: el segundo intento se rechaza.
   - [ ] «Cargar a cuenta» (niño o evento) no cobra en el momento y la cuenta de destino se cobra una sola vez con su salida o cierre.
   - [ ] Sin turno de caja abierto, «Enviar a caja» / «Cobrar ahora» aparecen desactivados con el aviso; «Enviar pedido» sigue disponible.

6. **Entrada del mozo y app instalada**
   - [ ] Recepción sin «Usar la caja» entra directo a Cafetería y mesas al iniciar sesión y desde el ícono de la app instalada (`start_url` `/inicio`).
   - [ ] Recepción con caja sigue entrando al Dashboard.
