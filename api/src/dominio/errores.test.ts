import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ErrorDetectado } from "@nucleo/tipos";
import {
  type ErrorGuardado,
  erroresSuperados,
  normalizarClavePatron,
  prepararDetectados,
  registrarErrores,
  resolverCategoria,
} from "./errores.js";

const AHORA = new Date("2026-12-02T10:00:00Z");
const K = 5;

const detectado = (clavePatron: string, dicho = "I work here since 2019."): ErrorDetectado => ({
  clavePatron,
  categoria: "gramatica",
  dicho,
  correccion: "I've been working here since 2019.",
  explicacion: "Acción que empezó en el pasado y sigue.",
  gravedad: "repetido",
  nuevo: false,
});

const guardado = (clavePatron: string, estado: "activo" | "superado" = "activo", sesionesSinAparecer = 0): ErrorGuardado => ({
  id: `id-${clavePatron}`,
  clavePatron,
  estado,
  sesionesSinAparecer,
});

describe("registrarErrores (ADR 0005)", () => {
  it("crea los errores nuevos, activos y con todas sus apariciones", () => {
    const operaciones = registrarErrores([], [detectado("en.a"), detectado("en.b"), detectado("en.a", "otra frase")], K, AHORA);
    assert.deepEqual(operaciones.map((o) => [o.tipo, o.clavePatron]), [["crear", "en.a"], ["crear", "en.b"]]);
    const a = operaciones[0];
    assert.ok(a?.tipo === "crear");
    assert.equal(a.detectados.length, 2, "dos apariciones del mismo patrón en una sesión: un solo error que suma 2");
    assert.equal(a.detectados[0]?.dicho, "I work here since 2019.", "el primero es el ejemplo");
    assert.equal(a.ahora, AHORA);
  });

  it("incrementa un error activo que vuelve a aparecer y pone a cero sus ausencias", () => {
    const operaciones = registrarErrores([guardado("en.a", "activo", 3)], [detectado("en.a"), detectado("en.a")], K, AHORA);
    assert.equal(operaciones.length, 1);
    const [op] = operaciones;
    assert.ok(op?.tipo === "incrementar");
    assert.equal(op.id, "id-en.a");
    assert.equal(op.detectados.length, 2);
  });

  it("reactiva un error superado que vuelve a aparecer", () => {
    const [op] = registrarErrores([guardado("en.a", "superado", 7)], [detectado("en.a")], K, AHORA);
    assert.equal(op?.tipo, "reactivar");
  });

  it("cuenta una ausencia a los activos que no aparecen", () => {
    const [op] = registrarErrores([guardado("en.a", "activo", 1)], [], K, AHORA);
    assert.deepEqual(op, { tipo: "ausente", id: "id-en.a", clavePatron: "en.a", sesionesSinAparecer: 2 });
  });

  it("marca superado el activo que llega a K sesiones analizadas sin aparecer", () => {
    const operaciones = registrarErrores([guardado("en.a", "activo", K - 1)], [], K, AHORA);
    assert.deepEqual(operaciones, [{ tipo: "superar", id: "id-en.a", clavePatron: "en.a", sesionesSinAparecer: K, ahora: AHORA }]);
    assert.deepEqual(erroresSuperados(operaciones), ["en.a"]);
  });

  it("con K = 1, un activo que no aparece en la siguiente sesión ya está superado", () => {
    assert.equal(registrarErrores([guardado("en.a")], [], 1, AHORA)[0]?.tipo, "superar");
  });

  it("no toca los superados que siguen sin aparecer", () => {
    assert.deepEqual(registrarErrores([guardado("en.a", "superado", 5)], [], K, AHORA), []);
  });

  it("combina todos los casos en un orden estable: guardados primero, nuevos después", () => {
    const existentes = [guardado("en.activo"), guardado("en.superado", "superado"), guardado("en.casi", "activo", K - 1), guardado("en.lejos", "activo", 0)];
    const operaciones = registrarErrores(existentes, [detectado("en.nuevo"), detectado("en.superado"), detectado("en.activo")], K, AHORA);
    assert.deepEqual(operaciones.map((o) => `${o.tipo}:${o.clavePatron}`), [
      "incrementar:en.activo",
      "reactivar:en.superado",
      "superar:en.casi",
      "ausente:en.lejos",
      "crear:en.nuevo",
    ]);
    assert.deepEqual(erroresSuperados(operaciones), ["en.casi"]);
  });

  it("no hace nada sin errores guardados ni detectados", () => {
    assert.deepEqual(registrarErrores([], [], K, AHORA), []);
  });

  it("rechaza una K que no es un entero positivo", () => {
    for (const k of [0, -1, 1.5, Number.NaN]) assert.throws(() => registrarErrores([], [], k, AHORA), RangeError);
  });
});

