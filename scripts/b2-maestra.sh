# La llave maestra de B2 para los scripts de respaldos que corren en tu máquina; se carga
# con `source`. La llave no se muestra, no va en los argumentos de ningún proceso y no se
# guarda.

fallar() {
  echo "✗ $1" >&2
  exit 1
}

# El mensaje de error de B2, sin el resto de la respuesta
mensaje_b2() {
  printf '%s' "$1" | node -e '
    let r = {};
    try { r = JSON.parse(require("fs").readFileSync(0, "utf8")); } catch {}
    process.stdout.write(r.message ? `${r.message} (${r.code})` : "sin respuesta de B2");
  '
}

# Define bucket_hora, bucket_dia y bucket_mes: del archivo de entorno solo se leen sus nombres
leer_buckets() {
  local nombres
  nombres="$(node -e '
    const { parse } = require("dotenv");
    const v = parse(require("fs").readFileSync(process.argv[1]));
    const nombres = ["RESPALDO_BUCKET_HORA", "RESPALDO_BUCKET_DIA", "RESPALDO_BUCKET_MES"].map((k) => {
      if (!/^[A-Za-z0-9-]{6,63}$/.test(v[k] ?? "")) { console.error(`✗ ${process.argv[1]} no define bien ${k}.`); process.exit(1); }
      return v[k];
    });
    process.stdout.write(nombres.join(" "));
  ' "$1")" || exit 1
  read -r bucket_hora bucket_dia bucket_mes <<< "$nombres"
}

# Pide la llave maestra y define cuenta, url_api y token. Recibe los permisos que hacen falta.
autorizar_maestra() {
  local id_llave llave autorizacion datos
  [ -t 0 ] || fallar "Hace falta una terminal interactiva para pegar la llave maestra."
  printf 'keyID de la llave maestra de B2: ' >&2
  IFS= read -r id_llave || fallar "No se recibió el keyID."
  printf 'Llave maestra (applicationKey; no se muestra): ' >&2
  IFS= read -r -s llave || { echo >&2; fallar "No se recibió la llave."; }
  echo >&2
  [[ "$id_llave" =~ ^[A-Za-z0-9]+$ ]] || fallar "Ese keyID no tiene el formato de B2."
  [[ "$llave" =~ ^[A-Za-z0-9+/=_-]+$ ]] || fallar "Esa llave no tiene el formato de B2."

  autorizacion="$(printf 'user = "%s:%s"\n' "$id_llave" "$llave" \
    | curl -sS --fail-with-body -m 30 --config - https://api.backblazeb2.com/b2api/v4/b2_authorize_account)" \
    || fallar "B2 rechazó la llave: $(mensaje_b2 "$autorizacion")"
  llave=""

  datos="$(printf '%s' "$autorizacion" | node -e '
    const r = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const s = r.apiInfo.storageApi;
    const faltan = process.argv.slice(1).filter((c) => !s.allowed.capabilities.includes(c));
    if (faltan.length) { console.error(`✗ A esa llave le falta ${faltan.join(", ")}: usa la llave maestra.`); process.exit(1); }
    process.stdout.write([r.accountId, s.apiUrl, r.authorizationToken].join(" "));
  ' "$@")" || exit 1
  autorizacion=""
  # Sin here-string: en bash 3.2 pasa por un archivo temporal
  cuenta="${datos%% *}"
  datos="${datos#* }"
  url_api="${datos%% *}"
  token="${datos#* }"
  # El token da acceso total a la cuenta durante 24 horas: solo viaja a la API de B2
  [[ "$url_api" =~ ^https://api[0-9]+\.backblazeb2\.com$ ]] || fallar "B2 respondió con una URL de API inesperada."
  [[ "$cuenta" =~ ^[A-Za-z0-9]+$ ]] || fallar "B2 respondió con una cuenta inesperada."
}

b2() {
  printf 'header = "Authorization: %s"\n' "$token" \
    | curl -sS --fail-with-body -m 30 --config - -H 'Content-Type: application/json' --data "$2" "$url_api/b2api/v4/$1"
}

# Escribe el bucket en JSON; falla si no existe o no tiene Object Lock
leer_bucket() {
  local respuesta
  respuesta="$(b2 b2_list_buckets "{\"accountId\":\"$cuenta\",\"bucketName\":\"$1\"}")" \
    || fallar "No se pudo leer $1: $(mensaje_b2 "$respuesta")"
  printf '%s' "$respuesta" | node -e '
    const b = JSON.parse(require("fs").readFileSync(0, "utf8")).buckets[0];
    if (!b) { console.error(`✗ No existe el bucket ${process.argv[1]}.`); process.exit(1); }
    if (!b.fileLockConfiguration.value?.isFileLockEnabled) { console.error(`✗ ${process.argv[1]} no tiene Object Lock.`); process.exit(1); }
    if (!/^[A-Za-z0-9]+$/.test(b.bucketId)) { console.error(`✗ B2 respondió con un id inesperado para ${process.argv[1]}.`); process.exit(1); }
    process.stdout.write(JSON.stringify(b));
  ' "$1"
}
