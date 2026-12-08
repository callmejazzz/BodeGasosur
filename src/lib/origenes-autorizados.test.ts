import { describe, expect, it } from "vitest";
import { origenesAutorizados } from "./origenes-autorizados";

describe("origenesAutorizados", () => {
  it("deja solo el origen de URL_APLICACION", () => {
    expect(origenesAutorizados({ NODE_ENV: "production", URL_APLICACION: " https://bode.gasosurnet.com/ " })).toEqual([
      "https://bode.gasosurnet.com",
    ]);
    expect(origenesAutorizados({ URL_APLICACION: "http://localhost:3000" })).toEqual(["http://localhost:3000"]);
  });

  it("en producción exige la variable y https", () => {
    expect(() => origenesAutorizados({ NODE_ENV: "production" })).toThrow("Falta URL_APLICACION");
    expect(() => origenesAutorizados({ NODE_ENV: "production", URL_APLICACION: "http://bode.gasosurnet.com" })).toThrow(
      "debe usar https",
    );
  });

  it("rechaza una URL inválida y, fuera de producción, sin la variable no restringe", () => {
    expect(() => origenesAutorizados({ URL_APLICACION: "no es url" })).toThrow("no es una URL válida");
    expect(origenesAutorizados({})).toEqual([]);
  });
});
