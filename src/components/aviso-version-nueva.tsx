"use client";

import { useSyncExternalStore } from "react";
import { hayVersionNuevaDisponible, suscribirVersionNueva } from "@/lib/version-nueva";

/** Se muestra cuando el servidor ya corre otra versión, y se queda hasta recargar */
export function AvisoVersionNueva() {
  const visible = useSyncExternalStore(suscribirVersionNueva, hayVersionNuevaDisponible, () => false);
  if (!visible) return null;

  return (
    // En móvil sale de debajo de la barra (z-30), y el menú desplegado lo cubre (navegacion.tsx)
    <div className="pointer-events-none fixed inset-x-0 top-14 z-25 flex justify-center px-4 pt-4 lg:top-0">
      <p
        role="alert"
        className="pointer-events-auto w-full max-w-md animate-bajar rounded-lg border border-success/30 bg-success-soft px-4 py-3 text-sm font-medium text-success shadow-lg motion-reduce:animate-none"
      >
        Hay una nueva versión disponible. Por favor, recarga la página para continuar.
      </p>
    </div>
  );
}
