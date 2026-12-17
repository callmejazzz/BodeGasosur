#!/usr/bin/env bash
# Retención por defecto de los buckets de respaldos (docs/05 §8): governance en el de cada
# 3 horas y compliance en el diario y el mensual.
#
# La consola de B2 solo pide los días, no el modo; el modo va por la API nativa. Corre en tu
# máquina y pide la llave maestra de B2, la única con writeBucketRetentions. Antes de cambiar
# nada enseña cómo está cada bucket y pide confirmación. No toca el ciclo de vida.
#
# Uso:  npm run respaldo:retencion -- .env.respaldos          (revisa y aplica)
#       npm run respaldo:retencion -- .env.respaldos --ver    (solo revisa)
set -euo pipefail

# Días de bloqueo; el ciclo de vida oculta cada archivo un día después
DIAS_HORA=2
DIAS_DIA=30
DIAS_MES=90
# Lo que entra en compliance no lo borra nadie, ni el dueño, hasta que vence
MODO_HORA=governance
MODO_DIA=compliance
MODO_MES=compliance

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
echo "  $bucket_hora: ${estado_hora#*|} → $MODO_HORA, $DIAS_HORA días"
echo "  $bucket_dia: ${estado_dia#*|} → $MODO_DIA, $DIAS_DIA días"
echo "  $bucket_mes: ${estado_mes#*|} → $MODO_MES, $DIAS_MES días"
echo

$solo_ver && exit 0

printf 'Solo aplica a lo que se suba después; lo que entre en compliance no se podrá borrar hasta que venza. Escribe «si» para aplicar: ' >&2
IFS= read -r respuesta || respuesta=""
case "$respuesta" in si | sí | Si | Sí | SI | SÍ) ;; *) echo "No se cambió nada."; exit 0 ;; esac

# --- Cambio ---

aplicar() {
  local respuesta
  respuesta="$(b2 b2_update_bucket "{\"accountId\":\"$cuenta\",\"bucketId\":\"$2\",\"defaultRetention\":{\"mode\":\"$4\",\"period\":{\"duration\":$3,\"unit\":\"days\"}}}")" \
    || fallar "No se pudo cambiar $1: $(mensaje_b2 "$respuesta")"
  printf '%s' "$respuesta" | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8")).fileLockConfiguration.value.defaultRetention;
    process.exit(d.mode === process.argv[2] && d.period.duration === Number(process.argv[1]) && d.period.unit === "days" ? 0 : 1);
  ' "$3" "$4" || fallar "B2 no confirmó la retención de $1; revísala con --ver."
  echo "✓ $1: $4, $3 días"
}

aplicar "$bucket_hora" "${estado_hora%%|*}" "$DIAS_HORA" "$MODO_HORA"
aplicar "$bucket_dia" "${estado_dia%%|*}" "$DIAS_DIA" "$MODO_DIA"
aplicar "$bucket_mes" "${estado_mes%%|*}" "$DIAS_MES" "$MODO_MES"
