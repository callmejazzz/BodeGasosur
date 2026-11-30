/*
  La revisión de conexión contra la base de pruebas: sin TLS no cumple, el usuario
  de ejecución sí tiene UTC, el dueño no cuenta como ejecución y nunca se muestra
  la contraseña.
*/

import { fileURLToPath } from "node:url";
import { describe, expect, inject, it } from "vitest";
import { URL_PRUEBAS } from "../pruebas/base-de-pruebas";
import { CONSULTAS, datosDeLaUrl, esPooler, estadisticas, PARAMETROS_PROHIBIDOS, revisar, SALIDA } from "./revisar-conexion.mjs";

async function correr(url: string, pg?: unknown) {
  const lineas: string[] = [];
  const salida = await revisar({ url, registrar: (linea) => lineas.push(linea), ...(pg ? { pg } : {}) });
  return { salida, texto: lineas.join("\n") };
}

// La base local no tiene TLS: el punto 3 se prueba con un cliente falso
const CA = fileURLToPath(new URL("../certificates/supabase-ca.crt", import.meta.url));
const urlSupabase = (host: string, puerto = "5432") =>
  `postgresql://bodegasosur_app:secreto@${host}:${puerto}/postgres?sslmode=verify-full&sslrootcert=${CA}`;

function pgFalso({ validada, tlsEnLaBase }: { validada: boolean; tlsEnLaBase: boolean }) {
  const socket = {
    encrypted: true,
    authorized: validada,
    authorizationError: validada ? null : "SELF_SIGNED_CERT_IN_CHAIN",
    getProtocol: () => "TLSv1.3",
    getCipher: () => ({ name: "TLS_AES_256_GCM_SHA384" }),
    getPeerCertificate: () => ({ subject: { CN: "*.supabase.co" }, valid_to: "Apr 26 00:00:00 2036 GMT" }),
  };
  class Client {
    connection = { stream: socket };
    async connect() {}
    async end() {}
    async query(sql: string) {
      if (sql.includes("pg_stat_ssl")) {
        return { rows: [tlsEnLaBase ? { ssl: true, version: "TLSv1.3", cipher: "TLS_AES_256_GCM_SHA384" } : { ssl: false }] };
      }
      if (sql.includes("current_setting")) {
        return {
          rows: [
            { zona: "UTC", origen_zona: "user", inactiva: "30s", origen_inactiva: "user", usuario: "bodegasosur_app", de_ejecucion: true, es_duenio: false },
          ],
        };
      }
      return { rows: [] };
    }
  }
  return { Client };
}

describe("datosDeLaUrl", () => {
  it("muestra host, usuario y TLS, nunca la contraseña", () => {
    const datos = datosDeLaUrl(
      "postgresql://usuario.app:secreto%40largo@db.ejemplo.supabase.co:5432/postgres?sslmode=verify-full&sslrootcert=/app/certificates/supabase-ca.crt",
    );
    expect(datos).toEqual({
      host: "db.ejemplo.supabase.co",
      puerto: "5432",
      base: "postgres",
      usuario: "usuario.app",
      sslmode: "verify-full",
      sslrootcert: "/app/certificates/supabase-ca.crt",
    });
    expect(JSON.stringify(datos)).not.toContain("secreto");
  });

  it("con parámetros repetidos muestra el último, que es el que usa pg", () => {
    const datos = datosDeLaUrl(`${urlSupabase("db.ejemplo.supabase.co")}&sslmode=disable`);
    expect(datos.sslmode).toBe("disable");
  });

  it("distingue la conexión directa del pooler", () => {
    expect(esPooler(datosDeLaUrl(urlSupabase("db.ejemplo.supabase.co")))).toBe(false);
    expect(esPooler(datosDeLaUrl(urlSupabase("aws-0-us-east-1.pooler.supabase.com")))).toBe(true);
    expect(esPooler(datosDeLaUrl(urlSupabase("db.ejemplo.supabase.co", "6543")))).toBe(true);
  });
});

describe("estadisticas", () => {
  it("calcula promedio, mediana, p95 y máximo", () => {
    const tiempos = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(estadisticas(tiempos)).toEqual({ promedio: 50.5, p50: 50, p95: 95, maximo: 100 });
  });
});

