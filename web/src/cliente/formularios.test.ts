import { describe, expect, it } from "vitest";
import { ErrorApi } from "./api";
import { comprobarContrasena, erroresDeFormulario } from "./formularios";

const CAMPOS = ["correo", "contrasena"] as const;

describe("erroresDeFormulario", () => {
  it("reparte los campos de datos_invalidos y no repite el resumen arriba", () => {
    const error = new ErrorApi({
      estado: 400,
      codigo: "datos_invalidos",
      mensaje: "Revisa los campos marcados.",
      campos: { correo: "Correo no válido." },
    });
    expect(erroresDeFormulario(error, CAMPOS)).toEqual({ campos: { correo: "Correo no válido." }, general: null, esperar: null });
  });

  it("un campo que no está en el formulario va arriba", () => {
    const error = new ErrorApi({
      estado: 400,
      codigo: "datos_invalidos",
      mensaje: "Revisa los datos.",
      campos: { cuerpo: "El cuerpo no es JSON." },
    });
    expect(erroresDeFormulario(error, CAMPOS).general).toBe("Revisa los datos. El cuerpo no es JSON.");
  });

  it("un error sin campos es general; con 429, cuánto esperar", () => {
    const error = new ErrorApi({ estado: 429, codigo: "demasiados_intentos", mensaje: "Espera.", reintentarEnSegundos: 120 });
    expect(erroresDeFormulario(error, CAMPOS)).toEqual({ campos: {}, general: "Espera.", esperar: 120 });
  });

  it("un error que no es de la API da un mensaje en español", () => {
    expect(erroresDeFormulario(new TypeError("x"), CAMPOS).general).toMatch(/inesperado/);
  });
});

describe("comprobarContrasena", () => {
  const cuenta = { nombre: "Lucía Martín", correo: "lucia.martin@ejemplo.com" };

  it("longitud mínima de 12", () => {
    expect(comprobarContrasena("corta", cuenta).longitud).toBe(false);
    expect(comprobarContrasena("doce letras!", cuenta).longitud).toBe(true);
  });

  it("sin nombre ni correo, sin importar tildes ni mayúsculas", () => {
    expect(comprobarContrasena("hola LUCIA que tal", cuenta).sinDatosPersonales).toBe(false);
    expect(comprobarContrasena("el gato de martín", cuenta).sinDatosPersonales).toBe(false);
    expect(comprobarContrasena("caballo grapa pila", cuenta).sinDatosPersonales).toBe(true);
  });
});
