// Reenlaza cada Usuario activo con su identidad en la instancia de producción
// de Clerk, que no copia usuarios y les da otros user_…. Los busca por correo.
//
// clerk_user_id_inmutable impide cambiar clerkUserId incluso al dueño: se
// apaga solo dentro de la transacción, y cada cambio queda en la bitácora con
// origen «reenlace-clerk». Si falta alguien o algo es ambiguo, no cambia nada.
//
// Uso:  DOTENV_CONFIG_PATH=.env.supabase npm run acceso:reenlazar
//       (DATABASE_URL_MIGRACIONES y CLERK_SECRET_KEY sk_live_)

import "dotenv/config";
import { createClerkClient } from "@clerk/backend";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { Client } from "pg";
import { describirBase, esEjecucionDirecta } from "../prisma/comun";

export const ORIGEN = "reenlace-clerk";
export const CONFIRMACION = "REENLAZAR";

export type UsuarioActivo = { id: string; correo: string; rol: string; clerkUserId: string };
export type Cambio = UsuarioActivo & { nuevo: string };
export type Plan = { cambios: Cambio[]; sinCambio: UsuarioActivo[]; problemas: string[] };

/** Los ID de Clerk que tienen ese correo. */
export type BuscarPorCorreo = (correo: string) => Promise<string[]>;

export async function leerActivos(dueno: Client): Promise<UsuarioActivo[]> {
  const { rows } = await dueno.query<UsuarioActivo>(
    `SELECT id, correo, rol::text AS rol, "clerkUserId" FROM "Usuario" WHERE activo ORDER BY correo`,
  );
  return rows;
}

export async function planearReenlace(dueno: Client, activos: UsuarioActivo[], buscar: BuscarPorCorreo): Promise<Plan> {
  const plan: Plan = { cambios: [], sinCambio: [], problemas: [] };
  for (const u of activos) {
    const ids = await buscar(u.correo);
    if (ids.length === 0) {
      plan.problemas.push(`${u.correo} (${u.rol}) no existe en la instancia nueva: crea su cuenta con ese correo o dale de baja.`);
    } else if (ids.length > 1) {
      plan.problemas.push(`${u.correo} (${u.rol}) aparece en ${ids.length} identidades de la instancia nueva: es ambiguo.`);
    } else if (ids[0] === u.clerkUserId) {
      plan.sinCambio.push(u);
    } else {
      plan.cambios.push({ ...u, nuevo: ids[0] });
    }
  }

  // Una identidad con dos correos daría dos usuarios con el mismo clerkUserId.
  const porNuevo = Map.groupBy(plan.cambios, (c) => c.nuevo);
  for (const [nuevo, grupo] of porNuevo) {
    if (grupo.length > 1) plan.problemas.push(`${grupo.map((c) => c.correo).join(" y ")} llevan a la misma identidad ${nuevo}.`);
  }
  const { rows: ocupados } = await dueno.query<{ clerkUserId: string; correo: string; activo: boolean }>(
    `SELECT "clerkUserId", correo, activo FROM "Usuario" WHERE "clerkUserId" = ANY($1)`,
    [[...porNuevo.keys()]],
  );
  for (const o of ocupados) {
    plan.problemas.push(`La identidad ${o.clerkUserId} ya está enlazada a ${o.correo}${o.activo ? "" : " (inactivo)"}.`);
  }
  return plan;
}

/**
 * Todo o nada. `activosEsperados` son los ID que se planearon: si alguien se
 * dio de alta o de baja mientras tanto, no se cambia nada.
 */
