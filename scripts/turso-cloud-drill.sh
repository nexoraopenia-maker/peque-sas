#!/usr/bin/env bash
# Verificaciones contra TURSO CLOUD con la sesión LOCAL de la CLI oficial (turso auth login hecho por el propietario en su terminal). Nunca escribe en producción.
# Uso:  scripts/turso-cloud-drill.sh <nombre-de-la-base-de-produccion-en-turso> <paso> [--dry-run]
#   pasos:  plan        → plan real de la cuenta y su ventana de recuperación (solo lectura)
#           dev         → crea UNA base de DESARROLLO vacía (peques-dev-compat-<fecha>), ejecuta scripts/turso-dev-rehearsal.sh --with-suites (datos ANONIMIZADOS) y la destruye
#           pitr        → crea el PUNTO DE RESTAURACIÓN (copia de producción a un instante pasado: peques-pitr-<fecha>) y demuestra que es una producción válida (se CONSERVA)
#           respaldo    → restaura NUESTRO respaldo cifrado en una base NUEVA de Turso (--from-dump), la compara con el manifiesto y la DESTRUYE (contiene datos reales)
#   --dry-run: muestra los comandos sin ejecutarlos.
# Salvaguardas: la base de producción solo se usa como ORIGEN de lectura (copia a un instante); el script compara su servidor con .env.prod.local para no equivocarse de base;
# los tokens que se crean son de SOLO LECTURA o de 1 día, se guardan en variables o en archivos 600 en un directorio temporal privado y nunca se imprimen.
set -euo pipefail
PROD="${1:-}"; STEP="${2:-}"; DRY=0; [ "${3:-}" = "--dry-run" ] && DRY=1
[ -n "$PROD" ] && [ -n "$STEP" ] || { echo "Uso: scripts/turso-cloud-drill.sh <base-de-produccion> plan|dev|suite|pitr|respaldo [--dry-run]"; exit 1; }
cd "$(dirname "$0")/.."
PROD_ENV="${PROD_ENV:-.env.prod.local}"      # archivo con las credenciales de producción (solo lectura; nunca se imprime)
T="${TURSO_BIN:-$HOME/.local/bin/turso}"
STAMP="$(date -u +%m%d%H%M)"
TMP="$(mktemp -d)"; chmod 700 "$TMP"; trap 'rm -rf "${TMP:?}"; unset TOK_PROD TOK_COPY TOK_BK' EXIT
run() { if [ "$DRY" = 1 ]; then printf '   [simulacro] %s\n' "$*"; else "$@"; fi; }
say() { printf '\n== %s ==\n' "$*"; }
# token/URL de producción desde .env.prod.local (sin imprimir)
prodv() { grep -E "^$1=" "$PROD_ENV" | head -1 | sed -E "s/^$1=//; s/^[\"']//; s/[\"']\$//"; }

say "Sesión y plan (solo lectura)"
if [ "$DRY" = 0 ]; then "$T" auth whoami >/dev/null 2>&1 || { echo "✗ No hay sesión de la CLI. En TU terminal: $T auth login"; exit 1; }; echo "✓ sesión activa de la CLI oficial"; fi
run "$T" plan show
[ "$STEP" = "plan" ] && { echo; echo "La ventana de recuperación depende del plan mostrado: Free 24 h · Developer 10 d · Scaler 30 d · Pro 90 d (docs.turso.tech/features/point-in-time-recovery)."; exit 0; }

say "Identidad de la base de producción (sin imprimir URLs)"
if [ "$DRY" = 0 ]; then
  [ -f "$PROD_ENV" ] || { echo "✗ falta el archivo de producción ($PROD_ENV)"; exit 1; }
  URL_T="$("$T" db show "$PROD" --url)"; URL_E="$(prodv TURSO_DATABASE_URL)"
  H() { node -e 'try{console.log(new URL(process.argv[1].replace(/^libsql:/,"https:")).hostname)}catch{console.log(process.argv[1])}' "$1"; }
  [ "$(H "$URL_T")" = "$(H "$URL_E")" ] || { echo "✗ «${PROD}» NO es la base de .env.prod.local. Abortado."; exit 1; }
  echo "✓ «${PROD}» es la base de producción de .env.prod.local (mismo servidor)"
fi

