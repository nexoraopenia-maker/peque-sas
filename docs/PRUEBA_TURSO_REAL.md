# Prueba contra Turso REAL no productivo — guía para ejecutarla tú (sin credenciales por el chat)

> **Actualización (18/12/2026, noche):** la CLI oficial ya está instalada para tu usuario en `~/.local/bin/turso` (binario del release oficial v1.0.34, SHA-256 verificado). Basta con que inicies sesión en **tu** terminal: `~/.local/bin/turso auth login`. Después, todo (plan, base de desarrollo con ensayo completo, punto de restauración y restauración del respaldo propio) lo ejecuta `scripts/turso-cloud-drill.sh <base-de-produccion> plan|dev|pitr|respaldo` sin que ninguna credencial pase por el chat.

**Estado: PENDIENTE.** No se ha creado ninguna base en Turso ni se ha usado ninguna credencial. Todo lo demás (servidor libSQL oficial en local, protocolo remoto, latencia simulada) está probado; **esta prueba cierra la única brecha que queda**: la red real, TLS/autenticación y los límites de Turso Cloud.
**Producción no interviene en ningún paso.** La base de prueba es **nueva, de desarrollo y vacía**; el script se niega a ejecutarse si el archivo no tiene permisos `600`, si el nombre de la base no contiene `dev`/`test`/`staging`, si coincide con la de producción (compara con `.env.prod.local` sin imprimir nada) o si la base no está vacía.

## 1. Qué cuesta y qué crea
- Una base **nueva** `peques-dev-compat` en tu cuenta de Turso (usa **una de las bases** del plan; según la página de precios, el plan Free incluye 100 bases y 5 GB y empezar no pide tarjeta; **compruébalo en tu panel**: si tu plan fuera de pago, **no la crees** y dímelo).
- Un token de acceso **de esa base** (de corta duración).
- Nada en Vercel, nada en GitHub, nada de producción.

## 2. Opción A — iniciar sesión tú con la CLI oficial (recomendada)
Todo en **tu terminal**; ningún valor pasa por el chat.
```bash
# 1) Instalar la CLI oficial e iniciar sesión (abre el navegador; la contraseña la escribes tú ahí)
brew install tursodatabase/tap/turso
turso auth login

# 2) Ver tu plan y tus bases (solo para confirmar que NO vas a tocar producción)
turso org list
turso db list

# 3) Crear la base NUEVA de desarrollo (nombre con «dev»; misma región que producción si la conoces: turso db show <prod> --regions)
turso db create peques-dev-compat

# 4) Guardar URL y token en un archivo PROTEGIDO (permisos 600), sin mostrarlos en pantalla
umask 077; mkdir -p ~/peque-sas-secrets
{ echo "TURSO_DATABASE_URL=$(turso db show peques-dev-compat --url)"
  echo "TURSO_AUTH_TOKEN=$(turso db tokens create peques-dev-compat --expiration 7d)"; } > ~/peque-sas-secrets/turso-dev.env
chmod 600 ~/peque-sas-secrets/turso-dev.env
ls -l ~/peque-sas-secrets/turso-dev.env        # debe empezar por -rw-------
```
Después, en el repositorio (rama `v2-10-integracion`, árbol limpio):
```bash
scripts/turso-dev-rehearsal.sh ~/peque-sas-secrets/turso-dev.env --with-suites
```
Tarda unos minutos (la suite de integración por red real es la parte larga). Termina con un **RESUMEN sin datos sensibles** que puedes pegarme tal cual; solo busca si aparece algún `✗`.

## 3. Opción B — me das un archivo protegido de desarrollo
Si prefieres que lo ejecute yo: crea tú el archivo del paso 4 de la opción A (o, sin CLI, copia la URL y el token **desde el panel web de Turso** a `~/peque-sas-secrets/turso-dev.env` con un editor, formato `CLAVE=valor`, una por línea, y `chmod 600`). **Dime solo la ruta del archivo**, nunca su contenido; lo leo con `--env-file`, el script no imprime las credenciales y lo único que guardo es el resultado. Esta opción necesita que me indiques expresamente que la ejecute.

## 4. Qué hace el script (en orden; se detiene ante el primer fallo)
| Paso | Qué comprueba |
|---|---|
| 0 Salvaguardas | Permisos `600` · nombre de desarrollo · no es producción (ni el mismo servidor) · la base está vacía |
| 1 Latencia | Mediana y máxima reales de una consulta (alimenta el tiempo estimado del procedimiento) |
| 2 Datos | Carga el **estado de producción ANONIMIZADO** (se genera desde el respaldo cifrado con la clave del Llavero y se borra el texto en claro; o usa `--anon-sql=<volcado>` si ya tienes uno) |
| 3 Previa y protocolo real | `prod-preflight --phase=pre` y `rehearse-remote.mjs`: fallo inyectado en cada migración, escrituras concurrentes, interrupción del cliente a mitad de un lote, reversión escalonada, reaplicación — **sobre la red y el servidor reales** |
| 4 Herramientas | Reversión guiada → aplicación guiada (una a una con comprobaciones) → verificación posterior → control de reversión |
| 5 (opcional `--with-suites`) | La suite de integración de la aplicación completa contra esa base |
**Qué es lo nuevo frente a lo ya probado en local:** latencia real, TLS y token, límites de Turso (tamaño de petición, filas leídas/escritas, tiempo de transacción), comportamiento de las claves foráneas y de las transacciones en la nube.

## 5. Después
```bash
turso db destroy peques-dev-compat                     # borra la base de desarrollo
shred -u ~/peque-sas-secrets/turso-dev.env 2>/dev/null || rm -P ~/peque-sas-secrets/turso-dev.env
```
(el token caduca solo a los 7 días y deja de servir al destruir la base). Si prefieres conservar la base para vistas previas de Vercel, **no** configures variables en Vercel sin hablarlo antes: es una decisión aparte.

## 6. Cómo interpretar el resultado
- Todo `✓` y `TODO CORRECTO`: la brecha de «Turso real» queda cerrada y puede pasar a la matriz GO como **cumplida**.
- Un `✗` en latencia/lentitud (una migración > 20 s) o en la interrupción del cliente: **NO-GO** hasta analizarlo (puede cambiar el procedimiento).
- Un `✗` en la suite de integración: ver si es por red (tiempos de espera) o real; se repite aislado y se conservan ambos resultados.