export async function aplicarReenlace(dueno: Client, plan: Plan, activosEsperados: string[]): Promise<void> {
  if (plan.problemas.length > 0) throw new Error("El plan tiene problemas: no se aplica.");
  await dueno.query("BEGIN");
  try {
    await dueno.query("SET LOCAL lock_timeout = '5s'");
    await dueno.query("SELECT set_config('app.origen', $1, true)", [ORIGEN]);
    // Bloquea la tabla hasta el COMMIT: nadie cambia usuarios a medio reenlace.
    await dueno.query(`ALTER TABLE "Usuario" DISABLE TRIGGER clerk_user_id_inmutable`);

    const { rows } = await dueno.query<{ id: string }>(`SELECT id FROM "Usuario" WHERE activo`);
    const actuales = new Set(rows.map((r) => r.id));
    if (actuales.size !== activosEsperados.length || activosEsperados.some((id) => !actuales.has(id))) {
      throw new Error("Los usuarios activos cambiaron desde que se armó el plan. No se cambió nada; vuelve a correr el comando.");
    }
    for (const c of plan.cambios) {
      const r = await dueno.query(
        `UPDATE "Usuario" SET "clerkUserId" = $1, "updatedAt" = now() WHERE id = $2 AND "clerkUserId" = $3 AND activo`,
        [c.nuevo, c.id, c.clerkUserId],
      );
      if (r.rowCount !== 1) throw new Error(`${c.correo} cambió desde que se armó el plan. No se cambió nada.`);
    }

    await dueno.query(`ALTER TABLE "Usuario" ENABLE TRIGGER clerk_user_id_inmutable`);
    await dueno.query("COMMIT");
  } catch (error) {
    await dueno.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

export function describirPlan(plan: Plan): string[] {
  return [
    ...plan.cambios.map((c) => `  → ${c.correo} (${c.rol}): ${c.clerkUserId} → ${c.nuevo}`),
    ...plan.sinCambio.map((u) => `  · ${u.correo} (${u.rol}): ya está enlazado a ${u.clerkUserId}`),
    ...plan.problemas.map((p) => `  ✗ ${p}`),
  ];
}

async function main() {
  const urlDueno = process.env.DATABASE_URL_MIGRACIONES;
  if (!urlDueno) throw new Error("Falta DATABASE_URL_MIGRACIONES: el reenlace corre como el dueño del esquema.");
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey?.startsWith("sk_live_")) {
    throw new Error("CLERK_SECRET_KEY tiene que ser la llave secreta de la instancia de producción (sk_live_).");
  }
  if (!stdin.isTTY) throw new Error("El reenlace exige una terminal interactiva para confirmar.");

  const clerk = createClerkClient({ secretKey });
  const buscar: BuscarPorCorreo = async (correo) =>
    (await clerk.users.getUserList({ emailAddress: [correo] })).data.map((u) => u.id);

  const { base, servidor } = describirBase(urlDueno);
  const dueno = new Client({ connectionString: urlDueno });
  await dueno.connect();
  try {
    console.log(`Base ${base} (${servidor}). Buscando a los usuarios activos en Clerk…`);
    const activos = await leerActivos(dueno);
    const plan = await planearReenlace(dueno, activos, buscar);
    console.log(`${activos.length} usuario(s) activo(s):`);
    for (const linea of describirPlan(plan)) console.log(linea);
    console.log("  Los inactivos conservan su identidad anterior.");

    if (plan.problemas.length > 0) {
      console.log("No se cambió nada: corrige lo marcado con ✗ y vuelve a correr el comando.");
      process.exitCode = 1;
      return;
    }
    if (plan.cambios.length === 0) {
      console.log("Nada que reenlazar.");
      return;
    }

    const rl = createInterface({ input: stdin, output: stdout });
    const respuesta = await rl.question(`Escribe ${CONFIRMACION} para cambiar ${plan.cambios.length} identidad(es): `);
    rl.close();
    if (respuesta.trim() !== CONFIRMACION) {
      console.log("Cancelado. No se cambió nada.");
      return;
    }

    await aplicarReenlace(dueno, plan, activos.map((u) => u.id));
    console.log(`✓ ${plan.cambios.length} usuario(s) reenlazado(s). Las sesiones de la instancia anterior ya no tienen acceso.`);
  } finally {
    await dueno.end();
  }
}

if (esEjecucionDirecta(import.meta.url)) {
  main().catch((e) => {
    console.error(e instanceof Error ? `✗ ${e.message}` : e);
    process.exit(1);
  });
}
