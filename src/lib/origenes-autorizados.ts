// Los orígenes cuyos tokens de sesión acepta Clerk (claim azp)
// Sale de URL_APLICACION, la misma de la alerta diaria

type Entorno = Record<string, string | undefined>;

export function origenesAutorizados(entorno: Entorno = process.env): string[] {
  const texto = entorno.URL_APLICACION?.trim() ?? "";
  const produccion = entorno.NODE_ENV === "production";
  if (!texto) {
    if (produccion) throw new Error("Falta URL_APLICACION: sin ella, Clerk aceptaría sesiones de cualquier subdominio.");
    // Fuera de producción, sin la variable, Clerk no revisa azp.
    return [];
  }
  let url: URL;
  try {
    url = new URL(texto);
  } catch {
    throw new Error("URL_APLICACION no es una URL válida.");
  }
  if (produccion && url.protocol !== "https:") throw new Error("URL_APLICACION debe usar https en producción.");
  return [url.origin];
}
