import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, describe, it } from "node:test";
import { leerSemillas, NIVELES_MCER, validarIdioma } from "./semillas.js";

const idiomaValido = () => ({
  codigo: "pt",
  nombre: "Portugués",
  nombreNativo: "Português",
  modoPorDefecto: "desde_cero",
  activo: true,
  config: { explicacionesEnEspanol: { A1: 0.9, A2: 0.7, B1: 0.4, B2: 0.15, C1: 0, C2: 0 } },
  categoriasError: [{ clave: "falsos-amigos", nombre: "Falsos amigos", descripcion: "«Esquisito» no es «exquisito»." }],
  unidades: [
    {
      clave: "a1-01-saludos",
      nivel: "A1",
      titulo: "Saludos",
      objetivos: ["Ser capaz de saludar."],
      contenido: { vocabulario: ["olá — hola"], gramatica: ["Pronombres personales"] },
    },
  ],
});

const validar = (datos: unknown, archivo = "pt.json") => validarIdioma(JSON.stringify(datos), archivo);

describe("semillas de idiomas", () => {
  it("los archivos del repositorio son válidos y completos", () => {
    const { idiomas, categoriasGenerales } = leerSemillas();
    assert.deepEqual(idiomas.map((i) => i.codigo), ["de", "en", "fr", "it"]);
    assert.deepEqual(
      categoriasGenerales.map((c) => c.clave),
      ["gramatica", "vocabulario", "pronunciacion", "ortografia", "registro", "fluidez"],
    );
    const porCodigo = Object.fromEntries(idiomas.map((i) => [i.codigo, i]));
    assert.equal(porCodigo.en?.modoPorDefecto, "perfeccionamiento");
    for (const codigo of ["it", "fr", "de"]) {
      const idioma = porCodigo[codigo];
      assert.equal(idioma?.modoPorDefecto, "desde_cero", codigo);
      assert.ok(idioma.unidades.length >= 40, `${codigo}: ${idioma.unidades.length} unidades`);
    }
    for (const idioma of idiomas) {
      assert.ok(idioma.categoriasError.length >= 8, `${idioma.codigo}: pocas categorías`);
      // Las explicaciones en español bajan (o se mantienen) al subir de nivel.
      const p = Object.values(idioma.config.explicacionesEnEspanol);
      assert.ok(p.every((v, i) => i === 0 || v <= (p[i - 1] ?? 1)), idioma.codigo);
    }
  });

  it("desde cero: unidades A1, A2, B1, B2 y C1 en orden, con claves únicas y numeración consecutiva por nivel", () => {
    const desdeCero = leerSemillas().idiomas.filter((i) => i.modoPorDefecto === "desde_cero");
    assert.deepEqual(desdeCero.map((i) => i.codigo), ["de", "fr", "it"]);
    for (const { codigo, unidades } of desdeCero) {
      const claves = unidades.map((u) => u.clave);
      assert.equal(new Set(claves).size, claves.length, `${codigo}: claves repetidas`);
      // El orden en la base de datos es la posición en el array: los niveles van seguidos y de menor a mayor.
      const niveles = unidades.map((u) => u.nivel);
      const ordenados = [...niveles].sort((a, b) => NIVELES_MCER.indexOf(a) - NIVELES_MCER.indexOf(b));
      assert.deepEqual(niveles, ordenados, `${codigo}: niveles desordenados`);
      for (const nivel of ["A1", "A2", "B1", "B2", "C1"] as const) {
        const delNivel = unidades.filter((u) => u.nivel === nivel);
        assert.ok(delNivel.length >= 8, `${codigo} ${nivel}: ${delNivel.length} unidades`);
        // Cada clave empieza por su nivel y un número consecutivo dentro del nivel: a2-01-…, a2-02-…
        delNivel.forEach((u, i) => {
          const prefijo = `${nivel.toLowerCase()}-${String(i + 1).padStart(2, "0")}-`;
          assert.ok(u.clave.startsWith(prefijo), `${codigo}: «${u.clave}» debería empezar por «${prefijo}»`);
        });
      }
      for (const u of unidades) {
        assert.ok(u.objetivos.length >= 3 && u.contenido.gramatica && u.contenido.funciones, `${codigo}: ${u.clave} incompleta`);
      }
    }
  });

  it("acepta un idioma bien formado", () => {
    assert.equal(validar(idiomaValido()).codigo, "pt");
  });

  it("rechaza campos que faltan, valores fuera de rango y claves desconocidas, diciendo dónde", () => {
    const casos: [string, (d: ReturnType<typeof idiomaValido>) => unknown, RegExp][] = [
      ["sin nombre", ({ nombre: _n, ...resto }) => resto, /nombre/],
      ["modo desconocido", (d) => ({ ...d, modoPorDefecto: "intensivo" }), /modoPorDefecto/],
      ["nivel que no es MCER", (d) => ({ ...d, unidades: [{ ...d.unidades[0], nivel: "A3" }] }), /unidades\.0\.nivel/],
      ["proporción mayor que 1", (d) => ({ ...d, config: { explicacionesEnEspanol: { ...d.config.explicacionesEnEspanol, A1: 1.5 } } }), /A1/],
      ["clave con mayúsculas", (d) => ({ ...d, categoriasError: [{ ...d.categoriasError[0], clave: "Falsos_Amigos" }] }), /clave/],
      ["clave repetida", (d) => ({ ...d, categoriasError: [d.categoriasError[0], d.categoriasError[0]] }), /repetida/],
      ["campo inventado", (d) => ({ ...d, colores: ["verde"] }), /colores/],
      ["contenido sin vocabulario", (d) => ({ ...d, unidades: [{ ...d.unidades[0], contenido: { gramatica: ["x"] } }] }), /vocabulario/],
      ["sin unidades", (d) => ({ ...d, unidades: [] }), /unidades/],
    ];
    for (const [caso, cambiar, error] of casos) {
      assert.throws(() => validar(cambiar(idiomaValido())), error, caso);
    }
  });

  it("exige que el código coincida con el nombre del archivo y que sea JSON", () => {
    assert.throws(() => validar(idiomaValido(), "br.json"), /no coincide con el nombre del archivo/);
    assert.throws(() => validarIdioma("{ no es json", "pt.json"), /no es JSON válido/);
  });

  describe("desde un directorio", () => {
    const dir = mkdtempSync(join(tmpdir(), "ltech-semillas-"));
    after(() => rmSync(dir, { recursive: true, force: true }));
    const generales = readFileSync(new URL("../datos/categorias-generales.json", import.meta.url), "utf8");

    it("lee los idiomas y falla con el nombre del archivo roto", () => {
      mkdirSync(join(dir, "idiomas"));
      writeFileSync(join(dir, "categorias-generales.json"), generales);
      writeFileSync(join(dir, "idiomas", "pt.json"), JSON.stringify(idiomaValido()));
      const url = pathToFileURL(`${dir}/`);
      assert.deepEqual(leerSemillas(url).idiomas.map((i) => i.codigo), ["pt"]);
      writeFileSync(join(dir, "idiomas", "xx.json"), JSON.stringify({ ...idiomaValido(), codigo: "xx", activo: "sí" }));
      assert.throws(() => leerSemillas(url), /xx\.json no es válido:\n {2}- activo/);
    });
  });
});
