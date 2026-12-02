/**
 * Migración del cifrado en el arranque (v1 y texto en claro → v2 con AAD), con PostgreSQL real. Solo corre si
 * TEST_DATABASE_URL está definida.
 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { CIFRADAS, COLUMNAS_CIFRADAS, crearCifrador, iniciarCifrado } from "./cifrado.js";
import { migrar, type Pool } from "./db.js";
import { poolPruebas, SIN_BD, vaciarBaseDatos } from "./pruebas/bd.js";
import { migrarCifrado } from "./recifrado.js";
import { cargarSemillas } from "./semillas.js";

const clave = randomBytes(32);
const antiguo = crearCifrador(clave);

describe("migración del cifrado al arrancar", { skip: SIN_BD }, () => {
  let pool: Pool;
  const ids = { usuario: randomUUID(), perfil: randomUUID(), sesion: randomUUID(), mensaje: randomUUID(), error: randomUUID(), aparicion: randomUUID(), tarjeta: randomUUID(), evaluacion: randomUUID() };

  before(async () => {
    iniciarCifrado(clave);
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
    await migrar(pool);
    await cargarSemillas(pool);
    // Datos como los dejaba la versión anterior: v1 sin AAD y, en las columnas nuevas, texto en claro.
    const v1 = antiguo.cifrarV1;
    await pool.query("INSERT INTO usuarios (id, correo, nombre, hash_contrasena) VALUES ($1, 'a@b.test', 'A', 'x')", [ids.usuario]);
    await pool.query("INSERT INTO perfiles_idioma (id, usuario_id, idioma_codigo, modo) VALUES ($1, $2, 'en', 'perfeccionamiento')", [ids.perfil, ids.usuario]);
    await pool.query(
      `INSERT INTO sesiones (id, perfil_id, tipo, estado, resumen, tarea_manana, prompt_sistema)
       VALUES ($1, $2, 'conversacion', 'analizada', $3, $4, $5)`,
      [ids.sesion, ids.perfil, v1("resumen antiguo"), v1("tarea antigua"), v1("prompt antiguo")],
    );
    await pool.query("INSERT INTO mensajes_sesion (id, sesion_id, orden, rol, contenido) VALUES ($1, $2, 0, 'usuario', $3)", [ids.mensaje, ids.sesion, v1("hola antiguo")]);
    await pool.query("INSERT INTO analisis_sesion (sesion_id, datos, modelo, version_prompt) VALUES ($1, $2, 'm', 'analisis/v1')", [ids.sesion, v1("{}")]);
    await pool.query(
      `INSERT INTO evaluaciones (id, perfil_id, sesion_id, tipo, niveles, justificacion, modelo, version_prompt)
       VALUES ($1, $2, $3, 'inicial', '{}', $4, 'm', 'evaluacion/v1.resultado')`,
      [ids.evaluacion, ids.perfil, ids.sesion, v1("justificación antigua")],
    );
    await pool.query(
      `INSERT INTO errores (id, perfil_id, categoria_id, clave_patron, dicho, correccion, explicacion)
       SELECT $1, $2, id, 'en.x', $3, $4, 'explicación en claro' FROM categorias_error WHERE clave = 'gramatica' AND idioma_codigo IS NULL`,
      [ids.error, ids.perfil, v1("dicho antiguo"), v1("corrección antigua")],
    );
    await pool.query(
      `INSERT INTO apariciones_error (id, error_id, sesion_id, dicho, correccion, gravedad) VALUES ($1, $2, $3, $4, $5, 'menor')`,
      [ids.aparicion, ids.error, ids.sesion, v1("dicho antiguo"), v1("corrección antigua")],
    );
    await pool.query(
      "INSERT INTO tarjetas_vocabulario (id, perfil_id, expresion, traduccion, ejemplo) VALUES ($1, $2, 'to roll out', 'desplegar', 'ejemplo en claro')",
      [ids.tarjeta, ids.perfil],
    );
  });
  after(() => pool.end());

  it("pasa a v2 lo cifrado en v1 y lo que estaba en claro, sin cambiar el texto", async () => {
    const reescritos = await migrarCifrado(pool);
    assert.deepEqual(reescritos, {
      "mensajes_sesion.contenido": 1,
      "sesiones.prompt_sistema": 1,
      "sesiones.resumen": 1,
      "sesiones.tarea_manana": 1,
      "analisis_sesion.datos": 1,
      "evaluaciones.justificacion": 1,
      "errores.dicho": 1,
      "errores.correccion": 1,
      "errores.explicacion": 1,
      "apariciones_error.dicho": 1,
      "apariciones_error.correccion": 1,
      "tarjetas_vocabulario.ejemplo": 1,
    });
    for (const columna of COLUMNAS_CIFRADAS) {
      const { rows } = await pool.query<{ valor: string }>(`SELECT ${columna.columna} AS valor FROM ${columna.tabla} WHERE ${columna.columna} IS NOT NULL`);
      for (const { valor } of rows) assert.match(valor, /^v2:/, `${columna.tabla}.${columna.columna}`);
    }
    const uno = async (sql: string) => ((await pool.query<{ v: string }>(sql)).rows[0]?.v ?? "");
    assert.equal(CIFRADAS.mensaje.descifrar(ids.mensaje, await uno("SELECT contenido AS v FROM mensajes_sesion")), "hola antiguo");
    assert.equal(CIFRADAS.resumen.descifrar(ids.sesion, await uno("SELECT resumen AS v FROM sesiones")), "resumen antiguo");
    assert.equal(CIFRADAS.analisis.descifrar(ids.sesion, await uno("SELECT datos AS v FROM analisis_sesion")), "{}");
    assert.equal(CIFRADAS.errorExplicacion.descifrar(ids.error, await uno("SELECT explicacion AS v FROM errores")), "explicación en claro");
    assert.equal(CIFRADAS.aparicionDicho.descifrar(ids.aparicion, await uno("SELECT dicho AS v FROM apariciones_error")), "dicho antiguo");
    assert.equal(CIFRADAS.tarjetaEjemplo.descifrar(ids.tarjeta, await uno("SELECT ejemplo AS v FROM tarjetas_vocabulario")), "ejemplo en claro");
    // Y ya van atados a su fila: el resumen no vale como tarea.
    const resumen = await uno("SELECT resumen AS v FROM sesiones");
    assert.throws(() => CIFRADAS.tareaManana.descifrar(ids.sesion, resumen), /se ha movido de sitio/);
  });

  it("es idempotente: la segunda vez no toca nada", async () => {
    const antes = (await pool.query("SELECT contenido FROM mensajes_sesion")).rows;
    assert.deepEqual(await migrarCifrado(pool), {});
    assert.deepEqual((await pool.query("SELECT contenido FROM mensajes_sesion")).rows, antes);
  });

  it("con otra clave no arranca: un v1 que no se descifra es un error, no texto en claro", async () => {
    await pool.query("UPDATE mensajes_sesion SET contenido = $1", [crearCifrador(randomBytes(32)).cifrarV1("de otra clave")]);
    await assert.rejects(migrarCifrado(pool), /CLAVE_CIFRADO es la misma/);
  });
});
