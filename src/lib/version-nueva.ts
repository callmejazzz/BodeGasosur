/**
 * Si una Server Action de esta página ya no existe en el servidor, este corre otra versión.
 */
let hayVersionNueva = false;
const oyentes = new Set<() => void>();

export function avisarVersionNueva() {
  if (hayVersionNueva) return;
  hayVersionNueva = true;
  for (const oyente of oyentes) oyente();
}

export function suscribirVersionNueva(oyente: () => void) {
  oyentes.add(oyente);
  return () => {
    oyentes.delete(oyente);
  };
}

export const hayVersionNuevaDisponible = () => hayVersionNueva;