describe("normalizarClavePatron", () => {
  it("deja igual una clave ya normalizada", () => {
    assert.equal(normalizarClavePatron("en.present-perfect-vs-past-simple", "en"), "en.present-perfect-vs-past-simple");
  });

  it("pasa a minúsculas, quita tildes y cambia espacios y guiones bajos por guiones", () => {
    assert.equal(normalizarClavePatron("  Present_Perfect vs Pasado Simple ", "en"), "en.present-perfect-vs-pasado-simple");
    assert.equal(normalizarClavePatron("Artículos determinados", "it"), "it.articulos-determinados");
  });

  it("solo deja [a-z0-9.-], sin separadores repetidos ni en los extremos", () => {
    assert.equal(normalizarClavePatron("--¡¡Phrasal verbs!!--  (look up)", "en"), "en.phrasal-verbs-look-up");
    assert.equal(normalizarClavePatron("a..b--c", "de"), "de.a.b-c");
  });

  it("añade el prefijo del idioma, sin duplicarlo", () => {
    assert.equal(normalizarClavePatron("preposiciones", "fr"), "fr.preposiciones");
    assert.equal(normalizarClavePatron("FR.Preposiciones", "fr"), "fr.preposiciones");
    assert.equal(normalizarClavePatron("en.en.algo", "en"), "en.en.algo", "solo se quita un prefijo");
  });

  it("si no queda nada, sin-clasificar", () => {
    assert.equal(normalizarClavePatron("¿¿??", "en"), "en.sin-clasificar");
    assert.equal(normalizarClavePatron("en.", "en"), "en.sin-clasificar");
  });

  it("limita la longitud sin dejar un separador al final", () => {
    const clave = normalizarClavePatron(`${"palabra-".repeat(40)}fin`, "en");
    assert.ok(clave.length <= 120);
    assert.match(clave, /^en\.[a-z0-9.-]*[a-z0-9]$/);
  });
});

describe("resolverCategoria y prepararDetectados", () => {
  const categorias = new Set(["gramatica", "vocabulario", "phrasal-verbs"]);

  it("mantiene una categoría conocida y cambia una inventada por gramatica", () => {
    assert.equal(resolverCategoria("Phrasal-Verbs ", categorias), "phrasal-verbs");
    assert.equal(resolverCategoria("tiempos-verbales-raros", categorias), "gramatica");
  });

  it("normaliza la clave y corrige «nuevo» según lo guardado", () => {
    const [a, b] = prepararDetectados(
      [{ ...detectado("Present Perfect"), nuevo: true }, { ...detectado("en.otra"), categoria: "inventada", nuevo: false }],
      "en",
      categorias,
      new Set(["en.present-perfect"]),
    );
    assert.equal(a?.clavePatron, "en.present-perfect");
    assert.equal(a?.nuevo, false, "ya estaba guardada aunque el modelo dijera que era nueva");
    assert.equal(b?.nuevo, true);
    assert.equal(b?.categoria, "gramatica");
  });
});
