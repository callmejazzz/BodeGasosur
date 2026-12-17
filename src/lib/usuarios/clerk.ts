import "server-only";
import { clerkClient } from "@clerk/nextjs/server";
import { POR_PAGINA } from "@/lib/paginacion";
import { hastaElPlazo } from "@/lib/plazo";

/**
 * Identidades e invitaciones en Clerk
 */

export type IdentidadClerk = {
  clerkUserId: string;
  correo: string | null;
  nombre: string | null;
};

type UsuarioDeClerk = {
  id: string;
  primaryEmailAddressId: string | null;
  emailAddresses: { id: string; emailAddress: string }[];
  firstName: string | null;
  lastName: string | null;
};

function aIdentidad(u: UsuarioDeClerk): IdentidadClerk {
  const principal = u.emailAddresses.find((c) => c.id === u.primaryEmailAddressId);
  const nombre = [u.firstName, u.lastName].filter(Boolean).join(" ");
  return {
    clerkUserId: u.id,
    correo: principal?.emailAddress ?? u.emailAddresses[0]?.emailAddress ?? null,
    nombre: nombre.length > 0 ? nombre : null,
  };
}

export async function listarIdentidades(pagina: number, tamano = POR_PAGINA, senial?: AbortSignal) {
  const clerk = await clerkClient();
  const lista = clerk.users.getUserList({
    limit: tamano,
    offset: (pagina - 1) * tamano,
    orderBy: "-created_at",
  });
  const { data, totalCount } = await (senial ? hastaElPlazo(lista, senial) : lista);

  return { identidades: data.map(aIdentidad), total: totalCount };
}

// ───────────────────────────── Invitaciones ─────────────────────────────

export const VIGENCIA_INVITACION_DIAS = 7;

export type InvitacionPendiente = { id: string; correo: string; enviadaEn: Date };

export async function listarInvitacionesPendientes(pagina: number, tamano = POR_PAGINA) {
  const clerk = await clerkClient();
  const { data, totalCount } = await clerk.invitations.getInvitationList({
    status: "pending",
    limit: tamano,
    offset: (pagina - 1) * tamano,
  });
  const invitaciones: InvitacionPendiente[] = data.map((i) => ({
    id: i.id,
    correo: i.emailAddress,
    enviadaEn: new Date(i.createdAt),
  }));
  return { invitaciones, total: totalCount };
}

export async function correoTieneCuenta(correo: string): Promise<boolean> {
  const clerk = await clerkClient();
  const { totalCount } = await clerk.users.getUserList({ emailAddress: [correo], limit: 1 });
  return totalCount > 0;
}

export async function correoTieneInvitacion(correo: string): Promise<boolean> {
  const clerk = await clerkClient();
  const { data } = await clerk.invitations.getInvitationList({ status: "pending", query: correo });
  return data.some((i) => i.emailAddress.toLowerCase() === correo);
}

export async function crearInvitacion(correo: string, redirectUrl: string | undefined) {
  const clerk = await clerkClient();
  await clerk.invitations.createInvitation({
    emailAddress: correo,
    expiresInDays: VIGENCIA_INVITACION_DIAS,
    ignoreExisting: true,
    redirectUrl,
  });
}

export async function revocarInvitacion(id: string) {
  const clerk = await clerkClient();
  await clerk.invitations.revokeInvitation(id);
}

/**
 * Vuelve a leer la identidad en el servidor al conceder acceso.
 *
 * El `clerkUserId` y el `correo` salen de aquí y **nunca del formulario**: si
 * el correo viniera capturado, cualquiera podría enlazar una fila de acceso a
 * un correo que no es suyo. Devuelve nulo si Clerk ya no la conoce, que es el
 * caso de quien fue dado de baja allá y conserva su fila aquí.
 */
export async function obtenerIdentidad(clerkUserId: string): Promise<IdentidadClerk | null> {
  try {
    const clerk = await clerkClient();
    return aIdentidad(await clerk.users.getUser(clerkUserId));
  } catch {
    return null;
  }
}
