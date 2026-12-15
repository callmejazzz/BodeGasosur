"use server";

import { isClerkAPIResponseError } from "@clerk/nextjs/errors";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { accionProtegida, comprobarPermiso, mensajeDeNegativa } from "@/lib/db";
import { FALLO_DEL_SERVIDOR } from "@/lib/mensajes";
import { origenesAutorizados } from "@/lib/origenes-autorizados";
import {
  correoTieneCuenta,
  correoTieneInvitacion,
  crearInvitacion,
  obtenerIdentidad,
  revocarInvitacion,
  VIGENCIA_INVITACION_DIAS,
} from "@/lib/usuarios/clerk";
import type { EstadoAcceso, EstadoInvitacion } from "@/lib/usuarios/formulario";
import {
  bloquearSuperadmins,
  buscarPorClerkId,
  contarSuperadminsActivos,
  guardarAcceso as escribirEnBase,
} from "@/lib/usuarios/repo";

/** Una regla del sistema que la persona puede corregir; no es un fallo. */
class ReglaDeAcceso extends Error {}

/**
 * Una casilla sin marcar no viaja en el FormData.
 *
 * El `.optional()` no sobra aunque la unión acepte `undefined`: en Zod 4 el
 * `.transform()` envuelve el esquema en un pipe y la llave pasa a ser
 * obligatoria. Es el mismo defecto que impedía desactivar catálogos.
 */
const casilla = () =>
  z
    .union([z.literal("on"), z.literal("true"), z.undefined(), z.null()])
    .optional()
    .transform((v) => v === "on" || v === "true");

const esquema = z.object({
  clerkUserId: z.string().trim().min(1),
  rol: z.enum(["SUPERADMIN", "COMPRAS", "JEFE"]),
  puedeAutorizar: casilla(),
  activo: casilla(),
});

/**
 * Conceder acceso y actualizarlo son la misma operación.
 *
 * Es un `upsert` a propósito: la diferencia entre las dos es solo si ya existía
 * la fila, y tenerlas separadas duplicaría las guardas —que es justo lo que no
 * puede desincronizarse—.
 */
const guardar = accionProtegida(
  "usuarios:administrar",
  async (tx, actor, datos: z.infer<typeof esquema>, correoDeClerk: string | null) => {
    // Serializa contra otra degradación simultánea antes de leer nada.
    await bloquearSuperadmins(tx);

    const existente = await buscarPorClerkId(tx, datos.clerkUserId);

    // Nadie se degrada ni se desactiva a sí mismo: es la forma más fácil de
    // quedarse fuera del sistema sin querer, y la que nadie prueba.
    if (existente && existente.id === actor.id) {
      if (datos.rol !== existente.rol) {
        throw new ReglaDeAcceso("No puedes cambiarte de rol tú mismo.");
      }
      if (!datos.activo) {
        throw new ReglaDeAcceso("No puedes desactivar tu propia cuenta.");
      }
    }

    // El correo sale de Clerk. Si Clerk ya no conoce la identidad —dada de baja
    // allá, con su fila conservada aquí— se respeta el que ya estaba.
    const correo = correoDeClerk ?? existente?.correo;
    if (!correo) {
      throw new ReglaDeAcceso(
        "Clerk no reconoce esa identidad. No se puede conceder acceso a alguien que no existe en la base de Clerk.",
      );
    }

    await escribirEnBase(tx, { ...datos, correo });

    // La comprobación va DESPUÉS de escribir y dentro de la misma transacción:
    // así mide el estado resultante, y lanzar aquí revierte el cambio entero.
    if ((await contarSuperadminsActivos(tx)) === 0) {
      throw new ReglaDeAcceso(
        "Imposible quedar sin ningún Superadmin activo. Nombra otro antes de este cambio.",
      );
    }
  },
);

function negativa(error: unknown): EstadoAcceso | null {
  const mensaje = mensajeDeNegativa(error, "No tienes permiso para administrar usuarios.");
  return mensaje ? { mensaje, tono: "error" } : null;
}

