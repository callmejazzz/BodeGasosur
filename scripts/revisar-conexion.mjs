// Puntos 1 a 3 de la revisión de Sevalla, desde el Web terminal:
// node scripts/revisar-conexion.mjs. Solo lee.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const SALIDA = { cumple: 0, noCumple: 1, configuracion: 2 };
export const CONSULTAS = 100;
export const PROMEDIO_MAXIMO_MS = 3;
export const ROL_DE_EJECUCION = "bodegasosur_ejecucion";
// Después del «?», pg los usa en lugar de los de la URL; options, además, reemplaza las de db.ts
export const PARAMETROS_PROHIBIDOS = ["host", "port", "user", "password", "options"];
const CALENTAMIENTO = 5;

/** Estructura de la URL, sin la contraseña */
export function datosDeLaUrl(texto) {
  const url = new URL(texto);
  // pg se queda con la última aparición de cada parámetro
  const ultimo = (clave) => url.searchParams.getAll(clave).at(-1) ?? null;
  return {
    host: url.hostname,
    puerto: url.port || "5432",
    base: decodeURIComponent(url.pathname.slice(1)),
    usuario: decodeURIComponent(url.username),
    sslmode: ultimo("sslmode"),
    sslrootcert: ultimo("sslrootcert"),
  };
}

/** Supavisor o el pooler dedicado (6543): la base ve al pooler, no a la aplicación */
export function esPooler({ host, puerto }) {
  return host.endsWith(".pooler.supabase.com") || puerto === "6543";
}

// pg_settings.source: de dónde salió el valor que tiene la sesión
const ORIGENES = {
  user: "del rol",
  "database user": "del rol",
  client: "de la conexión (PGOPTIONS o parámetros de la URL)",
  database: "de la base",
  "configuration file": "del servidor",
  default: "por omisión",
};
const vieneDelRol = (fuente) => fuente === "user" || fuente === "database user";

/** @param {number[]} tiempos en milisegundos */
export function estadisticas(tiempos) {
  const orden = [...tiempos].sort((a, b) => a - b);
  const percentil = (p) => orden[Math.ceil(p * orden.length) - 1];
  return {
    promedio: orden.reduce((suma, t) => suma + t, 0) / orden.length,
    p50: percentil(0.5),
    p95: percentil(0.95),
    maximo: orden[orden.length - 1],
  };
}

// Junto al script en /app/scripts, o desde la carpeta actual si se pegó en otro lado
function cargarPg() {
  for (const base of [import.meta.url, join(process.cwd(), "revisar-conexion.mjs")]) {
    try {
      return createRequire(base)("pg");
    } catch {
      // la siguiente
    }
  }
  return null;
}

const ms = (n) => n.toFixed(2);

/**
 * Devuelve el código de salida
 * @param {{ url?: string, registrar?: (linea: string) => void, pg?: any }} [opciones]
 * @returns {Promise<number>}
 */
