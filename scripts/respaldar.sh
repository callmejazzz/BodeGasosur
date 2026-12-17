#!/usr/bin/env bash
# Respaldo de la base cada 3 horas, desde el cron de bodegasosur-ops (docs/05 §8).
#
# pg_dump de los tres esquemas propios, cifrado al vuelo con la llave pública poscuántica de age
# (la base nunca toca el disco sin cifrar) y subido a Backblaze B2 por su API S3. La
# llave de B2 solo escribe. Cada copia va al bucket de cada 3 horas; la de las 00:00 de
# la Ciudad de México también al diario, y la del día 1, también al mensual.
#
# Avisa a Healthchecks al empezar y al terminar, con el código de salida. Nunca
# registra la URL de la base, las llaves ni la URL del latido.
#
# Uso:  bash scripts/respaldar.sh                  (el cron)
#       bash scripts/respaldar.sh --todos          (a los tres buckets; para probar la configuración)
#       bash scripts/respaldar.sh --local <dir>    (sin subir ni avisar: deja el archivo cifrado en <dir>)
#
# Salidas: 0 completo · 1 configuración · 2 respaldo o cifrado · 3 subida
set -euo pipefail

modo=cron
case "${1:-}" in
  "") ;;
  --todos) modo=todos ;;
  --local) modo=local; salida_local="${2:?Indica la carpeta de --local}" ;;
  *) echo "[respaldo] opción desconocida: $1" >&2; exit 1 ;;
esac

temporal="$(mktemp -d)"
latido=""
resumen=""
inicio=$SECONDS

latir() {
  [[ -n "$latido" ]] || return 0
  curl -fsS -m 10 --retry 3 --data-raw "$2" -o /dev/null "$latido/$1" 2>/dev/null \
    || echo "[respaldo] no se pudo avisar a Healthchecks" >&2
}

terminar() {
  local codigo=$?
  rm -rf "$temporal"
  latir "$codigo" "${resumen:-salida $codigo}"
  exit "$codigo"
}
trap terminar EXIT

fallar() {
  resumen="$2"
  echo "[respaldo] $2" >&2
  exit "$1"
}

# --- Configuración ---

