import { FilaAcceso } from "@/components/usuarios/fila-acceso";
import { FilaInvitacion } from "@/components/usuarios/fila-invitacion";
import { FormularioInvitacion } from "@/components/usuarios/formulario-invitacion";
import { DescargarExcel } from "@/components/ui/descargar-excel";
import { Paginacion } from "@/components/ui/paginacion";
import { Card, CardHeader, EncabezadoPagina, EstadoVacio } from "@/components/ui/superficies";
import { consultar, sesionActual, SinPermiso } from "@/lib/db";
import { formatearInstante } from "@/lib/fechas";
import { acotarPagina, leerPagina, paginar, parametrosDePaginas } from "@/lib/paginacion";
import { listarIdentidades, listarInvitacionesPendientes, VIGENCIA_INVITACION_DIAS } from "@/lib/usuarios/clerk";
import { listarUsuarios, type UsuarioAdministrable } from "@/lib/usuarios/repo";
import { guardarAcceso, invitar, revocar } from "./actions";

// Quién tiene acceso cambia por fuera de esta pantalla —webhooks, otro
// Superadmin— así que no se cachea
export const dynamic = "force-dynamic";

export default async function PaginaUsuarios({ searchParams }: PageProps<"/usuarios">) {
  // Cada lista pagina por su cuenta: ?conAcceso=2&sinAcceso=3&invitaciones=1
  const params = await searchParams;

  // 1. Autorizar y leer PostgreSQL. Si el rol no administra usuarios, esto
  //    lanza y se responde con una pantalla, no con un error del servidor.
  let usuarios: UsuarioAdministrable[];
  try {
    usuarios = await consultar("usuarios:administrar", (db) => listarUsuarios(db));
  } catch (error) {
    if (!(error instanceof SinPermiso)) throw error;
    return (
      <>
        <EncabezadoPagina titulo="Usuarios" />
        <Card>
          <EstadoVacio
            titulo="No tienes permiso para administrar usuarios"
            descripcion="Solo el Superadmin concede accesos y edita la facultad de autorizar."
          />
        </Card>
      </>
    );
  }

  // 2. Clerk, ya fuera de la transacción: es una petición HTTP y no puede
  //    retener una conexión de PostgreSQL esperando a la red. El total llega
  //    con la respuesta: una página que ya no existe se pide otra vez, la última.
  const pedida = leerPagina(params.sinAcceso);
  const pedidaInvitaciones = leerPagina(params.invitaciones);
  let [clerk, pendientes] = await Promise.all([
    listarIdentidades(pedida),
    listarInvitacionesPendientes(pedidaInvitaciones),
  ]);
  const paginaClerk = acotarPagina(pedida, clerk.total);
  if (paginaClerk.actual !== pedida) clerk = await listarIdentidades(paginaClerk.actual);
  const paginaInvitaciones = acotarPagina(pedidaInvitaciones, pendientes.total);
  if (paginaInvitaciones.actual !== pedidaInvitaciones) {
    pendientes = await listarInvitacionesPendientes(paginaInvitaciones.actual);
  }
  const { identidades } = clerk;

  const sesion = await sesionActual();
  const miId = sesion.estado === "activa" ? sesion.usuario.id : null;

  const conAcceso = new Set(usuarios.map((u) => u.clerkUserId));
  const sinAcceso = identidades.filter((i) => !conAcceso.has(i.clerkUserId));
  const accesos = paginar(usuarios, leerPagina(params.conAcceso));
  // Los enlaces de una lista conservan la página de la otra.
  const paginas = parametrosDePaginas({ conAcceso: accesos.pagina, sinAcceso: paginaClerk, invitaciones: paginaInvitaciones });

  return (
    <>
      <EncabezadoPagina
        titulo="Usuarios"
        descripcion="Registro de usuarios y envío de invitaciones"
        acciones={<DescargarExcel href="/exportar/usuarios" />}
      />

      <Card className="mb-6">
        <CardHeader
          titulo="Con acceso"
          descripcion="Usuarios con acceso al sistema"
        />
        {usuarios.length === 0 ? (
          <EstadoVacio titulo="Todavía nadie tiene acceso" descripcion="Concede el acceso a una identidad de la lista de abajo." />
        ) : (
          accesos.filas.map((u) => (
            <FilaAcceso
              key={u.clerkUserId}
              modo="con-acceso"
              clerkUserId={u.clerkUserId}
              correo={u.correo}
              nombre={null}
              rol={u.rol}
              puedeAutorizar={u.puedeAutorizar}
              activo={u.activo}
              esTuCuenta={u.id === miId}
              accion={guardarAcceso}
            />
          ))
        )}
        <Paginacion pagina={accesos.pagina} ruta="/usuarios" parametros={paginas} parametro="conAcceso" sustantivo="usuarios con acceso" />
      </Card>

      <Card>
        <CardHeader
          titulo="Sin acceso"
          descripcion="Usuarios esperando el acceso al sistema"
        />
        {sinAcceso.length === 0 ? (
          <EstadoVacio
            titulo="Ninguna identidad pendiente en esta página"
            descripcion={paginaClerk.ultima > 1 ? "Hay más identidades en otras páginas." : undefined}
          />
        ) : (
          sinAcceso.map((i) => (
            <FilaAcceso
              key={i.clerkUserId}
              modo="sin-acceso"
              clerkUserId={i.clerkUserId}
              correo={i.correo}
              nombre={i.nombre}
              accion={guardarAcceso}
            />
          ))
        )}

        <Paginacion pagina={paginaClerk} ruta="/usuarios" parametros={paginas} parametro="sinAcceso" sustantivo="identidades en Clerk" />
      </Card>

      <Card className="mt-6">
        <CardHeader
          titulo="Invitaciones"
          descripcion={`Las invitaciones vencen a los ${VIGENCIA_INVITACION_DIAS} días`}
        />
        <FormularioInvitacion accion={invitar} />
        {pendientes.invitaciones.length === 0 ? (
          <EstadoVacio titulo="No hay invitaciones pendientes" />
        ) : (
          pendientes.invitaciones.map((i) => (
            <FilaInvitacion key={i.id} id={i.id} correo={i.correo} enviada={formatearInstante(i.enviadaEn)} accion={revocar} />
          ))
        )}
        <Paginacion pagina={paginaInvitaciones} ruta="/usuarios" parametros={paginas} parametro="invitaciones" sustantivo="invitaciones pendientes" />
      </Card>
    </>
  );
}
