"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/campos";
import { conConexion } from "@/lib/conexion";
import { ESTADO_INICIAL, type EstadoInvitacion } from "@/lib/usuarios/formulario";
import { cn } from "@/lib/utils";

export function FormularioInvitacion({
  accion,
}: {
  accion: (estado: EstadoInvitacion, formData: FormData) => Promise<EstadoInvitacion>;
}) {
  const [estado, enviar, enviando] = useActionState(
    conConexion(accion, (previo, mensaje) => ({ ...previo, mensaje, tono: "error" as const })),
    ESTADO_INICIAL as EstadoInvitacion,
  );

  return (
    <form action={enviar} className="flex flex-col gap-2 border-b border-border px-5 py-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Input
          type="email"
          name="correo"
          required
          autoComplete="off"
          placeholder="correo@ejemplo.com"
          aria-label="Correo de la persona que invitas"
          defaultValue={estado.correo ?? ""}
          className="sm:max-w-sm"
        />
        <Button type="submit" tamano="sm" disabled={enviando}>
          {enviando ? "Enviando…" : "Invitar"}
        </Button>
      </div>
      {estado.mensaje && (
        <p className={cn("text-xs", estado.tono === "error" ? "text-danger" : "text-success")}>{estado.mensaje}</p>
      )}
    </form>
  );
}
