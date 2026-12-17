#!/usr/bin/env bash
# Ensayo mensual de restauración (docs/05 §8).
#
# Baja de B2 el respaldo más reciente, lo descifra con tu llave privada de age y lo
# restaura en un PostgreSQL 17 desechable, sin red ni puertos abiertos. Falla si la
# restauración da un solo error, si el respaldo es más viejo de lo esperado o si no trae
# usuarios ni migraciones. Al terminar avisa a Healthchecks con el código de salida.
#
# Corre en tu máquina, con Docker. Descifra con la imagen de bodegasosur-ops, así que no
# hace falta instalar age. La llave privada se pega cuando la pide: no se muestra y se
# borra al salir. La llave de B2 del archivo de entorno solo lee y nunca va a Sevalla.
#
# Uso:  npm run respaldo:ensayar -- .env.respaldos [hora|dia|mes]
#       npm run respaldo:ensayar -- --archivo <respaldo.dump.age>    (sin B2 ni latido)
#
# Salidas: 0 completo · 1 configuración · 2 descarga · 3 descifrado · 4 restauración · 5 verificación
#          6 se detuvo antes de terminar
set -euo pipefail

entorno=""
nivel=hora
archivo=""
while [ $# -gt 0 ]; do
  case "$1" in
    hora | dia | mes) nivel="$1" ;;
    --archivo) archivo="${2:?Indica el respaldo de --archivo}"; shift ;;
    -*) echo "✗ Opción desconocida: $1" >&2; exit 1 ;;
    *) entorno="$1" ;;
  esac
  shift
