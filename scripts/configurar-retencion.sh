#!/usr/bin/env bash
# Retención por defecto en governance para los tres buckets de respaldos (docs/05 §8).
#
# La consola de B2 solo pone compliance; governance solo se puede con la API nativa. Corre
# en tu máquina y pide la llave maestra de B2, la única con writeBucketRetentions. Antes de
# cambiar nada enseña cómo está cada bucket y pide confirmación. No toca el ciclo de vida.
#
# Uso:  npm run respaldo:retencion -- .env.respaldos          (revisa y aplica)
#       npm run respaldo:retencion -- .env.respaldos --ver    (solo revisa)
set -euo pipefail

# Días de bloqueo; el ciclo de vida oculta cada archivo un día después
DIAS_HORA=2
DIAS_DIA=30
DIAS_MES=90

entorno=""
solo_ver=false
for argumento in "$@"; do
  case "$argumento" in
    --ver) solo_ver=true ;;
    -*) echo "✗ Opción desconocida: $argumento" >&2; exit 1 ;;
    *) entorno="$argumento" ;;
  esac
done
[ -n "$entorno" ] || { echo "✗ Indica el archivo de entorno, p. ej. .env.respaldos" >&2; exit 1; }
case "$entorno" in /*) ;; *) entorno="$PWD/$entorno" ;; esac
cd "$(dirname "$0")/.."
source scripts/b2-maestra.sh

leer_buckets "$entorno"
autorizar_maestra listBuckets writeBuckets readBucketRetentions writeBucketRetentions

# --- Estado actual ---

# Devuelve «bucketId|retención actual»
leer() {
  local bucket
  bucket="$(leer_bucket "$1")" || exit 1
  printf '%s' "$bucket" | node -e '
    const b = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const { mode, period } = b.fileLockConfiguration.value.defaultRetention;
    const unidad = { days: "días", years: "años" }[period?.unit] ?? period?.unit;
    process.stdout.write(`${b.bucketId}|${mode ? `${mode}, ${period.duration} ${unidad}` : "sin retención"}`);
  '
}

estado_hora="$(leer "$bucket_hora")"
estado_dia="$(leer "$bucket_dia")"
estado_mes="$(leer "$bucket_mes")"

echo
echo "  $bucket_hora: ${estado_hora#*|} → governance, $DIAS_HORA días"
echo "  $bucket_dia: ${estado_dia#*|} → governance, $DIAS_DIA días"
echo "  $bucket_mes: ${estado_mes#*|} → governance, $DIAS_MES días"
echo

$solo_ver && exit 0

printf 'Solo aplica a lo que se suba después. Escribe «si» para aplicar: ' >&2
IFS= read -r respuesta || respuesta=""
case "$respuesta" in si | sí | Si | Sí | SI | SÍ) ;; *) echo "No se cambió nada."; exit 0 ;; esac

# --- Cambio ---

aplicar() {
  local respuesta
  respuesta="$(b2 b2_update_bucket "{\"accountId\":\"$cuenta\",\"bucketId\":\"$2\",\"defaultRetention\":{\"mode\":\"governance\",\"period\":{\"duration\":$3,\"unit\":\"days\"}}}")" \
    || fallar "No se pudo cambiar $1: $(mensaje_b2 "$respuesta")"
  printf '%s' "$respuesta" | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8")).fileLockConfiguration.value.defaultRetention;
    process.exit(d.mode === "governance" && d.period.duration === Number(process.argv[1]) && d.period.unit === "days" ? 0 : 1);
  ' "$3" || fallar "B2 no confirmó la retención de $1; revísala con --ver."
  echo "✓ $1: governance, $3 días"
}

aplicar "$bucket_hora" "${estado_hora%%|*}" "$DIAS_HORA"
aplicar "$bucket_dia" "${estado_dia%%|*}" "$DIAS_DIA"
aplicar "$bucket_mes" "${estado_mes%%|*}" "$DIAS_MES"
