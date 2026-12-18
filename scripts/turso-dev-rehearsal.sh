#!/usr/bin/env bash
# Ensayo COMPLETO de la actualización contra una base Turso REAL **NO PRODUCTIVA** (de desarrollo). Nunca toca producción ni imprime credenciales.
# Uso:  scripts/turso-dev-rehearsal.sh <archivo_env_dev> [--anon-sql=<volcado_anonimizado.sql>] [--with-suites]
#   <archivo_env_dev>: archivo local con permisos 600 que contiene SOLO  TURSO_DATABASE_URL=…  y  TURSO_AUTH_TOKEN=…  de una base de DESARROLLO (nombre con «dev»/«test»/«staging»).
# Qué hace (en este orden, parando ante el primer fallo):
#   0) salvaguardas: permisos 600 · el nombre indica desarrollo · NO es la base de producción (se compara con .env.prod.local sin imprimir nada) · la base está VACÍA
#   1) latencia real (10 consultas) — informativo
#   2) carga en la base de desarrollo el estado de producción ANONIMIZADO (de --anon-sql, o generado desde el respaldo cifrado con la clave del Llavero)
#   3) verificación previa (prod-preflight --phase=pre sin /api/health) y ensayo por el protocolo real (rehearse-remote.mjs: fallo inyectado, concurrencia, interrupción, reversión, reaplicación)
#   4) herramientas de la intervención: reversión guiada → aplicación guiada con comprobaciones → verificación posterior → control de reversión → comparación con una copia
#   5) (opcional) --with-suites: la suite de integración de la aplicación contra esa base
# Al terminar muestra un RESUMEN sin datos sensibles que puedes copiar tal cual. Después borra la base de desarrollo y revoca el token (ver docs/PRUEBA_TURSO_REAL.md).
set -euo pipefail
ENVF="${1:-}"; shift || true
ANON=""; SUITES=0
for a in "$@"; do case "$a" in --anon-sql=*) ANON="${a#--anon-sql=}";; --with-suites) SUITES=1;; *) echo "Opción desconocida: $a"; exit 1;; esac; done
[ -n "$ENVF" ] && [ -f "$ENVF" ] || { echo "Uso: scripts/turso-dev-rehearsal.sh <archivo_env_dev> [--anon-sql=…] [--with-suites]"; exit 1; }
cd "$(dirname "$0")/.."
RUN() { node --env-file="$ENVF" "$@"; }
RUNM() { node --env-file="$ENVF" --input-type=module "$@"; }
getv() { grep -E "^$1=" "$ENVF" | head -1 | sed -E "s/^$1=//; s/^[\"']//; s/[\"']\$//"; }
step() { printf '\n== %s ==\n' "$*"; }