describe("revisar", () => {
  it("sin DATABASE_URL o con una URL inválida es un error de configuración", async () => {
    expect((await correr("")).salida).toBe(SALIDA.configuracion);
    expect((await correr("no es una url")).salida).toBe(SALIDA.configuracion);
  });

  it("el usuario de ejecución cumple la zona horaria; sin verify-full, TLS no cumple", async () => {
    const url = inject("urlEjecucionPruebas");
    const { salida, texto } = await correr(url);
    expect(salida).toBe(SALIDA.noCumple);
    expect(texto).toContain(`en ${CONSULTAS} SELECT 1`);
    expect(texto).toMatch(/\[cumple\] 2\. Zona horaria: TimeZone (Etc\/)?UTC, del rol; .*30s, del rol; .*de bodegasosur_ejecucion/);
    expect(texto).toMatch(/\[no cumple\] 3\. TLS: conexión sin TLS/);
    expect(texto).not.toContain(new URL(url).password);
  });

  it.each(PARAMETROS_PROHIBIDOS)("rechaza %s después del «?» antes de conectar, sin mostrar su valor", async (clave) => {
    const url = new URL(inject("urlEjecucionPruebas"));
    url.searchParams.set(clave, "valor-que-no-debe-salir");
    const { salida, texto } = await correr(url.toString());
    expect(salida).toBe(SALIDA.configuracion);
    expect(texto).toContain(`DATABASE_URL trae ${clave} después del «?»`);
    expect(texto).not.toContain("valor-que-no-debe-salir");
    expect(texto).not.toContain("Base:");
  });

  it("un valor del rol que llega por la conexión no cuenta como del rol", async () => {
    const url = new URL(inject("urlEjecucionPruebas"));
    url.searchParams.set("idle_in_transaction_session_timeout", "30000");
    const { texto } = await correr(url.toString());
    expect(texto).toMatch(/\[no cumple\] 2\. Zona horaria: TimeZone (Etc\/)?UTC, del rol; .*30s, de la conexión/);
  });

  it("sin el archivo del CA es un error de configuración, antes de construir el cliente", async () => {
    const url = new URL(inject("urlEjecucionPruebas"));
    url.searchParams.set("sslmode", "verify-full");
    url.searchParams.set("sslrootcert", "/no/existe/supabase-ca.crt");
    const { salida, texto } = await correr(url.toString());
    expect(salida).toBe(SALIDA.configuracion);
    expect(texto).toContain("No existe el CA de sslrootcert: /no/existe/supabase-ca.crt");
  });

  it("si pg no puede construir el cliente es un error de configuración", async () => {
    const url = new URL(inject("urlEjecucionPruebas"));
    url.searchParams.set("sslcert", "/no/existe/cliente.crt");
    const { salida, texto } = await correr(url.toString());
    expect(salida).toBe(SALIDA.configuracion);
    expect(texto).toContain("No se pudo preparar la conexión");
    expect(texto).not.toContain(url.password);
  });

  it.each([
    { caso: "directa con TLS en los dos lados", host: "db.ejemplo.supabase.co", validada: true, tlsEnLaBase: true, cumple: true },
    { caso: "directa sin TLS del lado de la base", host: "db.ejemplo.supabase.co", validada: true, tlsEnLaBase: false, cumple: false },
    { caso: "pooler sin TLS hacia la base", host: "aws-0-us-east-1.pooler.supabase.com", validada: true, tlsEnLaBase: false, cumple: true },
    { caso: "certificado sin validar", host: "db.ejemplo.supabase.co", validada: false, tlsEnLaBase: true, cumple: false },
  ])("TLS, $caso", async ({ host, validada, tlsEnLaBase, cumple }) => {
    const { texto } = await correr(urlSupabase(host), pgFalso({ validada, tlsEnLaBase }));
    expect(texto).toContain(`[${cumple ? "cumple" : "no cumple"}] 3. TLS: aplicación: TLSv1.3`);
    expect(texto).toContain(validada ? "certificado validado contra el CA" : "sin validar (SELF_SIGNED_CERT_IN_CHAIN)");
    if (host.includes("pooler")) expect(texto).toContain("tramo pooler → PostgreSQL, informativo");
    expect(texto).not.toContain("secreto");
  });

  it("el dueño de las tablas no pasa por usuario de ejecución", async () => {
    const { texto } = await correr(URL_PRUEBAS);
    expect(texto).toMatch(/\[no cumple\] 2\. Zona horaria: .*dueño de tablas/);
  });

  it("tapa la contraseña codificada y decodificada en un mensaje de error", async () => {
    const codificada = "clave%40con%2Fraros";
    const decodificada = "clave@con/raros";
    class Client {
      async connect() {
        throw new Error(`rechazada: ${codificada} / ${decodificada}`);
      }
      async end() {}
    }
    const lineas: string[] = [];
    const salida = await revisar({
      url: `postgresql://usuario:${codificada}@db.ejemplo.supabase.co:5432/postgres`,
      registrar: (linea) => lineas.push(linea),
      pg: { Client },
    });
    const texto = lineas.join("\n");
    expect(salida).toBe(SALIDA.noCumple);
    expect(texto).toContain("rechazada: *** / ***");
    expect(texto).not.toContain("clave");
  });

  it("una contraseña equivocada no cumple y no aparece en lo que se muestra", async () => {
    const url = new URL(inject("urlEjecucionPruebas"));
    url.password = "contrasenia-equivocada-que-no-debe-salir";
    const { salida, texto } = await correr(url.toString());
    expect(salida).toBe(SALIDA.noCumple);
    expect(texto).toContain("[no cumple] No se pudo conectar");
    expect(texto).not.toContain("contrasenia-equivocada-que-no-debe-salir");
  });
});
