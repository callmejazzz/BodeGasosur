/*
  El reenlace a otra instancia de Clerk: qué planea, qué rechaza y que aplica
  todo o nada, con bitácora y con el trigger de nuevo encendido. Clerk se
  simula; la base es la de pruebas, vista por su dueño.
*/

import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { URL_PRUEBAS } from "../pruebas/base-de-pruebas";
import { aplicarReenlace, leerActivos, ORIGEN, planearReenlace, type BuscarPorCorreo, type UsuarioActivo } from "./reenlazar-clerk";

let dueno: Client;
const creados: string[] = [];

beforeAll(async () => {
  dueno = new Client({ connectionString: URL_PRUEBAS });
  await dueno.connect();
});
// Inactivos al final, para no cambiar el conjunto de activos de otros archivos.
afterAll(async () => {
  await dueno.query(`UPDATE "Usuario" SET activo = false WHERE id = ANY($1)`, [creados]);
  await dueno.end();
});

async function usuario({ activo = true, clerkUserId = `user_dev_${randomUUID()}` } = {}): Promise<UsuarioActivo> {
  const {
    rows: [u],
  } = await dueno.query<UsuarioActivo>(
    `INSERT INTO "Usuario" (id, "clerkUserId", correo, rol, activo, "updatedAt")
     VALUES (uuid_generate_v7(), $1, $2, 'COMPRAS', $3, now())
     RETURNING id, correo, rol::text AS rol, "clerkUserId"`,
    [clerkUserId, `${randomUUID()}@prueba.test`, activo],
  );
  creados.push(u.id);
  return u;
}

// Uno tras otro: un solo Client de pg no admite consultas simultáneas.
async function usuarios(n: number) {
  const lista: UsuarioActivo[] = [];
  for (let i = 0; i < n; i++) lista.push(await usuario());
  return lista;
}

const clerkSimulado =
  (mapa: Record<string, string[]>): BuscarPorCorreo =>
  async (correo) =>
    mapa[correo] ?? [];

const nuevoId = () => `user_prod_${randomUUID()}`;
const idsActivos = async () => (await leerActivos(dueno)).map((u) => u.id);

async function clerkUserIdDe(id: string) {
  const { rows } = await dueno.query<{ clerkUserId: string }>(`SELECT "clerkUserId" FROM "Usuario" WHERE id = $1`, [id]);
  return rows[0].clerkUserId;
}

async function triggerEncendido() {
  const { rows } = await dueno.query<{ tgenabled: string }>(
    `SELECT tgenabled FROM pg_trigger WHERE tgname = 'clerk_user_id_inmutable' AND tgrelid = '"Usuario"'::regclass`,
  );
  return rows[0].tgenabled === "O";
}

describe("reenlace a otra instancia de Clerk", () => {
  it("planea un cambio por usuario y deja como está al que ya quedó enlazado", async () => {
    const a = await usuario();
    const b = await usuario({ clerkUserId: nuevoId() });
    const nuevo = nuevoId();

    const plan = await planearReenlace(dueno, [a, b], clerkSimulado({ [a.correo]: [nuevo], [b.correo]: [b.clerkUserId] }));

    expect(plan).toEqual({ cambios: [{ ...a, nuevo }], sinCambio: [b], problemas: [] });
  });

  it("marca a quien falta, lo ambiguo y la identidad que ya tiene otro usuario", async () => {
    const [falta, ambiguo, uno, otro, tomado] = await usuarios(5);
    const inactivo = await usuario({ activo: false, clerkUserId: nuevoId() });
    const compartida = nuevoId();

    const plan = await planearReenlace(
      dueno,
      [falta, ambiguo, uno, otro, tomado],
      clerkSimulado({
        [ambiguo.correo]: [nuevoId(), nuevoId()],
        [uno.correo]: [compartida],
        [otro.correo]: [compartida],
        [tomado.correo]: [inactivo.clerkUserId],
      }),
    );

    expect(plan.problemas).toHaveLength(4);
    expect(plan.problemas[0]).toContain(`${falta.correo} (COMPRAS) no existe`);
    expect(plan.problemas[1]).toContain(`${ambiguo.correo} (COMPRAS) aparece en 2 identidades`);
    expect(plan.problemas[2]).toBe(`${uno.correo} y ${otro.correo} llevan a la misma identidad ${compartida}.`);
    expect(plan.problemas[3]).toBe(`La identidad ${inactivo.clerkUserId} ya está enlazada a ${inactivo.correo} (inactivo).`);
    await expect(aplicarReenlace(dueno, plan, await idsActivos())).rejects.toThrow("El plan tiene problemas");
  });

  it("aplica en una transacción, deja rastro en la bitácora y el trigger vuelve a proteger", async () => {
    const a = await usuario();
    const nuevo = nuevoId();
    const plan = await planearReenlace(dueno, [a], clerkSimulado({ [a.correo]: [nuevo] }));

    await aplicarReenlace(dueno, plan, await idsActivos());

    expect(await clerkUserIdDe(a.id)).toBe(nuevo);
    const {
      rows: [b],
    } = await dueno.query(
      `SELECT origen, verificacion, antes ->> 'clerkUserId' AS antes, despues ->> 'clerkUserId' AS despues
         FROM "Bitacora" WHERE tabla = 'Usuario' AND "registroId" = $1 AND accion = 'ACTUALIZAR'`,
      [a.id],
    );
    expect(b).toEqual({ origen: ORIGEN, verificacion: "dueño", antes: a.clerkUserId, despues: nuevo });
    expect(await triggerEncendido()).toBe(true);
    await expect(dueno.query(`UPDATE "Usuario" SET "clerkUserId" = 'user_otro' WHERE id = $1`, [a.id])).rejects.toMatchObject({
      code: "BG709",
    });
  });

  it("no cambia nada si los usuarios cambiaron desde el plan", async () => {
    const [a, b] = await usuarios(2);
    const plan = await planearReenlace(dueno, [a, b], clerkSimulado({ [a.correo]: [nuevoId()], [b.correo]: [nuevoId()] }));
    const esperados = await idsActivos();

    // Alguien se dio de alta después de armar el plan.
    await usuario();
    await expect(aplicarReenlace(dueno, plan, esperados)).rejects.toThrow("Los usuarios activos cambiaron");

    // Un cambio ya no coincide: el primero, que sí se aplicó, se revierte.
    const desfasado = { ...plan, cambios: [plan.cambios[0], { ...plan.cambios[1], clerkUserId: "user_viejo_que_no_es" }] };
    await expect(aplicarReenlace(dueno, desfasado, await idsActivos())).rejects.toThrow(`${b.correo} cambió`);

    expect([await clerkUserIdDe(a.id), await clerkUserIdDe(b.id)]).toEqual([a.clerkUserId, b.clerkUserId]);
    expect(await triggerEncendido()).toBe(true);
  });
});
