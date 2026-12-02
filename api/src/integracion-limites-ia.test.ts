/**
 * Límites de uso de la IA con PostgreSQL real: cuota diaria, concurrencia por usuario y cancelación de las
 * llamadas de abrir y finalizar si el cliente se va. Solo corren si TEST_DATABASE_URL está definida.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Perfil, Sesion } from "@nucleo/tipos";
import { iniciarCifrado } from "./cifrado.js";
import { migrar, type Pool } from "./db.js";
import { crearProveedorFalso } from "./ia/falso.js";
import { IAAbortada, type PeticionEstructurada, type ProveedorIA } from "./ia/proveedor.js";
import { cookieDe, levantar, poolPruebas, SIN_BD, type Servidor, vaciarBaseDatos } from "./pruebas/bd.js";
import { cargarSemillas } from "./semillas.js";

process.env.LTECH_SIN_REGISTRO = "1";

/** Proveedor falso que apunta las señales y puede quedarse esperando en `generarEstructurado` hasta que lo cancelen. */
function proveedorEspia() {
  const falso = crearProveedorFalso();
  const lento = crearProveedorFalso({ retardoMs: 30 });
  const estado = { señales: [] as (AbortSignal | undefined)[], colgarEstructurado: false, lento: false, empezado: () => undefined as void };
  const ia: ProveedorIA = {
    nombre: "espia",
    conversar(peticion) {
      estado.señales.push(peticion.señal);
      return (estado.lento ? lento : falso).conversar(peticion);
    },
    generarEstructurado<T>(peticion: PeticionEstructurada<T>) {
      estado.señales.push(peticion.señal);
      if (!estado.colgarEstructurado) return falso.generarEstructurado(peticion);
      estado.empezado();
      return new Promise((_resolve, reject) => {
        peticion.señal?.addEventListener("abort", () => reject(new IAAbortada()));
      });
    },
  };
  return { ia, estado };
}

describe("límites de uso de la IA", { skip: SIN_BD }, () => {
  let pool: Pool;
  let api: Servidor;
  const espia = proveedorEspia();
  let cookie = "";
  const pedir = (ruta: string, metodo = "GET", cuerpo?: unknown, señal?: AbortSignal) => api.pedir(ruta, { metodo, cuerpo, cookie, señal });
  const error = async (r: Response) => ((await r.json()) as { error: { codigo: string; mensaje: string } }).error;

  before(async () => {
    iniciarCifrado(Buffer.alloc(32, 3));
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
    await migrar(pool);
    await cargarSemillas(pool);
    api = await levantar({
      pool,
      origenesPermitidos: ["http://localhost:3000"],
      registroAbierto: true,
      ia: espia.ia,
      limitesIA: { llamadasDiarias: 4, concurrencia: 1, mensajesContexto: 4 },
    });
    cookie = cookieDe(await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: { correo: "l@ejemplo.test", nombre: "L", contrasena: "caballo-correcto-pila-grapa" } }));
  });
  after(async () => {
    await api.cerrar();
    await pool.end();
  });

  it("pasa la señal de cancelación al abrir y al finalizar; si el cliente se va al finalizar, no queda fallida", async () => {
    const { perfil, sesion } = (await (await pedir("/api/perfiles", "POST", { idioma: "en" })).json()) as { perfil: Perfil; sesion: Sesion };
    assert.ok(espia.estado.señales.at(-1) instanceof AbortSignal, "saludo de la evaluación");
    assert.ok(perfil.id);
    await (await pedir(`/api/sesiones/${sesion.id}/mensajes`, "POST", { contenido: "Hello" })).text();

    espia.estado.colgarEstructurado = true;
    const cancelar = new AbortController();
    const empezado = new Promise<void>((resolve) => (espia.estado.empezado = resolve));
    const peticion = pedir(`/api/sesiones/${sesion.id}/finalizar`, "POST", undefined, cancelar.signal).catch(() => undefined);
    await empezado;
    const señal = espia.estado.señales.at(-1);
    assert.ok(señal instanceof AbortSignal && !señal.aborted);
    cancelar.abort();
    await peticion;
    for (let i = 0; i < 50 && !señal.aborted; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(señal.aborted, true, "la API cancela la llamada a la IA");
    espia.estado.colgarEstructurado = false;
    // Se puede reintentar: sigue finalizada, no fallida.
    const { rows } = await pool.query<{ estado: string }>("SELECT estado FROM sesiones WHERE id = $1", [sesion.id]);
    assert.equal(rows[0]?.estado, "finalizada");
  });

  it("al llegar a la cuota diaria, 429 cuota_ia_agotada con Retry-After y sin sesión a medias", async () => {
    // Van 3 llamadas (saludo, turno, finalizar cancelado): queda 1.
    const { rows: [uso] } = await pool.query<{ llamadas: number }>("SELECT llamadas FROM uso_ia");
    assert.equal(uso?.llamadas, 3);
    const { perfiles } = (await (await pedir("/api/perfiles")).json()) as { perfiles: Perfil[] };
    const perfilId = perfiles[0]?.id ?? "";
    const { rows: [enCurso] } = await pool.query<{ id: string }>("SELECT id FROM sesiones WHERE estado = 'finalizada'");
    assert.equal((await pedir(`/api/sesiones/${enCurso?.id}/finalizar`, "POST")).status, 200, "la cuarta llamada");

    const antes = (await pool.query("SELECT 1 FROM sesiones")).rowCount;
    const r = await pedir("/api/sesiones", "POST", { perfilId, tipo: "conversacion" });
    assert.equal(r.status, 429);
    assert.ok(Number(r.headers.get("retry-after")) > 0);
    const e = await error(r);
    assert.equal(e.codigo, "cuota_ia_agotada");
    assert.match(e.mensaje, /máximo de 4 respuestas del tutor por hoy/);
    assert.equal((await pool.query("SELECT 1 FROM sesiones")).rowCount, antes, "la sesión que no pudo saludar se borra");

    // Mañana (otro día en uso_ia), vuelve a haber cuota.
    await pool.query("UPDATE uso_ia SET dia = dia - 1");
    assert.equal((await pedir("/api/sesiones", "POST", { perfilId, tipo: "conversacion" })).status, 201);
  });

  it("una llamada a la vez por usuario: la segunda, 429 ia_ocupada (y no gasta cuota)", async () => {
    await pool.query("DELETE FROM uso_ia");
    const { rows: [sesion] } = await pool.query<{ id: string }>("SELECT id FROM sesiones WHERE estado = 'en_curso'");
    espia.estado.lento = true;
    try {
      const turno = pedir(`/api/sesiones/${sesion?.id}/mensajes`, "POST", { contenido: "Tell me something long" });
      await new Promise((r) => setTimeout(r, 30));
      const segundo = await pedir("/api/perfiles", "POST", { idioma: "it" });
      assert.equal(segundo.status, 429);
      assert.equal((await error(segundo)).codigo, "ia_ocupada");
      await (await turno).text();
    } finally {
      espia.estado.lento = false;
    }
    const { rows } = await pool.query<{ llamadas: number }>("SELECT llamadas FROM uso_ia");
    assert.equal(rows[0]?.llamadas, 1, "solo el turno");
  });
});