export async function revisar({ url = process.env.DATABASE_URL, registrar = console.log, pg = cargarPg() } = {}) {
  if (!url) {
    registrar("Falta DATABASE_URL");
    return SALIDA.configuracion;
  }
  if (!pg) {
    registrar("No se encontró el paquete pg: corre el script desde /app");
    return SALIDA.configuracion;
  }
  let datos;
  let secretos;
  let prohibidos;
  try {
    datos = datosDeLaUrl(url);
    prohibidos = PARAMETROS_PROHIBIDOS.filter((clave) => new URL(url).searchParams.has(clave));
    const codificada = new URL(url).password;
    const decodificada = decodeURIComponent(codificada);
    // Un mensaje podría traerla en cualquiera de sus formas; la más larga primero
    secretos = [...new Set([codificada, decodificada, encodeURIComponent(decodificada)])]
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
  } catch {
    registrar("DATABASE_URL no es una URL válida");
    return SALIDA.configuracion;
  }
  const sinSecreto = (texto) => secretos.reduce((t, secreto) => t.replaceAll(secreto, "***"), String(texto));
  // Solo los nombres: el valor podría ser una contraseña
  if (prohibidos.length > 0) {
    registrar(
      `DATABASE_URL trae ${prohibidos.join(", ")} después del «?»: no se admiten, ` +
        "porque pg los usaría en lugar de lo que dice la URL (options, en lugar de las de db.ts)",
    );
    return SALIDA.configuracion;
  }
  // pg lee el CA al construir el cliente, antes de conectar
  if (datos.sslrootcert && !existsSync(datos.sslrootcert)) {
    registrar(`No existe el CA de sslrootcert: ${datos.sslrootcert}`);
    return SALIDA.configuracion;
  }
  const pooler = esPooler(datos);
  registrar(sinSecreto(`Base: ${datos.usuario}@${datos.host}:${datos.puerto}/${datos.base} (${pooler ? "por pooler" : "directa"})`));

  // Sin options propias: el punto 2 exige que la zona horaria venga del rol, como a través de Supavisor
  let cliente;
  try {
    cliente = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10_000, query_timeout: 10_000 });
  } catch (error) {
    registrar(`No se pudo preparar la conexión: ${sinSecreto(error?.message ?? error)}`);
    return SALIDA.configuracion;
  }
  const inicio = performance.now();
  try {
    await cliente.connect();
  } catch (error) {
    registrar(`[no cumple] No se pudo conectar: ${sinSecreto(error?.message ?? error)}`);
    return SALIDA.noCumple;
  }
  registrar(`Conexión y autenticación: ${ms(performance.now() - inicio)} ms`);

  const resultados = [];
  try {
    for (let i = 0; i < CALENTAMIENTO; i++) await cliente.query("SELECT 1");
    const tiempos = [];
    for (let i = 0; i < CONSULTAS; i++) {
      const t = performance.now();
      await cliente.query("SELECT 1");
      tiempos.push(performance.now() - t);
    }
    const e = estadisticas(tiempos);
    resultados.push({
      punto: "1. Latencia",
      cumple: e.promedio < PROMEDIO_MAXIMO_MS,
      detalle: `promedio ${ms(e.promedio)} ms en ${CONSULTAS} SELECT 1 (p50 ${ms(e.p50)}, p95 ${ms(e.p95)}, máximo ${ms(e.maximo)}); meta: menos de ${PROMEDIO_MAXIMO_MS} ms`,
    });

    const {
      rows: [rol],
    } = await cliente.query(
      `SELECT current_setting('TimeZone') AS zona,
              (SELECT source FROM pg_settings WHERE name = 'TimeZone') AS origen_zona,
              current_setting('idle_in_transaction_session_timeout') AS inactiva,
              (SELECT source FROM pg_settings WHERE name = 'idle_in_transaction_session_timeout') AS origen_inactiva,
              current_user AS usuario,
              CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1)
                   THEN pg_has_role(current_user, $1, 'MEMBER') ELSE false END AS de_ejecucion,
              EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                       WHERE n.nspname = 'public' AND c.relowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)) AS es_duenio`,
      [ROL_DE_EJECUCION],
    );
    const deEjecucion = rol.de_ejecucion && !rol.es_duenio;
    const enUtc = /^(Etc\/)?UTC$/i.test(rol.zona);
    const origen = (fuente) => ORIGENES[fuente] ?? `de ${fuente}`;
    resultados.push({
      punto: "2. Zona horaria",
      cumple:
        deEjecucion && enUtc && vieneDelRol(rol.origen_zona) && rol.inactiva === "30s" && vieneDelRol(rol.origen_inactiva),
      detalle:
        `TimeZone ${rol.zona}, ${origen(rol.origen_zona)}; ` +
        `idle_in_transaction_session_timeout ${rol.inactiva}, ${origen(rol.origen_inactiva)}; ` +
        `usuario ${rol.usuario}${deEjecucion ? `, de ${ROL_DE_EJECUCION}` : rol.es_duenio ? ", dueño de tablas: no es el de ejecución" : `, fuera de ${ROL_DE_EJECUCION}`}`,
    });

    const {
      rows: [ssl],
    } = await cliente.query("SELECT ssl, version, cipher FROM pg_stat_ssl WHERE pid = pg_backend_pid()");
    // El tramo que sale del contenedor, visto por la aplicación: vale con o sin pooler
    const socket = cliente.connection?.stream;
    const cifrada = socket?.encrypted === true;
    const validada = cifrada && socket.authorized === true;
    const certificado = cifrada ? socket.getPeerCertificate?.() : undefined;
    const tramoAplicacion = cifrada
      ? `aplicación: ${socket.getProtocol?.()}, ${socket.getCipher?.()?.name}, certificado ` +
        (validada ? "validado contra el CA" : `sin validar (${socket.authorizationError ?? "sin motivo"})`) +
        (certificado?.subject?.CN ? ` (${certificado.subject.CN}, vence ${certificado.valid_to})` : "")
      : "conexión sin TLS";
    // Con pooler, pg_stat_ssl describe el tramo pooler → PostgreSQL
    const tramoBase =
      `base${pooler ? " (tramo pooler → PostgreSQL, informativo)" : ""}: ` +
      (ssl?.ssl ? `${ssl.version}, ${ssl.cipher}` : "sin TLS");
    resultados.push({
      punto: "3. TLS",
      // Que el CA exista ya se exigió antes de construir el cliente
      cumple: datos.sslmode === "verify-full" && Boolean(datos.sslrootcert) && validada && (pooler || ssl?.ssl === true),
      detalle: `${tramoAplicacion}; ${tramoBase}; sslmode ${datos.sslmode ?? "sin definir"}; CA ${datos.sslrootcert ?? "sin sslrootcert"}`,
    });
  } catch (error) {
    registrar(`[no cumple] Falló una consulta: ${sinSecreto(error?.message ?? error)}`);
    return SALIDA.noCumple;
  } finally {
    await cliente.end().catch(() => undefined);
  }

  for (const r of resultados) registrar(`[${r.cumple ? "cumple" : "no cumple"}] ${r.punto}: ${sinSecreto(r.detalle)}`);
  return resultados.every((r) => r.cumple) ? SALIDA.cumple : SALIDA.noCumple;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await revisar();
}