export async function guardarAcceso(
  _estadoPrevio: EstadoAcceso,
  formData: FormData,
): Promise<EstadoAcceso> {
  // Sesión y permiso antes de leer el formulario y de preguntarle nada a Clerk.
  try {
    await comprobarPermiso("usuarios:administrar");
  } catch (error) {
    const r = negativa(error);
    if (r) return r;
    throw error;
  }

  const resultado = esquema.safeParse(Object.fromEntries(formData.entries()));
  if (!resultado.success) {
    return { mensaje: "Revisa el rol seleccionado.", tono: "error" };
  }

  // Fuera de toda transacción: es una petición HTTP a Clerk.
  const identidad = await obtenerIdentidad(resultado.data.clerkUserId);

  try {
    await guardar(resultado.data, identidad?.correo ?? null);
  } catch (error) {
    if (error instanceof ReglaDeAcceso) {
      return { mensaje: error.message, tono: "error" };
    }
    const r = negativa(error);
    if (r) return r;
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: string }).code === "P2002"
    ) {
      return {
        mensaje:
          "Ya hay otra cuenta activa con ese correo. Desactívala antes de conceder este acceso.",
        tono: "error",
      };
    }
    console.error("Fallo al guardar el acceso:", error);
    return { mensaje: FALLO_DEL_SERVIDOR, tono: "error" };
  }

  revalidatePath("/usuarios");
  return { mensaje: "Acceso guardado.", tono: "exito" };
}

// ───────────────────────────── Invitaciones ─────────────────────────────

const esquemaInvitacion = z.object({ correo: z.string().trim().toLowerCase().pipe(z.email()) });
const esquemaRevocacion = z.object({ invitacionId: z.string().regex(/^inv_[A-Za-z0-9]+$/) });

const limiteDeClerk = (error: unknown) => isClerkAPIResponseError(error) && error.status === 429;
/** Clerk rechazó el pedido; no es una falla de su servicio ni de la red. */
const rechazoDeClerk = (error: unknown) => isClerkAPIResponseError(error) && error.status >= 400 && error.status < 500;

/** El enlace de la invitación regresa al registro de esta aplicación. */
function rutaDeRegistro(): string | undefined {
  const [origen] = origenesAutorizados();
  return origen ? `${origen}/sign-up` : undefined;
}

export async function invitar(_estadoPrevio: EstadoInvitacion, formData: FormData): Promise<EstadoInvitacion> {
  try {
    await comprobarPermiso("usuarios:administrar");
  } catch (error) {
    const r = negativa(error);
    if (r) return r;
    throw error;
  }

  const capturado = String(formData.get("correo") ?? "");
  const resultado = esquemaInvitacion.safeParse({ correo: capturado });
  if (!resultado.success) {
    return { mensaje: "Escribe un correo válido.", tono: "error", correo: capturado };
  }
  const { correo } = resultado.data;

  // Fuera de toda transacción: son peticiones HTTP a Clerk.
  try {
    if (await correoTieneCuenta(correo)) {
      return {
        mensaje: "Ese correo ya tiene cuenta en Clerk y no necesita invitación. Si le falta el acceso, concédeselo en «Sin acceso».",
        tono: "error",
        correo,
      };
    }
    if (await correoTieneInvitacion(correo)) {
      return { mensaje: "Ese correo ya tiene una invitación pendiente. Revócala si quieres mandar otra.", tono: "error", correo };
    }
    await crearInvitacion(correo, rutaDeRegistro());
  } catch (error) {
    console.error("Fallo al invitar:", error);
    if (limiteDeClerk(error)) {
      return { mensaje: "Clerk admite 100 invitaciones por hora. Inténtalo más tarde.", tono: "error", correo };
    }
    if (rechazoDeClerk(error)) {
      return { mensaje: "Clerk rechazó la invitación para ese correo.", tono: "error", correo };
    }
    return { mensaje: FALLO_DEL_SERVIDOR, tono: "error", correo };
  }

  revalidatePath("/usuarios");
  return { mensaje: `Invitación enviada a ${correo}. Vence en ${VIGENCIA_INVITACION_DIAS} días.`, tono: "exito" };
}

export async function revocar(_estadoPrevio: EstadoAcceso, formData: FormData): Promise<EstadoAcceso> {
  try {
    await comprobarPermiso("usuarios:administrar");
  } catch (error) {
    const r = negativa(error);
    if (r) return r;
    throw error;
  }

  const resultado = esquemaRevocacion.safeParse({ invitacionId: formData.get("invitacionId") });
  if (!resultado.success) {
    return { mensaje: "No se reconoce esa invitación.", tono: "error" };
  }

  try {
    await revocarInvitacion(resultado.data.invitacionId);
  } catch (error) {
    console.error("Fallo al revocar la invitación:", error);
    if (limiteDeClerk(error)) {
      return { mensaje: "Clerk está limitando las peticiones. Inténtalo en un momento.", tono: "error" };
    }
    if (rechazoDeClerk(error)) {
      return { mensaje: "Esa invitación ya no está pendiente: se aceptó, venció o ya se había revocado.", tono: "error" };
    }
    return { mensaje: FALLO_DEL_SERVIDOR, tono: "error" };
  }

  revalidatePath("/usuarios");
  return { mensaje: "Invitación revocada.", tono: "exito" };
}