# El latido va primero: los errores de configuración también llegan a Healthchecks.
if [[ "$modo" != local && "${LATIDO_RESPALDO_URL:-}" == https://* ]]; then
  latido="${LATIDO_RESPALDO_URL%/}"
fi

falta=()
for variable in DATABASE_URL_MIGRACIONES RESPALDO_DESTINATARIO_AGE; do
  [[ -n "${!variable:-}" ]] || falta+=("$variable")
done
if [[ "$modo" != local ]]; then
  for variable in RESPALDO_S3_ENDPOINT RESPALDO_S3_REGION RESPALDO_S3_ACCESS_KEY_ID RESPALDO_S3_SECRET_ACCESS_KEY \
    RESPALDO_BUCKET_HORA RESPALDO_BUCKET_DIA RESPALDO_BUCKET_MES LATIDO_RESPALDO_URL; do
    [[ -n "${!variable:-}" ]] || falta+=("$variable")
  done
fi
(( ${#falta[@]} == 0 )) || fallar 1 "faltan variables: ${falta[*]}"

[[ "$RESPALDO_DESTINATARIO_AGE" == age1pq1* ]] || fallar 1 "RESPALDO_DESTINATARIO_AGE no es una llave pública poscuántica de age (age1pq1…)"

if [[ "$modo" != local ]]; then
  [[ "$LATIDO_RESPALDO_URL" == https://* ]] || fallar 1 "LATIDO_RESPALDO_URL no usa https"
  [[ "$RESPALDO_S3_ENDPOINT" == https://* ]] || fallar 1 "RESPALDO_S3_ENDPOINT no usa https"
  for variable in RESPALDO_BUCKET_HORA RESPALDO_BUCKET_DIA RESPALDO_BUCKET_MES; do
    [[ "${!variable}" =~ ^[a-z0-9][a-z0-9-]{4,61}[a-z0-9]$ ]] || fallar 1 "$variable no es un nombre de bucket válido"
  done
  latir start ""
fi

# pg_dump no acepta parámetros de Prisma (schema=). Fuera de la máquina, solo con verify-full.
# La contraseña va en PGPASSWORD: en los argumentos la vería cualquier proceso del contenedor.
leer_url='
  let u;
  try { u = new URL(process.env.DATABASE_URL_MIGRACIONES); } catch { console.error("DATABASE_URL_MIGRACIONES no es una URL válida"); process.exit(1); }
  if (process.argv[1] === "clave") { process.stdout.write(decodeURIComponent(u.password)); process.exit(0); }
  u.searchParams.delete("schema");
  const local = ["localhost", "127.0.0.1", "host.docker.internal"].includes(u.hostname);
  if (!local && u.searchParams.get("sslmode") !== "verify-full") { console.error("DATABASE_URL_MIGRACIONES tiene que usar sslmode=verify-full"); process.exit(1); }
  u.password = "";
  process.stdout.write(u.toString());
'
url_pg="$(node -e "$leer_url" url 2> "$temporal/url.err")" || fallar 1 "$(cat "$temporal/url.err")"
clave_pg="$(node -e "$leer_url" clave)"

# --- Respaldo y cifrado ---

clave="bodegasosur-$(date -u +%Y%m%dT%H%M%SZ).dump.age"
cifrado="$temporal/$clave"

set +e
PGPASSWORD="$clave_pg" pg_dump --dbname="$url_pg" --format=custom --no-password --lock-wait-timeout=30s \
    --schema=public --schema=seguridad --schema=catalogo_gasosur 2> "$temporal/pg_dump.err" \
  | age --encrypt --recipient "$RESPALDO_DESTINATARIO_AGE" --output "$cifrado" 2> "$temporal/age.err"
estados=("${PIPESTATUS[@]}")
set -e
unset url_pg clave_pg
(( estados[0] == 0 )) || fallar 2 "pg_dump falló: $(tail -n 2 "$temporal/pg_dump.err" | tr '\n' ' ')"
(( estados[1] == 0 )) || fallar 2 "age falló: $(tail -n 2 "$temporal/age.err" | tr '\n' ' ')"

bytes=$(wc -c < "$cifrado" | tr -d ' ')
(( bytes > 1024 )) || fallar 2 "el respaldo cifrado pesa solo $bytes bytes"
tamanio="$(awk -v b="$bytes" 'BEGIN { printf "%.2f MB", b / 1000000 }')"

if [[ "$modo" == local ]]; then
  mkdir -p "$salida_local"
  cp "$cifrado" "$salida_local/$clave"
  resumen="$clave: $tamanio en $salida_local, sin subir"
  echo "[respaldo] $resumen"
  exit 0
fi

# --- Subida a B2 ---

hora_local="$(TZ=America/Mexico_City date +%H)"
dia_local="$(TZ=America/Mexico_City date +%d)"
niveles=(hora)
if [[ "$modo" == todos || "$hora_local" == 00 ]]; then niveles+=(dia); fi
if [[ "$modo" == todos || ( "$hora_local" == 00 && "$dia_local" == 01 ) ]]; then niveles+=(mes); fi

sha256="$(sha256sum "$cifrado" | cut -d ' ' -f 1)"
md5="$(openssl dgst -md5 -binary "$cifrado" | base64)"

# Las credenciales van por la entrada estándar de curl, no en sus argumentos
credenciales() {
  local usuario="${RESPALDO_S3_ACCESS_KEY_ID}:${RESPALDO_S3_SECRET_ACCESS_KEY}"
  usuario="${usuario//\\/\\\\}"
  printf 'user = "%s"\n' "${usuario//\"/\\\"}"
}

subir() {
  local bucket="$1" estado codigo_s3
  estado="$(credenciales | curl --config - --silent --max-time 300 --retry 3 \
    --aws-sigv4 "aws:amz:${RESPALDO_S3_REGION}:s3" \
    --header "x-amz-content-sha256: $sha256" \
    --header "Content-MD5: $md5" \
    --header "Content-Type: application/octet-stream" \
    --upload-file "$cifrado" --output "$temporal/respuesta.xml" --write-out '%{http_code}' \
    "${RESPALDO_S3_ENDPOINT%/}/$bucket/$clave")" || true
  if [[ "$estado" != 200 ]]; then
    [[ -n "$estado" && "$estado" != 000 ]] || fallar 3 "la subida a $bucket no tuvo respuesta"
    codigo_s3="$(grep -o '<Code>[^<]*</Code>' "$temporal/respuesta.xml" 2>/dev/null | sed 's/<[^>]*>//g' | head -n 1)" || true
    fallar 3 "la subida a $bucket respondió $estado${codigo_s3:+ ($codigo_s3)}"
  fi
}

for nivel in "${niveles[@]}"; do
  case "$nivel" in
    hora) subir "$RESPALDO_BUCKET_HORA" ;;
    dia) subir "$RESPALDO_BUCKET_DIA" ;;
    mes) subir "$RESPALDO_BUCKET_MES" ;;
  esac
done

resumen="$clave: $tamanio a ${niveles[*]} en $((SECONDS - inicio)) s"
echo "[respaldo] $resumen"
