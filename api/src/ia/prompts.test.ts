import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { cargarPrompt, cargarPromptsActivos, directorioPrompts, interpretarPrompt, PROMPTS, rellenarPrompt } from "./prompts.js";

const prompt = (cabecera: string, cuerpo: string) => `---\n${cabecera}\n---\n${cuerpo}`;
const valido = prompt("uso: prueba\nversion: prueba/v1\nvariables: [idioma, nivel]", "Habla en {{idioma}} a nivel {{ nivel }}.");

describe("prompts: cabecera y variables", () => {
  it("interpreta la cabecera y el cuerpo, también con fines de línea de Windows y BOM", () => {
    const p = interpretarPrompt(`\uFEFF${valido.replaceAll("\n", "\r\n")}`, "prueba");
    assert.deepEqual(p, { uso: "prueba", version: "prueba/v1", variables: ["idioma", "nivel"], cuerpo: "Habla en {{idioma}} a nivel {{ nivel }}." });
  });

  it("rellena las variables, sin volver a sustituir lo que trae un valor", () => {
    const p = interpretarPrompt(valido, "prueba");
    assert.equal(rellenarPrompt(p, { idioma: "inglés {{nivel}}", nivel: "B2" }), "Habla en inglés {{nivel}} a nivel B2.");
  });

  it("falla si falta o sobra alguna variable al rellenar", () => {
    const p = interpretarPrompt(valido, "prueba");
    assert.throws(() => rellenarPrompt(p, { idioma: "inglés" }), /faltan nivel/);
    assert.throws(() => rellenarPrompt(p, { idioma: "inglés", nivel: "B2", nivle: "B2" }), /sobran nivle/);
    assert.throws(() => rellenarPrompt(p, { idioma: "inglés", nivle: "B2" }), /faltan nivel; sobran nivle/);
  });

  it("falla si el texto usa una variable sin declarar o declara una que no usa", () => {
    assert.throws(() => interpretarPrompt(prompt("uso: x\nversion: x/v1\nvariables: [idioma]", "{{idioma}} {{nivel}}"), "x"), /sin declarar: nivel/);
    assert.throws(() => interpretarPrompt(prompt("uso: x\nversion: x/v1\nvariables: [idioma, nivel]", "{{idioma}}"), "x"), /no usa: nivel/);
    assert.throws(() => interpretarPrompt(prompt("uso: x\nversion: x/v1\nvariables: [idioma, idioma]", "{{idioma}}"), "x"), /dos veces/);
  });

  it("falla con llaves dobles que no son una variable válida", () => {
    assert.throws(() => interpretarPrompt(prompt("uso: x\nversion: x/v1\nvariables: []", "Hola {{ Nivel }}"), "x"), /llaves dobles/);
  });

  it("falla sin cabecera o con una cabecera incompleta", () => {
    assert.throws(() => interpretarPrompt("Sin cabecera {{x}}", "x"), /cabecera YAML/);
    assert.throws(() => interpretarPrompt(prompt("version: x/v1\nvariables: []", "hola"), "x"), /falta «uso»/);
    assert.throws(() => interpretarPrompt(prompt("uso: x\nversion: x/v1\nvariables: idioma", "{{idioma}}"), "x"), /debe ser una lista/);
    assert.throws(() => interpretarPrompt(prompt("uso: x\nuso: y\nversion: x/v1\nvariables: []", "hola"), "x"), /repetida/);
  });
});

describe("prompts: archivos", () => {
  const temporal = mkdtempSync(join(tmpdir(), "ltech-prompts-"));
  after(() => rmSync(temporal, { recursive: true, force: true }));

  it("carga todos los prompts activos del repositorio y su versión coincide con el archivo", () => {
    const prompts = cargarPromptsActivos();
    assert.deepEqual(prompts.map((p) => p.version), Object.values(PROMPTS));
    for (const p of prompts) assert.ok(p.variables.length > 0 && p.cuerpo.length > 100, p.version);
  });

  it("usa la caché: la segunda carga devuelve el mismo objeto", () => {
    assert.equal(cargarPrompt(PROMPTS.tutor), cargarPrompt(PROMPTS.tutor));
  });

  it("rechaza una versión de cabecera que no coincide con el archivo y una ruta rara", () => {
    mkdirSync(join(temporal, "prueba"));
    writeFileSync(join(temporal, "prueba", "v1.md"), prompt("uso: prueba\nversion: prueba/v2\nvariables: []", "hola"));
    assert.throws(() => cargarPrompt("prueba/v1", pathToFileURL(`${temporal}/`)), /version «prueba\/v2»/);
    assert.throws(() => cargarPrompt("../secretos/v1"), /no válida/);
  });

  it("busca el directorio en los candidatos y explica dónde ha mirado si no lo encuentra", () => {
    const existe = pathToFileURL(`${temporal}/`);
    const noExiste = pathToFileURL(`${join(temporal, "no-existe")}/`);
    assert.equal(directorioPrompts([noExiste, existe]), existe);
    assert.throws(() => directorioPrompts([noExiste]), /No se encuentran los prompts/);
  });
});
