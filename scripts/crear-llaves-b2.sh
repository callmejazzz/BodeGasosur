#!/usr/bin/env bash
# Llaves de B2 con los permisos mínimos para los respaldos (docs/05 §8).
#
# El «Write Only» de la consola agrega deleteFiles y bypassGovernance; la API nativa da solo
# los permisos que se le piden. Pide la llave maestra, crea cada llave limitada a los tres
# buckets y a los archivos bodegasosur-…, comprueba lo que B2 creó y la muestra una sola vez.
#
# Uso:  npm run respaldo:llaves-b2 -- .env.respaldos              (las dos)
#       npm run respaldo:llaves-b2 -- .env.respaldos escritura    (solo la de Sevalla)
#       npm run respaldo:llaves-b2 -- .env.respaldos lectura      (solo la del ensayo)
set -euo pipefail

PREFIJO=bodegasosur-

entorno=""
pedidas=""
for argumento in "$@"; do
  case "$argumento" in
    escritura | lectura) pedidas="$pedidas $argumento" ;;
    -*) echo "✗ Opción desconocida: $argumento" >&2; exit 1 ;;
    *) entorno="$argumento" ;;
  esac
done
[ -n "$entorno" ] || { echo "✗ Indica el archivo de entorno, p. ej. .env.respaldos" >&2; exit 1; }
[ -n "$pedidas" ] || pedidas="escritura lectura"
case "$entorno" in /*) ;; *) entorno="$PWD/$entorno" ;; esac
cd "$(dirname "$0")/.."
source scripts/b2-maestra.sh

[ -t 1 ] || fallar "Las llaves se muestran una sola vez: corre el script sin redirigir la salida."

leer_buckets "$entorno"
autorizar_maestra listBuckets writeKeys

ids=""
for nombre in "$bucket_hora" "$bucket_dia" "$bucket_mes"; do
  bucket="$(leer_bucket "$nombre")" || exit 1
  ids="$ids,\"$(printf '%s' "$bucket" | node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(0, "utf8")).bucketId)')\""
done
ids="[${ids#,}]"

fecha="$(date +%Y%m%d)"
echo
echo "Limitadas a $bucket_hora, $bucket_dia y $bucket_mes, y a los archivos que empiezan con ${PREFIJO}:"
for tipo in $pedidas; do
  case "$tipo" in
    escritura) echo "  bodegasosur-ops-escritura-$fecha: writeFiles (sube; no lee, no lista ni borra)" ;;
    lectura) echo "  bodegasosur-ensayo-lectura-$fecha: listFiles, readFiles (lista y descarga; no sube ni borra)" ;;
  esac
done
echo

printf 'Escribe «si» para crearlas: ' >&2
IFS= read -r respuesta || respuesta=""
case "$respuesta" in si | sí | Si | Sí | SI | SÍ) ;; *) echo "No se creó nada."; exit 0 ;; esac

# Crea la llave, comprueba sus permisos y la muestra como las variables de su destino
crear() {
  local nombre="$1" capacidades="$2" variable_id="$3" variable_secreto="$4" destino="$5" respuesta
  respuesta="$(b2 b2_create_key "{\"accountId\":\"$cuenta\",\"keyName\":\"$nombre\",\"capabilities\":$capacidades,\"bucketIds\":$ids,\"namePrefix\":\"$PREFIJO\"}")" \
    || fallar "No se pudo crear $nombre: $(mensaje_b2 "$respuesta")"
  printf '%s' "$respuesta" | node -e '
    const r = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const [capacidades, ids, prefijo, variableId, variableSecreto, destino] = process.argv.slice(1);
    const igual = (a, b) => JSON.stringify([...(a ?? [])].sort()) === JSON.stringify([...b].sort());
    if (!igual(r.capabilities, JSON.parse(capacidades)) || !igual(r.bucketIds, JSON.parse(ids)) || r.namePrefix !== prefijo) {
      console.error(`✗ B2 creó ${r.keyName} con otros permisos o alcance (${(r.capabilities ?? []).join(", ")}): bórrala en la consola, en Application Keys.`);
      process.exit(1);
    }
    process.stdout.write(`\n✓ ${r.keyName} (${r.capabilities.join(", ")})\n  Para ${destino}:\n\n`);
    process.stdout.write(`${variableId}=${r.applicationKeyId}\n${variableSecreto}=${r.applicationKey}\n`);
  ' "$capacidades" "$ids" "$PREFIJO" "$variable_id" "$variable_secreto" "$destino"
}

for tipo in $pedidas; do
  case "$tipo" in
    escritura)
      crear "bodegasosur-ops-escritura-$fecha" '["writeFiles"]' \
        RESPALDO_S3_ACCESS_KEY_ID RESPALDO_S3_SECRET_ACCESS_KEY "las variables de bodegasosur-ops en Sevalla" ;;
    lectura)
      crear "bodegasosur-ensayo-lectura-$fecha" '["listFiles","readFiles"]' \
        RESPALDO_LECTURA_ACCESS_KEY_ID RESPALDO_LECTURA_SECRET_ACCESS_KEY "$(basename "$entorno")" ;;
  esac
done

echo
echo "B2 no vuelve a mostrar estas llaves. Cuando las copies, limpia la terminal (Cmd+K)."
echo "Borra las anteriores en la consola, en Application Keys, cuando las nuevas funcionen."
