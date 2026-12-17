import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { afterEach, describe, expect, it, vi } from "vitest";

// El aviso de versión nueva es estado del módulo: cada prueba lo carga de cero
async function cargar() {
  vi.resetModules();
  const conexion = await import("@/lib/conexion");
  const version = await import("@/lib/version-nueva");
  const { SIN_CONEXION } = await import("@/lib/mensajes");
  return { ...conexion, ...version, SIN_CONEXION };
}

const accionInexistente = () => Promise.reject(new UnrecognizedActionError('Server Action "abc" was not found on the server.'));

describe("llamarAlServidor", () => {
  afterEach(() => vi.restoreAllMocks());

  it("devuelve lo que responde la acción", async () => {
    const { llamarAlServidor } = await cargar();
    expect(await llamarAlServidor(async () => "listo", () => "sin conexión")).toBe("listo");
  });

  it("sin conexión, avisa en el formulario y no anuncia versión nueva", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { llamarAlServidor, hayVersionNuevaDisponible, SIN_CONEXION } = await cargar();

    const r = await llamarAlServidor(() => Promise.reject(new TypeError("Failed to fetch")), (mensaje) => mensaje);

    expect(r).toBe(SIN_CONEXION);
    expect(hayVersionNuevaDisponible()).toBe(false);
  });

  it("si la acción ya no existe en el servidor, anuncia versión nueva sin mensaje en el formulario", async () => {
    const { llamarAlServidor, hayVersionNuevaDisponible, suscribirVersionNueva } = await cargar();
    const oyente = vi.fn();
    suscribirVersionNueva(oyente);

    const r = await llamarAlServidor(accionInexistente, (mensaje) => ({ ok: false, mensaje }));

    expect(r).toEqual({ ok: false, mensaje: "" });
    expect(hayVersionNuevaDisponible()).toBe(true);
    expect(oyente).toHaveBeenCalledOnce();
  });

  it("anuncia la versión nueva una sola vez aunque fallen varias acciones", async () => {
    const { llamarAlServidor, suscribirVersionNueva } = await cargar();
    const oyente = vi.fn();
    suscribirVersionNueva(oyente);

    await llamarAlServidor(accionInexistente, () => null);
    await llamarAlServidor(accionInexistente, () => null);

    expect(oyente).toHaveBeenCalledOnce();
  });

  it("conConexion conserva el estado anterior al anunciar versión nueva", async () => {
    const { conConexion } = await cargar();
    const accion = conConexion<{ valor: string; mensaje: string }, []>(accionInexistente, (previo, mensaje) => ({ ...previo, mensaje }));

    expect(await accion({ valor: "Pieza", mensaje: "anterior" })).toEqual({ valor: "Pieza", mensaje: "" });
  });
});