case "$STEP" in
dev)
  NAME="peques-dev-compat-$STAMP"
  say "Base de DESARROLLO nueva: $NAME"
  run "$T" db create "$NAME" --wait
  [ "$DRY" = 0 ] && trap 'echo "== Destruir la base de desarrollo $NAME (también si algo falló) =="; "$T" db destroy "$NAME" --yes >/dev/null 2>&1 && echo "✓ destruida"; rm -rf "${TMP:?}"' EXIT
  if [ "$DRY" = 0 ]; then
    { echo "TURSO_DATABASE_URL=$("$T" db show "$NAME" --url)"; echo "TURSO_AUTH_TOKEN=$("$T" db tokens create "$NAME" -e 1d)"; } > "$TMP/dev.env"; chmod 600 "$TMP/dev.env"
  fi
  run scripts/turso-dev-rehearsal.sh "$TMP/dev.env" --with-suites
  ;;
suite)
  NAME="peques-dev-suite-$STAMP"
  say "Base de DESARROLLO nueva para la suite: $NAME"
  run "$T" db create "$NAME" --wait
  [ "$DRY" = 0 ] && trap 'echo "== Destruir la base de desarrollo $NAME (también si algo falló) =="; "$T" db destroy "$NAME" --yes >/dev/null 2>&1 && echo "✓ destruida"; rm -rf "${TMP:?}"' EXIT
  if [ "$DRY" = 0 ]; then
    { echo "TURSO_DATABASE_URL=$("$T" db show "$NAME" --url)"; echo "TURSO_AUTH_TOKEN=$("$T" db tokens create "$NAME" -e 1d)"; } > "$TMP/dev.env"; chmod 600 "$TMP/dev.env"
    say "Red y transacciones HTTP (antes de la suite)"; node --env-file="$TMP/dev.env" scripts/turso-probe.mjs
    say "Esquema: las 34 migraciones"; S0=$(date +%s); node --env-file="$TMP/dev.env" scripts/db-migrate.mjs | tail -1; echo "   ($(( $(date +%s) - S0 )) s)"
    LOGF="$HOME/peque-sas-backups/ensayos/turso-suite-$(date -u +%Y%m%dT%H%M%SZ).log"; mkdir -p "$(dirname "$LOGF")"; chmod 700 "$(dirname "$LOGF")"
    say "Suite de integración COMPLETA por la red real (registro: $LOGF)"; S0=$(date +%s)
    # entorno de pruebas COMPLETO (.env.local: AUTH_SECRET, APP_URL, CRON_SECRET…) y, encima, la base de desarrollo (el último archivo manda)
    RUN_REMOTE_TESTS=1 node --env-file=.env.local --env-file="$TMP/dev.env" node_modules/vitest/vitest.mjs run ${SUITE_FILES:-remote} --no-file-parallelism --reporter=verbose > "$LOGF" 2>&1 || true
    echo "   duración: $(( ($(date +%s) - S0) / 60 )) min"; sed 's/\x1b\[[0-9;]*m//g' "$LOGF" | grep -E "Test Files|Tests " | tail -2
    say "Red y transacciones HTTP (después de la suite)"; node --env-file="$TMP/dev.env" scripts/turso-probe.mjs 2>/dev/null | head -1 || true
  fi
  ;;
pitr)
  NAME="peques-pitr-$STAMP"
  TS="$(date -u -v-5M +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -d '5 minutes ago' +%Y-%m-%dT%H:%M:%SZ)"
  say "Punto de restauración: copia de «${PROD}» tal como estaba en $TS → $NAME (base NUEVA; producción no se toca)"
  run "$T" db create "$NAME" --from-db "$PROD" --timestamp "$TS" --wait
  if [ "$DRY" = 0 ]; then
    export TOK_COPY="$("$T" db tokens create "$NAME" -r -e 1d)"; URL_COPY="$("$T" db show "$NAME" --url)"
    export TOK_PROD="$(prodv TURSO_AUTH_TOKEN)"
    say "La copia es una producción VÁLIDA (verificación previa contra la copia, solo lectura)"
    { echo "TURSO_DATABASE_URL=$URL_COPY"; echo "TURSO_AUTH_TOKEN=$TOK_COPY"; } > "$TMP/copy.env"; chmod 600 "$TMP/copy.env"
    node --env-file="$TMP/copy.env" scripts/prod-preflight.mjs --phase=pre --expect-commit="$(git rev-parse --short HEAD)" | grep -E "✓|✗|CRITERIOS|NO CONTINUAR" | grep -vE "árbol|commit " || true
    say "Copia ⟷ producción actual (solo lectura; las tablas de actividad pueden diferir por los 5 minutos)"
    node scripts/db-compare.mjs --a="$URL_COPY" --a-token-env=TOK_COPY --b="$(prodv TURSO_DATABASE_URL)" --b-token-env=TOK_PROD --ignore=LoginAttempt,AuditLog,ImpersonationEvent || echo "   (diferencias por actividad entre el instante elegido y ahora: revisar arriba qué tablas)"
  fi
  echo; echo "Punto de restauración CONSERVADO: $NAME (cuenta como una base de tu plan). Para recuperar: apuntar TURSO_DATABASE_URL/TURSO_AUTH_TOKEN de Production a esa base y volver a desplegar (docs/RECUPERACION_TURSO.md §4). Para borrarlo: $T db destroy $NAME --yes"
  ;;
