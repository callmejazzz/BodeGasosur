/** Estado que la acción de acceso devuelve a cada fila del formulario. */
export type EstadoAcceso = {
  mensaje: string | null;
  tono: "exito" | "error" | null;
};

export const ESTADO_INICIAL: EstadoAcceso = { mensaje: null, tono: null };

/** Tras un error vuelve el correo capturado, para no tener que escribirlo de nuevo. */
export type EstadoInvitacion = EstadoAcceso & { correo?: string };
