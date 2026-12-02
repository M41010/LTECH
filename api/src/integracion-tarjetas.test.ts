/**
 * Pruebas de integración del repaso de vocabulario con PostgreSQL real y el proveedor de IA falso (sin red): el
 * análisis crea tarjetas → salen pendientes → se repasan (FSRS del núcleo) → dejan de estar pendientes; la lista
 * con búsqueda, el borrado, las notas no válidas, el reintento de un repaso ya guardado y el aislamiento entre
 * usuarios. Solo corren si TEST_DATABASE_URL está definida.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Perfil, Sesion, TarjetaVocabulario } from "@nucleo/tipos";
import { iniciarCifrado } from "./cifrado.js";
import { migrar, type Pool } from "./db.js";
import { cookieDe, levantar, poolPruebas, SIN_BD, type Servidor, vaciarBaseDatos } from "./pruebas/bd.js";
import { cargarSemillas } from "./semillas.js";

process.env.LTECH_SIN_REGISTRO = "1";

type Pendientes = { tarjetas: TarjetaVocabulario[]; total: number };
type Lista = { tarjetas: TarjetaVocabulario[]; total: number; pagina: number; porPagina: number };
type Repaso = { tarjeta: TarjetaVocabulario; proximoRepaso: string; intervaloDias: number };

describe("API del vocabulario: tarjetas pendientes, repaso, lista y borrado", { skip: SIN_BD }, () => {
  let pool: Pool;
  let api: Servidor;
  let lucia = "";
  let otra = "";
  let perfil: Perfil;
  let perfilOtra: Perfil;

  const pedir = (ruta: string, opciones: { metodo?: string; cuerpo?: unknown; cookie?: string } = {}) =>
    api.pedir(ruta, { cookie: lucia, ...opciones });
  const json = async <T>(r: Response, estado = 200): Promise<T> => {
    const cuerpo = (await r.json()) as T;
    assert.equal(r.status, estado, JSON.stringify(cuerpo));
    return cuerpo;
  };
  const error = async (r: Response) => ((await r.json()) as { error: { codigo: string; campos?: Record<string, string> } }).error;
  const repasar = (id: string, cuerpo: unknown, cookie = lucia) => api.pedir(`/api/tarjetas/${id}/repaso`, { metodo: "POST", cuerpo, cookie });
  const pendientes = (perfilId: string, cookie = lucia, query = "") => api.pedir(`/api/perfiles/${perfilId}/tarjetas/pendientes${query}`, { cookie });
  const vocabularioPendiente = async (perfilId: string, cookie = lucia) =>
    (await json<{ vocabularioPendiente: number }>(await api.pedir(`/api/perfiles/${perfilId}`, { cookie }))).vocabularioPendiente;

  /** Crea el perfil, hace la evaluación y una conversación analizada: el análisis del proveedor falso deja dos tarjetas. */
  async function perfilConTarjetas(cookie: string): Promise<Perfil> {
    const { perfil: creado, sesion: evaluacion } = await json<{ perfil: Perfil; sesion: Sesion }>(
      await api.pedir("/api/perfiles", { metodo: "POST", cuerpo: { idioma: "en" }, cookie }),
      201,
    );
    const turno = async (sesionId: string) => {
      const r = await api.pedir(`/api/sesiones/${sesionId}/mensajes`, { metodo: "POST", cuerpo: { contenido: "I have been working here for years." }, cookie });
      assert.equal(r.status, 200);
      await r.text();
      await json(await api.pedir(`/api/sesiones/${sesionId}/finalizar`, { metodo: "POST", cookie }));
    };
    await turno(evaluacion.id);
    const { sesion } = await json<{ sesion: Sesion }>(
      await api.pedir("/api/sesiones", { metodo: "POST", cuerpo: { perfilId: creado.id, tipo: "conversacion" }, cookie }),
      201,
    );
    await turno(sesion.id);
    return creado;
  }

  before(async () => {
    iniciarCifrado(Buffer.alloc(32, 7));
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
    await migrar(pool);
    await cargarSemillas(pool);
    api = await levantar({ pool, origenesPermitidos: ["http://localhost:3000"], registroAbierto: true });
    const registrar = async (correo: string, nombre: string) =>
      cookieDe(await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: { correo, nombre, contrasena: "caballo-correcto-pila-grapa" } }));
    lucia = await registrar("lucia@ejemplo.test", "Lucía");
    otra = await registrar("otra@ejemplo.test", "Otra");
    perfil = await perfilConTarjetas(lucia);
    perfilOtra = await perfilConTarjetas(otra);
  });
  after(async () => {
    await api.cerrar();
    await pool.end();
  });

  it("el análisis crea tarjetas nuevas que vencen ya: salen pendientes, por vencimiento, con su estado FSRS", async () => {
    const r = await json<Pendientes>(await pendientes(perfil.id));
    assert.equal(r.total, 2);
    assert.deepEqual(r.tarjetas.map((t) => t.expresion).sort(), ["to look into", "to roll out"]);
    for (const t of r.tarjetas) {
      assert.equal(t.estado, "nueva");
      assert.equal(t.repeticiones, 0);
      assert.equal(t.ultimoRepaso, null);
      assert.ok(t.traduccion && t.ejemplo !== undefined);
    }
    const vencimientos = r.tarjetas.map((t) => Date.parse(t.vence));
    assert.deepEqual(vencimientos, [...vencimientos].sort((a, b) => a - b));
    assert.equal(await vocabularioPendiente(perfil.id), 2, "el detalle del perfil cuenta con el mismo criterio");

    const limitado = await json<Pendientes>(await pendientes(perfil.id, lucia, "?limite=1"));
    assert.equal(limitado.tarjetas.length, 1);
    assert.equal(limitado.total, 2, "el total no depende del límite");

    for (const query of ["?limite=0", "?limite=101", "?limite=abc", "?limite=1.5"]) {
      const malo = await pendientes(perfil.id, lucia, query);
      assert.equal(malo.status, 400, query);
      assert.ok((await error(malo)).campos?.limite, query);
    }
  });

  it("repasar: aplica FSRS, guarda el repaso y la tarjeta deja de estar pendiente", async () => {
    const { tarjetas } = await json<Pendientes>(await pendientes(perfil.id));
    const [primera, segunda] = tarjetas as [TarjetaVocabulario, TarjetaVocabulario];

    const antes = Date.now();
    const r = await json<Repaso>(await repasar(primera.id, { nota: 3, venceVisto: primera.vence }));
    assert.equal(r.tarjeta.id, primera.id);
    assert.equal(r.tarjeta.estado, "repaso", "«Bien» en una nueva la saca de aprendizaje (ADR 0009)");
    assert.equal(r.tarjeta.repeticiones, 1);
    assert.ok(r.tarjeta.ultimoRepaso && Date.parse(r.tarjeta.ultimoRepaso) >= antes - 1000);
    assert.equal(r.proximoRepaso, r.tarjeta.vence);
    assert.ok(r.intervaloDias >= 1);
    assert.ok(Date.parse(r.proximoRepaso) > Date.now() + 23 * 3600_000);

    // «Otra vez»: vuelve en el paso de aprendizaje (10 min), así que tampoco está pendiente ahora.
    const otraVez = await json<Repaso>(await repasar(segunda.id, { nota: 1 }));
    assert.equal(otraVez.tarjeta.estado, "aprendiendo");
    assert.ok(Math.abs(otraVez.intervaloDias - 10 / 1440) < 1e-9);

    const despues = await json<Pendientes>(await pendientes(perfil.id));
    assert.equal(despues.total, 0);
    assert.deepEqual(despues.tarjetas, []);
    assert.equal(await vocabularioPendiente(perfil.id), 0);

    const { rows } = await pool.query<{ nota: number; estabilidad_antes: number; dificultad_antes: number; dias_transcurridos: number }>(
      "SELECT nota, estabilidad_antes, dificultad_antes, dias_transcurridos FROM repasos_tarjeta WHERE tarjeta_id = $1",
      [primera.id],
    );
    assert.deepEqual(rows, [{ nota: 3, estabilidad_antes: 0, dificultad_antes: 0, dias_transcurridos: 0 }]);
  });

  it("un repaso ya guardado no se aplica dos veces (reintento con venceVisto): 409 tarjeta_ya_repasada", async () => {
    // La tarjeta vuelve a vencer (como si hubieran pasado los días).
    const { rows } = await pool.query<{ id: string; vence: Date }>(
      "UPDATE tarjetas_vocabulario SET vence = now() - interval '1 minute', ultimo_repaso = now() - interval '3 days' WHERE perfil_id = $1 AND estado = 'repaso' RETURNING id, vence",
      [perfil.id],
    );
    const fila = rows[0];
    assert.ok(fila);
    const visto = fila.vence.toISOString();

    const { tarjeta } = await json<Repaso>(await repasar(fila.id, { nota: 4, venceVisto: visto }));
    assert.equal(tarjeta.repeticiones, 2);
    const reintento = await repasar(fila.id, { nota: 4, venceVisto: visto });
    assert.equal(reintento.status, 409);
    assert.equal((await error(reintento)).codigo, "tarjeta_ya_repasada");
    const { rows: repasos } = await pool.query<{ nota: number; dias_transcurridos: number }>(
      "SELECT nota, dias_transcurridos FROM repasos_tarjeta WHERE tarjeta_id = $1 ORDER BY repasada_en",
      [fila.id],
    );
    assert.deepEqual(repasos, [{ nota: 3, dias_transcurridos: 0 }, { nota: 4, dias_transcurridos: 3 }], "un solo repaso más");
  });

  it("nota no válida o cuerpo mal formado: 400 datos_invalidos con el campo", async () => {
    const { tarjetas } = await json<Lista>(await pedir(`/api/perfiles/${perfil.id}/tarjetas`));
    const id = tarjetas[0]?.id ?? "";
    for (const cuerpo of [{ nota: 0 }, { nota: 5 }, { nota: 2.5 }, { nota: "3" }, {}, { nota: 3, venceVisto: "ayer" }]) {
      const r = await repasar(id, cuerpo);
      assert.equal(r.status, 400, JSON.stringify(cuerpo));
      const { codigo, campos } = await error(r);
      assert.equal(codigo, "datos_invalidos");
      assert.ok(campos && Object.keys(campos).length === 1, JSON.stringify(campos));
    }
    assert.equal((await repasar("no-es-un-uuid", { nota: 3 })).status, 404);
  });

  it("lista del vocabulario: orden alfabético, búsqueda (sin comodines) y páginas", async () => {
    const todas = await json<Lista>(await pedir(`/api/perfiles/${perfil.id}/tarjetas`));
    assert.deepEqual(todas.tarjetas.map((t) => t.expresion), ["to look into", "to roll out"]);
    assert.deepEqual([todas.total, todas.pagina, todas.porPagina], [2, 1, 50]);

    const roll = await json<Lista>(await pedir(`/api/perfiles/${perfil.id}/tarjetas?busqueda=${encodeURIComponent(" ROLL ")}`));
    assert.deepEqual(roll.tarjetas.map((t) => t.expresion), ["to roll out"]);
    assert.equal(roll.total, 1);

    // La búsqueda también mira la traducción; % y _ se buscan tal cual.
    const traduccion = todas.tarjetas[0]?.traduccion ?? "";
    const porTraduccion = await json<Lista>(await pedir(`/api/perfiles/${perfil.id}/tarjetas?busqueda=${encodeURIComponent(traduccion)}`));
    assert.ok(porTraduccion.tarjetas.some((t) => t.traduccion === traduccion));
    for (const comodin of ["%", "_"]) {
      const nada = await json<Lista>(await pedir(`/api/perfiles/${perfil.id}/tarjetas?busqueda=${encodeURIComponent(comodin)}`));
      assert.equal(nada.total, 0, comodin);
    }

    const pagina2 = await json<Lista>(await pedir(`/api/perfiles/${perfil.id}/tarjetas?porPagina=1&pagina=2`));
    assert.deepEqual(pagina2.tarjetas.map((t) => t.expresion), ["to roll out"]);
    assert.deepEqual([pagina2.total, pagina2.pagina, pagina2.porPagina], [2, 2, 1]);
    const fuera = await json<Lista>(await pedir(`/api/perfiles/${perfil.id}/tarjetas?porPagina=1&pagina=9`));
    assert.deepEqual([fuera.tarjetas.length, fuera.total], [0, 2]);

    for (const query of ["?pagina=0", "?porPagina=101", `?busqueda=${"x".repeat(201)}`]) {
      assert.equal((await pedir(`/api/perfiles/${perfil.id}/tarjetas${query}`)).status, 400, query);
    }
  });

  it("aislamiento: nadie ve, repasa ni borra las tarjetas de otro (404)", async () => {
    const { tarjetas: ajenas } = await json<Lista>(await api.pedir(`/api/perfiles/${perfilOtra.id}/tarjetas`, { cookie: otra }));
    const ajena = ajenas[0];
    assert.ok(ajena);

    assert.equal((await pendientes(perfilOtra.id, lucia)).status, 404);
    assert.equal((await pedir(`/api/perfiles/${perfilOtra.id}/tarjetas`)).status, 404);
    const repaso = await repasar(ajena.id, { nota: 3 }, lucia);
    assert.equal(repaso.status, 404);
    assert.equal((await error(repaso)).codigo, "no_encontrado");
    assert.equal((await pedir(`/api/tarjetas/${ajena.id}`, { metodo: "DELETE" })).status, 404);

    // Siguen intactas para su dueña.
    const suyas = await json<Pendientes>(await pendientes(perfilOtra.id, otra));
    assert.equal(suyas.total, 2);
    assert.equal((await pool.query("SELECT 1 FROM repasos_tarjeta WHERE tarjeta_id = $1", [ajena.id])).rowCount, 0);

    // Sin sesión: 401.
    assert.equal((await api.pedir(`/api/perfiles/${perfil.id}/tarjetas/pendientes`)).status, 401);
    assert.equal((await api.pedir(`/api/tarjetas/${ajena.id}/repaso`, { metodo: "POST", cuerpo: { nota: 3 } })).status, 401);
  });

  it("DELETE borra la tarjeta y sus repasos; después, 404", async () => {
    const { tarjetas } = await json<Lista>(await pedir(`/api/perfiles/${perfil.id}/tarjetas`));
    const tarjeta = tarjetas.find((t) => t.repeticiones > 0);
    assert.ok(tarjeta);
    const r = await pedir(`/api/tarjetas/${tarjeta.id}`, { metodo: "DELETE" });
    assert.equal(r.status, 204);
    assert.equal((await pool.query("SELECT 1 FROM repasos_tarjeta WHERE tarjeta_id = $1", [tarjeta.id])).rowCount, 0);
    assert.equal((await json<Lista>(await pedir(`/api/perfiles/${perfil.id}/tarjetas`))).total, 1);
    assert.equal((await pedir(`/api/tarjetas/${tarjeta.id}`, { metodo: "DELETE" })).status, 404);
    assert.equal((await repasar(tarjeta.id, { nota: 3 })).status, 404);
  });
});
