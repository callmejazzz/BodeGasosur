#!/usr/bin/env bash
# Llaves de B2 con los permisos mínimos para los respaldos (docs/05 §8).
#
# El «Write Only» de la consola agrega deleteFiles y bypassGovernance; la API nativa da solo
# los permisos que se le piden. Pide la llave maestra, crea cada llave limitada a los tres
# buckets y a los archivos bodegasosur-…, comprueba lo que B2 creó y la muestra una sola vez.
# Son llaves de varios buckets y la consola no las muestra: aquí se listan y se borran.
#
# Uso:  npm run respaldo:llaves-b2 -- .env.respaldos              (crea las dos)
#       npm run respaldo:llaves-b2 -- .env.respaldos escritura    (solo la de Sevalla)
#       npm run respaldo:llaves-b2 -- .env.respaldos lectura      (solo la del ensayo)
#       npm run respaldo:llaves-b2 -- --listar                    (las llaves de la cuenta)
#       npm run respaldo:llaves-b2 -- --borrar <keyID>            (borra una, con confirmación)
set -euo pipefail

PREFIJO=bodegasosur-

modo=crear
entorno=""
pedidas=""
id_borrar=""
while [ $# -gt 0 ]; do
  case "$1" in
    escritura | lectura) pedidas="$pedidas $1" ;;
    --listar) modo=listar ;;
    --borrar) modo=borrar; id_borrar="${2:-}"; [ $# -lt 2 ] || shift ;;
    -*) echo "✗ Opción desconocida: $1" >&2; exit 1 ;;
    *) entorno="$1" ;;
  esac
  shift
done
case "$entorno" in "" | /*) ;; *) entorno="$PWD/$entorno" ;; esac
cd "$(dirname "$0")/.."
source scripts/b2-maestra.sh

if [ "$modo" = crear ]; then
  [ -n "$entorno" ] || fallar "Indica el archivo de entorno, p. ej. .env.respaldos"
  [ -n "$pedidas" ] || pedidas="escritura lectura"
else
  [ -z "$pedidas" ] || fallar "escritura y lectura solo sirven para crear llaves."
fi
[ "$modo" != borrar ] || [[ "$id_borrar" =~ ^[A-Za-z0-9]+$ ]] || fallar "Indica el keyID: --borrar <keyID> (lo ves con --listar)."

# --- Listar y borrar ---

# Escribe las llaves de la cuenta; con un keyID, solo esa, y falla si no existe
mostrar_llaves() {
  local llaves buckets
  llaves="$(b2 b2_list_keys "{\"accountId\":\"$cuenta\",\"maxKeyCount\":1000}")" \
    || fallar "No se pudieron listar las llaves: $(mensaje_b2 "$llaves")"
  buckets="$(b2 b2_list_buckets "{\"accountId\":\"$cuenta\"}")" \
    || fallar "No se pudieron leer los buckets: $(mensaje_b2 "$buckets")"
  node -e '
    const [llaves, buckets, id] = process.argv.slice(1);
    const r = JSON.parse(llaves);
    const nombres = Object.fromEntries(JSON.parse(buckets).buckets.map((b) => [b.bucketId, b.bucketName]));
    let lista = r.keys ?? [];
    if (id) {
      lista = lista.filter((k) => k.applicationKeyId === id);
      if (!lista.length) { console.error(`✗ No hay una llave con el keyID ${id}.`); process.exit(1); }
    } else if (!lista.length) {
      console.log("\nLa cuenta no tiene más llaves que la maestra.");
    }
    for (const k of lista) {
      const ids = k.bucketIds ?? (k.bucketId ? [k.bucketId] : null);
      console.log(`\n${k.keyName}`);
      console.log(`  keyID:    ${k.applicationKeyId}`);
      console.log(`  permisos: ${k.capabilities.join(", ")}`);
      console.log(`  buckets:  ${ids ? ids.map((b) => nombres[b] ?? b).join(", ") : "todos"}`);
      console.log(`  prefijo:  ${k.namePrefix ?? "ninguno"}`);
      console.log(`  vence:    ${k.expirationTimestamp ? new Date(k.expirationTimestamp).toISOString().slice(0, 10) : "nunca"}`);
    }
    if (!id && r.nextApplicationKeyId) console.log("\nHay más de 1000 llaves: solo se muestran las primeras.");
  ' "$llaves" "$buckets" "${1:-}"
}

if [ "$modo" = listar ]; then
  autorizar_maestra listKeys listBuckets
  mostrar_llaves
  exit 0
fi

if [ "$modo" = borrar ]; then
  autorizar_maestra listKeys deleteKeys listBuckets
  mostrar_llaves "$id_borrar"
  echo
  printf 'Lo que use esta llave dejará de funcionar de inmediato. Escribe «si» para borrarla: ' >&2
  IFS= read -r respuesta || respuesta=""
  case "$respuesta" in si | sí | Si | Sí | SI | SÍ) ;; *) echo "No se borró nada."; exit 0 ;; esac
  respuesta="$(b2 b2_delete_key "{\"applicationKeyId\":\"$id_borrar\"}")" \
    || fallar "No se pudo borrar: $(mensaje_b2 "$respuesta"). Si no es de varios buckets, bórrala en la consola."
  printf '%s' "$respuesta" | node -e '
    const r = JSON.parse(require("fs").readFileSync(0, "utf8"));
    if (r.applicationKeyId !== process.argv[1]) { console.error("✗ B2 no confirmó el borrado; revísalo con --listar."); process.exit(1); }
    console.log(`✓ Borrada: ${r.keyName}`);
  ' "$id_borrar"
  exit 0
fi

# --- Crear ---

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
      console.error(`✗ B2 creó ${r.keyName} con otros permisos o alcance (${(r.capabilities ?? []).join(", ")}): bórrala con --borrar ${r.applicationKeyId}.`);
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
echo "Cuando las nuevas funcionen, borra las anteriores: --listar las enseña y --borrar <keyID> borra una."