respaldo)
  NAME="peques-restore-file-$STAMP"; NAME2="peques-restore-sql-$STAMP"
  BK="$HOME/peque-sas-backups/produccion/20261218T144437Z.tar.enc"; KEY="peque-sas-backup-produccion-20261218T144437Z"
  [ "$DRY" = 0 ] && trap 'echo "== Destruir las bases restauradas (contienen datos reales) =="; for n in "$NAME" "$NAME2"; do "$T" db destroy "$n" --yes >/dev/null 2>&1 && echo "✓ $n destruida"; done; rm -rf "${TMP:?}"' EXIT
  say "Descifrar NUESTRO respaldo con la clave del Llavero (directorio temporal privado)"
  if [ "$DRY" = 0 ]; then S0=$(date +%s); BKPASS="$(security find-generic-password -a "$USER" -s "$KEY" -w)" openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BKPASS -in "$BK" | tar -xf - -C "$TMP"; echo "   ($(( $(date +%s) - S0 )) s)"
    node scripts/db-backup-verify.mjs "$TMP/20261218T144437Z" --migrations-upto=0025_time_accounts | grep -E "RESPALDO|VERIFICACIÓN" ; fi
  verify() {   # $1 = nombre de la base restaurada
    export TOK_BK="$("$T" db tokens create "$1" -r -e 1d)"; local U; U="$("$T" db show "$1" --url)"
    echo "-- comparación de las 78 tablas con el respaldo descifrado"; S0=$(date +%s)
    node scripts/db-compare.mjs --a="file:$TMP/20261218T144437Z/backup.db" --b="$U" --b-token-env=TOK_BK || echo "✗ DIFERENCIAS"
    echo "   ($(( $(date +%s) - S0 )) s)"
    echo "-- integridad, claves foráneas, migraciones y esquema (solo lectura)"
    { echo "TURSO_DATABASE_URL=$U"; echo "TURSO_AUTH_TOKEN=$TOK_BK"; } > "$TMP/bk.env"; chmod 600 "$TMP/bk.env"
    node --env-file="$TMP/bk.env" scripts/prod-preflight.mjs --phase=pre --expect-commit="$(git rev-parse --short HEAD)" | grep -E "integrity|migraciones registradas|tablas \(|huella" || true
  }
  say "(a) Restauración desde el ARCHIVO SQLite (turso db create --from-file): $NAME"
  S0=$(date +%s); run "$T" db create "$NAME" --from-file "$TMP/20261218T144437Z/backup.db" --wait; echo "   creación: $(( $(date +%s) - S0 )) s"
  [ "$DRY" = 0 ] && verify "$NAME"
  say "(b) Restauración desde el VOLCADO SQL por el protocolo de la aplicación (db-restore en una base vacía): $NAME2"
  run "$T" db create "$NAME2" --wait
  if [ "$DRY" = 0 ]; then export TOK_RW="$("$T" db tokens create "$NAME2" -e 1d)"; S0=$(date +%s); node scripts/db-restore.mjs "$TMP/20261218T144437Z/backup.sql" "$("$T" db show "$NAME2" --url)" --token-env=TOK_RW; echo "   restauración: $(( $(date +%s) - S0 )) s"; unset TOK_RW; verify "$NAME2"; fi
  ;;
*) echo "Paso desconocido: $STEP"; exit 1;;
esac
