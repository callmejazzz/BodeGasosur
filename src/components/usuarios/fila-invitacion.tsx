"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { conConexion } from "@/lib/conexion";
import { ESTADO_INICIAL, type EstadoAcceso } from "@/lib/usuarios/formulario";
import { cn } from "@/lib/utils";

export function FilaInvitacion({
  id,
  correo,
  enviada,
  accion,
}: {
  id: string;
  correo: string;
  /** Ya formateada en el servidor, con la hora de México. */
  enviada: string;
  accion: (estado: EstadoAcceso, formData: FormData) => Promise<EstadoAcceso>;
}) {
  const [estado, enviar, enviando] = useActionState(
    conConexion(accion, (previo, mensaje) => ({ ...previo, mensaje, tono: "error" as const })),
    ESTADO_INICIAL,
  );

  return (
    <form
      action={enviar}
      className="grid items-center gap-4 border-b border-border px-5 py-4 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_auto]"
    >
      <input type="hidden" name="invitacionId" value={id} />

      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-foreground">{correo}</p>
        <p className="text-xs text-muted">Enviada el {enviada}</p>
        {estado.mensaje && (
          <p className={cn("mt-1 text-xs", estado.tono === "error" ? "text-danger" : "text-success")}>{estado.mensaje}</p>
        )}
      </div>

      <Button type="submit" variante="secundario" tamano="sm" disabled={enviando}>
        {enviando ? "Revocando…" : "Revocar"}
      </Button>
    </form>
  );
}