step "0) Salvaguardas"
PERM=$(stat -f '%Lp' "$ENVF" 2>/dev/null || stat -c '%a' "$ENVF")
[ "$PERM" = "600" ] || { echo "✗ El archivo debe tener permisos 600 (ahora $PERM). Ejecuta: chmod 600 \"$ENVF\""; exit 1; }
PROD_ENV="${PROD_ENV:-.env.prod.local}" node --env-file="$ENVF" --input-type=module - <<'EOF'
import { readFileSync, existsSync } from "node:fs";
const url = process.env.TURSO_DATABASE_URL ?? "";
const local = /^(https?|wss?):\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(url);
const fail = (m) => { console.error(`✗ ${m}`); process.exit(1); };
if (!url) fail("El archivo no define TURSO_DATABASE_URL.");
if (!local && !process.env.TURSO_AUTH_TOKEN) fail("El archivo no define TURSO_AUTH_TOKEN.");
if (!local && !/(dev|test|staging)/i.test(url)) fail("El nombre de la base NO indica desarrollo (debe contener dev, test o staging). Abortado.");
let prod = "";
const PE = process.env.PROD_ENV || ".env.prod.local";
if (!existsSync(PE)) fail(`No encuentro el archivo de producción (${PE}) para comprobar que NO es esa base. Define PROD_ENV.`);
{ const m = /^TURSO_DATABASE_URL=["']?([^"'\n]+)/m.exec(readFileSync(PE, "utf8")); prod = m?.[1] ?? ""; }
if (prod && prod === url) fail("Esta base es la de PRODUCCIÓN. Abortado.");
const host = (u) => { try { return new URL(u.replace(/^libsql:/, "https:")).hostname; } catch { return u; } };
if (prod && host(prod) === host(url)) fail("Esta base tiene el mismo servidor que la de PRODUCCIÓN. Abortado.");
console.log(`✓ archivo 600 · ${local ? "servidor local" : "base de desarrollo (nombre con dev/test/staging)"} · distinta de producción · credenciales presentes (no se muestran)`);
EOF
export TOK_DEV="$(getv TURSO_AUTH_TOKEN)"
URL_DEV="$(getv TURSO_DATABASE_URL)"
TOKARG=(); [ -n "$TOK_DEV" ] && TOKARG=(--token-env=TOK_DEV)      # en una base local sin token no se pasa
trap 'unset TOK_DEV; [ -n "${TMP:-}" ] && rm -rf "$TMP"' EXIT
EMPTY=$(RUNM - <<'EOF'
import { createClient } from "@libsql/client";
const c = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
console.log((await c.execute(`SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)).rows[0].n); c.close();
EOF
)
[ "$EMPTY" = "0" ] || { echo "✗ La base de desarrollo NO está vacía ($EMPTY tablas). Crea una nueva (docs/PRUEBA_TURSO_REAL.md)."; exit 1; }
echo "✓ la base de desarrollo está vacía"

step "1) Latencia real a la base (10 consultas)"
RUNM - <<'EOF'
import { createClient } from "@libsql/client";
const c = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
const t = []; for (let i = 0; i < 10; i++) { const s = performance.now(); await c.execute("SELECT 1"); t.push(performance.now() - s); }
t.sort((a, b) => a - b); console.log(`latencia de una consulta: mediana ${Math.round(t[5])} ms, máxima ${Math.round(t[9])} ms`); c.close();
EOF

step "2) Estado de producción ANONIMIZADO en la base de desarrollo"
TMP="$(mktemp -d)"; chmod 700 "$TMP"
if [ -z "$ANON" ]; then
  KEY="peque-sas-backup-produccion-20261218T144437Z"
  BK="$HOME/peque-sas-backups/produccion/20261218T144437Z.tar.enc"
  [ -f "$BK" ] || { echo "✗ No encuentro $BK. Pasa --anon-sql=<volcado anonimizado>."; exit 1; }
  BKPASS="$(security find-generic-password -a "$USER" -s "$KEY" -w)" openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BKPASS -in "$BK" | tar -xf - -C "$TMP"
  cp "$TMP"/20261218T144437Z/backup.db "$TMP/src.db"; echo "TURSO_DATABASE_URL=file:$TMP/src.db" > "$TMP/src.env"
  env -u TURSO_DATABASE_URL -u TURSO_AUTH_TOKEN node scripts/rehearse-migration.mjs 0034_account_move_hardening "$TMP/ens" "$TMP/src.env" --from=0026_ludoteca_v2 | grep -cE '^✓' | sed 's/^/pasos correctos del ensayo local: /'
  rm -rf "$TMP"/20261218T144437Z "$TMP/src.db" "$TMP/src.env"                      # fuera los datos reales en claro
  env -u TURSO_AUTH_TOKEN TURSO_DATABASE_URL="file:$TMP/ens/original.db" node scripts/db-backup.mjs "$TMP/bk" | grep -E "Respaldo escrito" | cut -c1-60
  ANON="$(ls -d "$TMP"/bk/*/ | head -1)backup.sql"
fi
node scripts/db-restore.mjs "$ANON" "$URL_DEV" ${TOKARG[@]+"${TOKARG[@]}"}

step "3) Verificación previa y ensayo por el protocolo real"
COMMIT="$(git rev-parse --short HEAD)"
RUN scripts/prod-preflight.mjs --phase=pre --expect-commit="$COMMIT" | tail -12 || true     # si el árbol no está limpio, esta línea lo indica con ✗
node scripts/rehearse-remote.mjs "$URL_DEV" ${TOKARG[@]+"${TOKARG[@]}"} --out="$TMP/remoto.json" | grep -E "Servidor|✗|TODO CORRECTO|FALLÓ|interrumpido|latencia máx" | cut -c1-170

step "4) Herramientas de la intervención sobre la base real de desarrollo"
RUN scripts/db-rollback-guarded.mjs --to=0026_ludoteca_v2 --execute | tail -3 | cut -c1-170
RUN scripts/db-apply-guarded.mjs --execute | cut -c1-170
RUN scripts/prod-preflight.mjs --phase=post --expect-commit="$COMMIT" | tail -9 | cut -c1-170 || true
RUN scripts/db-rollback-check.mjs | tail -3 || true

if [ "$SUITES" = "1" ]; then
  step "5) Suite de integración de la aplicación contra la base de desarrollo"
  LOGF="${SUITE_LOG:-$HOME/peque-sas-backups/ensayos/turso-dev-suite-$(date -u +%Y%m%dT%H%M%SZ).log}"; mkdir -p "$(dirname "$LOGF")"      # salida COMPLETA (sin datos sensibles) fuera del repo
  RUN_REMOTE_TESTS=1 node --env-file="$ENVF" node_modules/vitest/vitest.mjs run remote --no-file-parallelism --reporter=verbose 2>&1 | sed 's/\x1b\[[0-9;]*m//g' > "$LOGF" || true
  echo "registro completo de la suite: $LOGF"; grep -E "Test Files|Tests " "$LOGF" | tail -2; grep -E "^ FAIL " "$LOGF" | sed -E 's/ > .*//' | sort | uniq -c | head -40
fi
step "RESUMEN (sin datos sensibles; puedes copiarlo)"
echo "commit: $COMMIT · $(date -u +%FT%TZ)"
echo "Ensayo en Turso real de DESARROLLO terminado. Revisa que arriba no haya ningún ✗. Recuerda borrar la base y revocar el token."
