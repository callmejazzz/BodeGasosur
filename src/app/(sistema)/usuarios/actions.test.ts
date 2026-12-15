/*
  La administración de accesos, invocada directamente: sin sesión o sin
  permiso, la negativa llega antes de abrir el FormData y antes de preguntarle
  nada a Clerk; con permiso, el acceso se guarda con el actor verificado.
  Las invitaciones viven solo en Clerk, así que aquí se simula.
*/

import { randomUUID } from "node:crypto";
import { ClerkAPIResponseError } from "@clerk/nextjs/errors";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { crearCliente } from "../../../../prisma/comun";
import { URL_PRUEBAS } from "../../../../pruebas/base-de-pruebas";
import { formDataEspia } from "../../../../pruebas/formulario-espia";
import { sembrarEntorno, type Entorno } from "../../../../pruebas/semilla-entradas";
import { FALLO_DEL_SERVIDOR, SIN_SESION } from "@/lib/mensajes";
import { ESTADO_INICIAL } from "@/lib/usuarios/formulario";

const sesion = vi.hoisted(() => ({ userId: null as string | null, token: undefined as ((userId: string) => string | null) | undefined }));
const clerk = vi.hoisted(() => ({
  obtenerIdentidad: vi.fn(),
  correoTieneCuenta: vi.fn(),
  correoTieneInvitacion: vi.fn(),
  crearInvitacion: vi.fn(),
  revocarInvitacion: vi.fn(),
  VIGENCIA_INVITACION_DIAS: 7,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@clerk/nextjs/server", async () => ({ auth: (await import("../../../../pruebas/clerk-simulado")).authSimulado(sesion) }));
vi.mock("@/lib/usuarios/clerk", () => clerk);

process.env.DATABASE_URL = inject("urlEjecucionPruebas");
const { guardarAcceso, invitar, revocar } = await import("./actions");

const prisma = crearCliente(URL_PRUEBAS);
let e: Entorno;

beforeAll(async () => {
  e = await sembrarEntorno(prisma);
});
afterAll(() => prisma.$disconnect());

const como = async (rol: keyof Entorno["usuarios"] | null) => {
  sesion.userId = rol ? (await prisma.usuario.findUniqueOrThrow({ where: { id: e.usuarios[rol].id } })).clerkUserId : null;
};

function acceso(clerkUserId: string, rol: string) {
  const fd = new FormData();
  fd.set("clerkUserId", clerkUserId);
  fd.set("rol", rol);
  fd.set("activo", "on");
  return formDataEspia(fd);
}

describe("guardarAcceso", () => {
  it("sin sesión o sin permiso, ni se abre el FormData ni se consulta a Clerk", async () => {
    const casos = [
      { rol: null, mensaje: SIN_SESION },
      { rol: "COMPRAS", mensaje: "No tienes permiso para administrar usuarios." },
      { rol: "JEFE", mensaje: "No tienes permiso para administrar usuarios." },
    ] as const;
    for (const { rol, mensaje } of casos) {
      await como(rol);
      clerk.obtenerIdentidad.mockClear();
      const espia = acceso("user_x", "SUPERADMIN");
      await expect(guardarAcceso(ESTADO_INICIAL, espia.formData), String(rol)).resolves.toEqual({ mensaje, tono: "error" });
      expect(espia.lecturas, String(rol)).toEqual([]);
      expect(clerk.obtenerIdentidad, String(rol)).not.toHaveBeenCalled();
    }
  });

  it("un superadmin guarda el acceso: Clerk se consulta una vez y la bitácora lleva su liga", async () => {
    const objetivo = await prisma.usuario.create({
      data: { clerkUserId: `user_acc_${randomUUID().slice(0, 8)}`, correo: `acc.${randomUUID().slice(0, 8)}@prueba.test`, rol: "COMPRAS" },
    });
    clerk.obtenerIdentidad.mockReset();
    clerk.obtenerIdentidad.mockResolvedValue({ clerkUserId: objetivo.clerkUserId, correo: objetivo.correo, nombre: null });
    await como("SUPERADMIN");
    await expect(guardarAcceso(ESTADO_INICIAL, acceso(objetivo.clerkUserId, "JEFE").formData)).resolves.toEqual({
      mensaje: "Acceso guardado.",
      tono: "exito",
    });
    expect(clerk.obtenerIdentidad).toHaveBeenCalledTimes(1);
    await expect(prisma.usuario.findUniqueOrThrow({ where: { id: objetivo.id } })).resolves.toMatchObject({ rol: "JEFE" });
    await expect(
      prisma.bitacora.findFirstOrThrow({ where: { tabla: "Usuario", registroId: objetivo.id, accion: "ACTUALIZAR" } }),
    ).resolves.toMatchObject({ usuarioId: e.usuarios.SUPERADMIN.id, verificacion: "liga" });
  });
});

function invitacion(correo: string) {
  const fd = new FormData();
  fd.set("correo", correo);
  return formDataEspia(fd);
}

function revocacion(invitacionId: string) {
  const fd = new FormData();
  fd.set("invitacionId", invitacionId);
  return formDataEspia(fd);
}

const errorDeClerk = (status: number) => new ClerkAPIResponseError("simulado", { data: [], status });

function reiniciarClerk() {
  for (const f of [clerk.correoTieneCuenta, clerk.correoTieneInvitacion, clerk.crearInvitacion, clerk.revocarInvitacion]) f.mockReset();
  clerk.correoTieneCuenta.mockResolvedValue(false);
  clerk.correoTieneInvitacion.mockResolvedValue(false);
}

describe("invitaciones", () => {
  it("sin sesión o sin permiso, ni se abre el FormData ni se consulta a Clerk", async () => {
    const casos = [
      { rol: null, mensaje: SIN_SESION },
      { rol: "COMPRAS", mensaje: "No tienes permiso para administrar usuarios." },
      { rol: "JEFE", mensaje: "No tienes permiso para administrar usuarios." },
    ] as const;
    for (const { rol, mensaje } of casos) {
      await como(rol);
      reiniciarClerk();
      const alta = invitacion("ana@ejemplo.test");
      await expect(invitar(ESTADO_INICIAL, alta.formData), String(rol)).resolves.toEqual({ mensaje, tono: "error" });
      const baja = revocacion("inv_abc123");
      await expect(revocar(ESTADO_INICIAL, baja.formData), String(rol)).resolves.toEqual({ mensaje, tono: "error" });
      expect([...alta.lecturas, ...baja.lecturas], String(rol)).toEqual([]);
      expect(clerk.correoTieneCuenta, String(rol)).not.toHaveBeenCalled();
      expect(clerk.revocarInvitacion, String(rol)).not.toHaveBeenCalled();
    }
  });

  it("un correo inválido no llega a Clerk y se devuelve para corregirlo", async () => {
    await como("SUPERADMIN");
    reiniciarClerk();
    await expect(invitar(ESTADO_INICIAL, invitacion("ana@").formData)).resolves.toEqual({
      mensaje: "Escribe un correo válido.",
      tono: "error",
      correo: "ana@",
    });
    expect(clerk.correoTieneCuenta).not.toHaveBeenCalled();
    expect(clerk.crearInvitacion).not.toHaveBeenCalled();
  });

  it("un correo con cuenta o con invitación pendiente no recibe otra", async () => {
    await como("SUPERADMIN");
    reiniciarClerk();
    clerk.correoTieneCuenta.mockResolvedValue(true);
    await expect(invitar(ESTADO_INICIAL, invitacion("ana@ejemplo.test").formData)).resolves.toMatchObject({
      mensaje: expect.stringContaining("ya tiene cuenta"),
      tono: "error",
      correo: "ana@ejemplo.test",
    });
    clerk.correoTieneCuenta.mockResolvedValue(false);
    clerk.correoTieneInvitacion.mockResolvedValue(true);
    await expect(invitar(ESTADO_INICIAL, invitacion("ana@ejemplo.test").formData)).resolves.toMatchObject({
      mensaje: expect.stringContaining("invitación pendiente"),
      tono: "error",
    });
    expect(clerk.crearInvitacion).not.toHaveBeenCalled();
  });

  it("invita con el correo normalizado y regresa al registro de la aplicación", async () => {
    const anterior = process.env.URL_APLICACION;
    process.env.URL_APLICACION = "https://bode.ejemplo.test";
    try {
      await como("SUPERADMIN");
      reiniciarClerk();
      await expect(invitar(ESTADO_INICIAL, invitacion("  Ana@Ejemplo.TEST ").formData)).resolves.toEqual({
        mensaje: "Invitación enviada a ana@ejemplo.test. Vence en 7 días.",
        tono: "exito",
      });
      expect(clerk.correoTieneCuenta).toHaveBeenCalledWith("ana@ejemplo.test");
      expect(clerk.correoTieneInvitacion).toHaveBeenCalledWith("ana@ejemplo.test");
      expect(clerk.crearInvitacion).toHaveBeenCalledWith("ana@ejemplo.test", "https://bode.ejemplo.test/sign-up");
    } finally {
      if (anterior === undefined) delete process.env.URL_APLICACION;
      else process.env.URL_APLICACION = anterior;
    }
  });

  it("el límite y los rechazos de Clerk se explican; lo demás es una falla del servidor", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await como("SUPERADMIN");
    const casos = [
      { error: errorDeClerk(429), mensaje: "Clerk admite 100 invitaciones por hora. Inténtalo más tarde." },
      { error: errorDeClerk(422), mensaje: "Clerk rechazó la invitación para ese correo." },
      { error: new Error("sin red"), mensaje: FALLO_DEL_SERVIDOR },
    ];
    for (const { error, mensaje } of casos) {
      reiniciarClerk();
      clerk.crearInvitacion.mockRejectedValue(error);
      await expect(invitar(ESTADO_INICIAL, invitacion("ana@ejemplo.test").formData), mensaje).resolves.toEqual({
        mensaje,
        tono: "error",
        correo: "ana@ejemplo.test",
      });
    }
    vi.mocked(console.error).mockRestore();
  });

  it("revoca solo identificadores de invitación y explica si ya no estaba pendiente", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await como("SUPERADMIN");
    reiniciarClerk();
    await expect(revocar(ESTADO_INICIAL, revocacion("user_abc").formData)).resolves.toEqual({
      mensaje: "No se reconoce esa invitación.",
      tono: "error",
    });
    expect(clerk.revocarInvitacion).not.toHaveBeenCalled();

    await expect(revocar(ESTADO_INICIAL, revocacion("inv_abc123").formData)).resolves.toEqual({
      mensaje: "Invitación revocada.",
      tono: "exito",
    });
    expect(clerk.revocarInvitacion).toHaveBeenCalledWith("inv_abc123");

    clerk.revocarInvitacion.mockRejectedValue(errorDeClerk(400));
    await expect(revocar(ESTADO_INICIAL, revocacion("inv_abc123").formData)).resolves.toEqual({
      mensaje: "Esa invitación ya no está pendiente: se aceptó, venció o ya se había revocado.",
      tono: "error",
    });
    vi.mocked(console.error).mockRestore();
  });
});
