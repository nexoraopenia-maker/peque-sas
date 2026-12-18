# Custodia de la clave del respaldo cifrado de producción

**Regla:** la clave **nunca** está en el repositorio, en documentos, en variables de entorno persistentes, en registros ni en el chat. Este documento describe **dónde está y cómo se usa**, sin contenerla.

## 1. Dónde está
| Elemento | Ubicación |
|---|---|
| Respaldo cifrado | `~/peque-sas-backups/produccion/20261218T144437Z.tar.enc` (AES-256-CBC, PBKDF2 600 000 iteraciones, sal aleatoria; fuera del repositorio; permisos `0600`) |
| Huella del cifrado | `20261218T144437Z.tar.enc.sha256` (al lado) |
| Metadatos NO sensibles | `20261218T144437Z.referencia/` (manifiesto con conteos y huellas, verificación, instrucciones) |
| **Clave** | **Llavero de macOS** del usuario del equipo: elemento `peque-sas-backup-produccion-20261218T144437Z` (cuenta = usuario del equipo). Solo ahí. |

## 2. Uso (sin que la clave aparezca en pantalla ni en el historial)
```bash
export BKPASS="$(security find-generic-password -a "$USER" -s peque-sas-backup-produccion-20261218T144437Z -w)"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BKPASS -in ~/peque-sas-backups/produccion/20261218T144437Z.tar.enc | tar -xf - -C <directorio_temporal_privado>
unset BKPASS
```
- `-pass env:` evita que la clave aparezca en la lista de procesos; `$(…)` evita que quede escrita en el historial del shell.
- Descifrar **solo** a un directorio temporal `chmod 700` y borrarlo al terminar (los scripts del proyecto ya lo hacen con `trap`).
- Para cada **respaldo nuevo** (p. ej. el inmediatamente anterior a la intervención): generar una clave nueva aleatoria (`openssl rand -base64 33`) directamente al Llavero con un nombre que incluya la fecha del respaldo, sin mostrarla.

## 3. Responsabilidades del propietario (pendientes)
1. Copiar la clave a tu **gestor de contraseñas** (desde el Llavero: Acceso a Llaveros → buscar el nombre → mostrar contraseña). Si se pierde el Llavero, el respaldo es irrecuperable.
2. Guardar una copia del `.tar.enc` **fuera de este equipo** (disco cifrado o almacenamiento propio), nunca en el repositorio ni en servicios no autorizados.
3. Decidir quién más puede conocer la clave (recomendado: nadie más que tú, o un custodio de respaldo).

## 4. Verificación hecha (18/12/2026, sin mostrar la clave; solo recuentos)
| Lugar revisado | Coincidencias con la clave |
|---|---|
| Repositorio (worktree de integración, 745 archivos) | **0** |
| Repositorio principal (676 archivos) | **0** |
| Historial de git de todas las ramas | **0** commits |
| `~/peque-sas-backups` (10 archivos) | **0** |
| Temporales de las sesiones (`/private/tmp/claude-501`, ~904 000 archivos) | **0** |
| Transcripciones y salidas de tareas de las sesiones de Claude del proyecto | **0** |
| `~/.zsh_history` | **0** (no existen otros historiales) |
El escaneo leyó la clave del Llavero en memoria y solo imprimió recuentos.