done
case "$archivo" in "" | /*) ;; *) archivo="$PWD/$archivo" ;; esac
case "$entorno" in "" | /*) ;; *) entorno="$PWD/$entorno" ;; esac
[ -n "$entorno" ] || [ -n "$archivo" ] || { echo "✗ Indica el archivo de entorno, p. ej. .env.respaldos" >&2; exit 1; }
cd "$(dirname "$0")/.."

# Los roles que los permisos del respaldo nombran: los de BodeGasosur y los que Supabase
# pone en public. Sin ellos, pg_restore se detiene en el primer GRANT.
ROLES="anon authenticated service_role supabase_admin lector_catalogo bodegasosur_ejecucion bodegasosur_app"

temporal="$(mktemp -d)"
chmod 700 "$temporal"
contenedor="bodegasosur-ensayo-$$"
latido=""
completo=false

terminar() {
  local codigo=$?
  # El bash 3.2 de macOS sale con 0 tras una variable inexistente: sin llegar al final no es éxito
  if [ "$codigo" -eq 0 ] && ! $completo; then
    echo "✗ El ensayo se detuvo antes de terminar." >&2
    codigo=6
  fi
  docker rm -f "$contenedor" > /dev/null 2>&1 || true
  rm -rf "$temporal"
  if [ -n "$latido" ]; then
    curl -fsS -m 10 --retry 3 -o /dev/null "$latido/$codigo" 2> /dev/null || echo "⚠ No se pudo avisar a Healthchecks." >&2
  fi
  exit "$codigo"
}
trap terminar EXIT

fallar() {
  echo "✗ $2" >&2
  exit "$1"
}

# --- Configuración ---

if [ -n "$entorno" ]; then
  node -e '
    const { parse } = require("dotenv");
    const v = parse(require("fs").readFileSync(process.argv[1]));
    for (const k of ["RESPALDO_S3_ENDPOINT", "RESPALDO_S3_REGION", "RESPALDO_LECTURA_ACCESS_KEY_ID", "RESPALDO_LECTURA_SECRET_ACCESS_KEY",
      "RESPALDO_BUCKET_HORA", "RESPALDO_BUCKET_DIA", "RESPALDO_BUCKET_MES", "LATIDO_ENSAYO_URL"]) {
      if (v[k] && !/[\r\n]/.test(v[k])) process.stdout.write(k + "=" + v[k] + "\n");
    }
  ' "$entorno" > "$temporal/entorno" || fallar 1 "No se pudo leer $entorno."
  while IFS= read -r linea; do export "$linea"; done < "$temporal/entorno"
  rm -f "$temporal/entorno"
fi

if [ -z "$archivo" ]; then
  for variable in RESPALDO_S3_ENDPOINT RESPALDO_S3_REGION RESPALDO_LECTURA_ACCESS_KEY_ID RESPALDO_LECTURA_SECRET_ACCESS_KEY \
    RESPALDO_BUCKET_HORA RESPALDO_BUCKET_DIA RESPALDO_BUCKET_MES LATIDO_ENSAYO_URL; do
    [ -n "${!variable:-}" ] || fallar 1 "$entorno no define $variable."
  done
  case "$LATIDO_ENSAYO_URL" in https://*) latido="${LATIDO_ENSAYO_URL%/}" ;; *) fallar 1 "LATIDO_ENSAYO_URL no usa https." ;; esac
  case "$RESPALDO_S3_ENDPOINT" in https://*) ;; *) fallar 1 "RESPALDO_S3_ENDPOINT no usa https." ;; esac
  case "$nivel" in
    hora) bucket="$RESPALDO_BUCKET_HORA"; limite_min=240 ;;  # uno cada 3 horas, más lo que tarda en subir
    dia) bucket="$RESPALDO_BUCKET_DIA"; limite_min=$((50 * 60)) ;;
    mes) bucket="$RESPALDO_BUCKET_MES"; limite_min=$((33 * 24 * 60)) ;;
  esac
fi

[ -t 0 ] || fallar 1 "Hace falta una terminal interactiva para pegar la llave privada."
docker info > /dev/null 2>&1 || fallar 1 "Docker no está corriendo."

echo "Construyendo la imagen de bodegasosur-ops (Dockerfile.ops)…"
docker build -q -f Dockerfile.ops -t bodegasosur:ops . > /dev/null

# --- Descarga ---

credenciales() {
  local usuario="${RESPALDO_LECTURA_ACCESS_KEY_ID}:${RESPALDO_LECTURA_SECRET_ACCESS_KEY}"
  usuario="${usuario//\\/\\\\}"
  printf 'user = "%s"\n' "${usuario//\"/\\\"}"
}

s3() {
  credenciales | curl --config - --silent --show-error --fail --max-time 300 --retry 3 \
    --aws-sigv4 "aws:amz:${RESPALDO_S3_REGION}:s3" --output "$2" "${RESPALDO_S3_ENDPOINT%/}/$1"
}

if [ -n "$archivo" ]; then
  [ -f "$archivo" ] || fallar 1 "No existe $archivo."
  clave="$(basename "$archivo")"
  cp "$archivo" "$temporal/respaldo.dump.age"
else
  s3 "$bucket?list-type=2&prefix=bodegasosur-" "$temporal/lista.xml" || fallar 2 "No se pudo listar $bucket."
  clave="$(grep -o '<Key>bodegasosur-[0-9TZ]*\.dump\.age</Key>' "$temporal/lista.xml" | sed 's/<[^>]*>//g' | sort | tail -n 1)" || true
  [ -n "$clave" ] || fallar 2 "$bucket no tiene respaldos."
  echo "Descargando ${clave} de ${bucket}…"
  s3 "$bucket/$clave" "$temporal/respaldo.dump.age" || fallar 2 "No se pudo descargar $clave."
fi

# La hora va en el nombre: bodegasosur-20261208T220003Z.dump.age
edad_min="$(node -e '
  const m = /^bodegasosur-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z\.dump\.age$/.exec(process.argv[1]);
  if (m) process.stdout.write(String(Math.floor((Date.now() - Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6])) / 60000)));
' "$clave")"
if [ -n "$edad_min" ]; then
  edad="$((edad_min / 60)) h $((edad_min % 60)) min"
  if [ -z "$archivo" ] && [ "$edad_min" -gt "$limite_min" ]; then
    fallar 5 "El respaldo más reciente de $bucket tiene $edad: los respaldos dejaron de llegar."
  fi
else
  edad="desconocida"
fi

# --- Descifrado ---

printf 'Pega tu llave privada de age (AGE-SECRET-KEY-PQ-1…) y presiona Enter: ' >&2
IFS= read -r -s identidad || { echo >&2; fallar 1 "No se recibió la llave privada."; }
echo >&2
case "$identidad" in AGE-SECRET-KEY-PQ-1*) ;; *) fallar 1 "Eso no es una llave privada poscuántica de age (AGE-SECRET-KEY-PQ-1…)." ;; esac
(umask 077 && printf '%s\n' "$identidad" > "$temporal/identidad")
unset identidad

docker run --rm --network none --user "$(id -u):$(id -g)" -v "$temporal:/ensayo" bodegasosur:ops \
  age --decrypt --identity /ensayo/identidad --output /ensayo/respaldo.dump /ensayo/respaldo.dump.age \
  || fallar 3 "No se pudo descifrar $clave: ¿es la llave que corresponde a RESPALDO_DESTINATARIO_AGE?"
rm -f "$temporal/identidad" "$temporal/respaldo.dump.age"

# --- Restauración ---

echo "Restaurando en PostgreSQL 17…"
docker run -d --name "$contenedor" --network none -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=ensayo \
  postgres:17-alpine > /dev/null
# Durante su inicio la imagen escucha solo por socket; por TCP responde ya en su arranque final
listo=""
for _ in $(seq 1 60); do
  if docker exec "$contenedor" pg_isready -q -h 127.0.0.1 -U postgres -d ensayo; then listo=1; break; fi
  sleep 1
done
[ -n "$listo" ] || fallar 4 "PostgreSQL 17 no arrancó."

consulta() {
  docker exec -i "$contenedor" psql -h 127.0.0.1 -U postgres -d ensayo -X -q -v ON_ERROR_STOP=1 -A -t -F ' ' -c "$1"
}

docker cp "$temporal/respaldo.dump" "$contenedor:/tmp/respaldo.dump" > /dev/null
rm -f "$temporal/respaldo.dump"
# Se omite CREATE SCHEMA public: la base nueva ya lo tiene
docker exec "$contenedor" sh -c 'pg_restore --list /tmp/respaldo.dump | grep -v " SCHEMA - public " > /tmp/lista' \
  || fallar 4 "No se pudo leer el índice del respaldo."

# A los roles de permisos se suman los dueños del índice (postgres en Supabase, otro en local)
duenios="$(docker exec "$contenedor" sh -c "grep -v '^;' /tmp/lista | awk '{ print \$NF }'" | grep -E '^[a-z_][a-z0-9_]*$' | sort -u | tr '\n' ' ')"
consulta "do \$\$ declare r text; begin
  foreach r in array string_to_array(trim('$ROLES $duenios'), ' ') loop
    if r <> '' and not exists (select from pg_roles where rolname = r) then
      execute format('create role %I nologin', r);
    end if;
  end loop; end \$\$;" > /dev/null || fallar 4 "No se pudieron crear los roles del respaldo."

docker exec "$contenedor" pg_restore -h 127.0.0.1 -U postgres -d ensayo --exit-on-error --single-transaction \
  --use-list=/tmp/lista /tmp/respaldo.dump \
  2> "$temporal/restauracion.err" || fallar 4 "La restauración falló: $(tail -n 3 "$temporal/restauracion.err" | tr '\n' ' ')"

# --- Verificación ---

conteos="$(consulta "
  select n.nspname || '.' || c.relname,
         (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind = 'r' and n.nspname in ('public', 'seguridad', 'catalogo_gasosur')
  order by 1")"
tablas="$(printf '%s\n' "$conteos" | grep -c .)" || true
filas="$(printf '%s\n' "$conteos" | awk '{ s += $2 } END { print s + 0 }')"
usuarios="$(printf '%s\n' "$conteos" | awk '$1 == "public.Usuario" { print $2 }')"
ultima="$(consulta "select migration_name from public._prisma_migrations
  where finished_at is not null and rolled_back_at is null order by migration_name desc limit 1" 2> /dev/null)" || true
ultima_repo="$(ls prisma/migrations | grep -v migration_lock | sort | tail -n 1)"

echo
printf '%s\n' "$conteos" | awk '{ printf "  %-45s %10s\n", $1, $2 }'
echo

[ "$tablas" -gt 0 ] || fallar 5 "La restauración no trae tablas."
[ "${usuarios:-0}" -gt 0 ] || fallar 5 "La restauración no trae usuarios (public.Usuario está vacía)."
[ -n "$ultima" ] || fallar 5 "La restauración no trae migraciones aplicadas."
[ -d "prisma/migrations/$ultima" ] || fallar 5 "La última migración del respaldo ($ultima) no está en este repositorio."
if [ "$ultima" != "$ultima_repo" ]; then
  echo "⚠ El repositorio tiene migraciones más nuevas que el respaldo (hasta $ultima_repo): ¿faltan por aplicar en producción?"
fi

echo "✓ Ensayo completo: $clave (edad $edad), $tablas tablas, $filas filas, $usuarios usuarios, última migración $ultima."
completo=true
