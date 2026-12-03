/**
 * Autenticación de la app (ADR 0014): token en el cuerpo al entrar, `Authorization: Bearer` sin `Origin`, plazos y
 * tipo de sesión, y aislamiento entre la vía de la web (cookie) y la de la app. Con PostgreSQL real; si no hay
 * TEST_DATABASE_URL, se salta.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { hashToken, LimitadorIntentos, PLAZOS_SESION } from "./auth.js";
import { iniciarCifrado } from "./cifrado.js";
import { migrar, type Pool } from "./db.js";
import { cookieDe, levantar, ORIGEN, poolPruebas, SIN_BD, type Servidor, vaciarBaseDatos } from "./pruebas/bd.js";
import { cargarSemillas } from "./semillas.js";

process.env.LTECH_SIN_REGISTRO = "1";

const LUCIA = { correo: "lucia@ejemplo.test", nombre: "Lucía", contrasena: "caballo-correcto-pila-grapa" };
const PABLO = { correo: "pablo@ejemplo.test", nombre: "Pablo", contrasena: "verde-tren-lluvia-sol-mar" };

type CuerpoError = { error: { codigo: string; mensaje: string } };
const codigoDe = async (r: Response) => ((await r.json()) as CuerpoError).error.codigo;

describe("API: sesiones de la app con Bearer (ADR 0014)", { skip: SIN_BD }, () => {
  let pool: Pool;
  let api: Servidor;

  /** Petición como la hace la app: sin Origin ni cookies, con Bearer si hay token. */
  const desdeApp = (ruta: string, { metodo = "GET", cuerpo, token, cabeceras = {} }: { metodo?: string; cuerpo?: unknown; token?: string; cabeceras?: Record<string, string> } = {}) =>
    fetch(`${api.url}${ruta}`, {
      method: metodo,
      headers: {
        ...(cuerpo === undefined ? {} : { "content-type": "application/json" }),
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        ...cabeceras,
      },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });

  const entrarApp = async (cuenta: { correo: string; contrasena: string }) => {
    const r = await desdeApp("/api/auth/entrar", { metodo: "POST", cuerpo: { correo: cuenta.correo, contrasena: cuenta.contrasena, cliente: "movil" } });
    assert.equal(r.status, 200);
    return ((await r.json()) as { token: string }).token;
  };
  const entrarWeb = async (cuenta: { correo: string; contrasena: string }) =>
    cookieDe(await api.pedir("/api/auth/entrar", { metodo: "POST", cuerpo: { correo: cuenta.correo, contrasena: cuenta.contrasena } }));
  const actualizar = (token: string, sql: string) => pool.query(`UPDATE sesiones_auth SET ${sql} WHERE token_hash = $1`, [hashToken(token)]);

  before(async () => {
    iniciarCifrado(randomBytes(32));
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
    await migrar(pool);
    await cargarSemillas(pool);
    api = await levantar({ pool, origenesPermitidos: [ORIGEN], registroAbierto: true, limitador: new LimitadorIntentos() });
    for (const cuenta of [LUCIA, PABLO]) {
      assert.equal((await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: cuenta })).status, 201);
    }
  });
  after(async () => {
    await api.cerrar();
    await pool.end();
  });

  it("al entrar con cliente movil, el token va en el cuerpo, sin cookie, y la sesión es de tipo movil con sus plazos", async () => {
    const r = await desdeApp("/api/auth/entrar", { metodo: "POST", cuerpo: { correo: LUCIA.correo, contrasena: LUCIA.contrasena, cliente: "movil" } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.headers.getSetCookie(), []);
    const cuerpo = (await r.json()) as { usuario: { correo: string }; token: string };
    assert.equal(cuerpo.usuario.correo, LUCIA.correo);
    assert.match(cuerpo.token, /^[A-Za-z0-9_-]{43}$/);
    const { rows } = await pool.query<{ tipo: string; dias: number }>(
      "SELECT tipo, extract(epoch FROM caduca_en - creada_en) / 86400 AS dias FROM sesiones_auth WHERE token_hash = $1",
      [hashToken(cuerpo.token)],
    );
    assert.equal(rows[0]?.tipo, "movil");
    assert.equal(Math.round(Number(rows[0]?.dias)), PLAZOS_SESION.movil.diasMaximos);
    // La web sigue con su cookie y su tipo.
    const cookie = await entrarWeb(LUCIA);
    const web = await pool.query<{ tipo: string }>("SELECT tipo FROM sesiones_auth WHERE token_hash = $1", [hashToken(cookie.split("=")[1] ?? "")]);
    assert.equal(web.rows[0]?.tipo, "web");
  });

  it("al crear la cuenta desde la app (ADR 0017): sin Origin, token en el cuerpo, sin cookie y sesión de tipo movil", async () => {
    const nueva = { correo: "irene@ejemplo.test", nombre: "Irene", contrasena: "naranja-puente-nube-faro" };
    // Sin `cliente` (la web) y sin Origin: como siempre, 403. Con cookies, también desde la app.
    const web = await desdeApp("/api/auth/registro", { metodo: "POST", cuerpo: nueva });
    assert.equal(web.status, 403);
    assert.equal(await codigoDe(web), "origen_no_permitido");
    const conCookie = await desdeApp("/api/auth/registro", { metodo: "POST", cuerpo: { ...nueva, cliente: "movil" }, cabeceras: { cookie: "otra=1" } });
    assert.equal(conCookie.status, 403);
    assert.equal(await codigoDe(conCookie), "origen_no_permitido");

    const r = await desdeApp("/api/auth/registro", { metodo: "POST", cuerpo: { ...nueva, cliente: "movil" } });
    assert.equal(r.status, 201);
    assert.deepEqual(r.headers.getSetCookie(), []);
    const cuerpo = (await r.json()) as { usuario: { correo: string; rol: string }; token: string };
    assert.equal(cuerpo.usuario.correo, nueva.correo);
    assert.equal(cuerpo.usuario.rol, "alumno");
    const { rows } = await pool.query<{ tipo: string }>("SELECT tipo FROM sesiones_auth WHERE token_hash = $1", [hashToken(cuerpo.token)]);
    assert.equal(rows[0]?.tipo, "movil");
    assert.equal((await desdeApp("/api/auth/yo", { token: cuerpo.token })).status, 200);
    // Un cliente desconocido no se cuela por la excepción del Origin: se trata como la web.
    const raro = await desdeApp("/api/auth/registro", { metodo: "POST", cuerpo: { ...nueva, correo: "otra@ejemplo.test", cliente: "tostadora" } });
    assert.equal(raro.status, 403);
  });

  it("un cliente desconocido es datos_invalidos", async () => {
    const r = await desdeApp("/api/auth/entrar", { metodo: "POST", cuerpo: { correo: LUCIA.correo, contrasena: LUCIA.contrasena, cliente: "tostadora" } });
    assert.equal(r.status, 400);
    assert.equal(await codigoDe(r), "datos_invalidos");
  });

  it("con un Bearer válido y sin Origin, lee y cambia datos", async () => {
    const token = await entrarApp(LUCIA);
    const yo = await desdeApp("/api/auth/yo", { token });
    assert.equal(yo.status, 200);
    assert.equal(((await yo.json()) as { usuario: { nombre: string } }).usuario.nombre, "Lucía");
    // Una petición que cambia datos, sin Origin: crea el perfil y abre la evaluación (IA falsa).
    const perfil = await desdeApp("/api/perfiles", { metodo: "POST", cuerpo: { idioma: "en" }, token });
    assert.equal(perfil.status, 201);
    const lista = await desdeApp("/api/perfiles", { token });
    assert.equal(((await lista.json()) as { perfiles: unknown[] }).perfiles.length, 1);
  });

  it("la web sigue necesitando Origin: al entrar, y la app también si trae cookies", async () => {
    const web = await api.pedir("/api/auth/entrar", { metodo: "POST", cuerpo: { correo: LUCIA.correo, contrasena: LUCIA.contrasena }, origen: null });
    assert.equal(web.status, 403);
    assert.equal(await codigoDe(web), "origen_no_permitido");
    const conCookie = await desdeApp("/api/auth/entrar", {
      metodo: "POST",
      cuerpo: { correo: LUCIA.correo, contrasena: LUCIA.contrasena, cliente: "movil" },
      cabeceras: { cookie: "otra=1" },
    });
    assert.equal(conCookie.status, 403);
    // Bearer con una cookie cualquiera (hay un navegador de por medio): se exige Origin.
    const token = await entrarApp(LUCIA);
    const r = await desdeApp("/api/perfiles", { metodo: "POST", cuerpo: { idioma: "it" }, token, cabeceras: { cookie: "preferencias=oscuro" } });
    assert.equal(r.status, 403);
    // Sin Bearer ni cookie, una petición que cambia datos sigue necesitando Origin.
    assert.equal((await desdeApp("/api/auth/salir-de-todo", { metodo: "POST" })).status, 403);
  });

  it("un Bearer caducado, inactivo, inventado o mal formado no vale", async () => {
    const token = await entrarApp(LUCIA);
    await actualizar(token, `ultimo_uso = now() - make_interval(days => ${PLAZOS_SESION.movil.diasInactividad + 1})`);
    const inactiva = await desdeApp("/api/auth/yo", { token });
    assert.equal(inactiva.status, 401);
    assert.equal(await codigoDe(inactiva), "inactividad");

    await actualizar(token, "ultimo_uso = now(), caduca_en = now() - interval '1 second'");
    const caducada = await desdeApp("/api/auth/yo", { token });
    assert.equal(caducada.status, 401);
    assert.equal(await codigoDe(caducada), "caducada");

    assert.equal(await codigoDe(await desdeApp("/api/auth/yo", { token: "a".repeat(43) })), "caducada");
    assert.equal(await codigoDe(await desdeApp("/api/auth/yo", { token: "corto" })), "sin_sesion");
    assert.equal(await codigoDe(await desdeApp("/api/auth/yo", { cabeceras: { authorization: `Basic ${token}` } })), "sin_sesion");
  });

  it("con cookie y Bearer a la vez, 400 autenticacion_ambigua (también si las dos son válidas)", async () => {
    const token = await entrarApp(LUCIA);
    const cookie = await entrarWeb(LUCIA);
    for (const metodo of ["GET", "POST"] as const) {
      const r = await fetch(`${api.url}${metodo === "GET" ? "/api/auth/yo" : "/api/auth/salir"}`, {
        method: metodo,
        headers: { cookie, authorization: `Bearer ${token}`, origin: ORIGEN },
      });
      assert.equal(r.status, 400, metodo);
      assert.equal(await codigoDe(r), "autenticacion_ambigua");
    }
    // Nada se ha cerrado.
    assert.equal((await desdeApp("/api/auth/yo", { token })).status, 200);
    assert.equal((await api.pedir("/api/auth/yo", { cookie })).status, 200);
  });

  it("aislamiento: cada token solo vale por su vía, y cada usuario solo ve lo suyo", async () => {
    const token = await entrarApp(LUCIA);
    const cookie = await entrarWeb(LUCIA);
    // El token de la app en la cookie, y el de la web como Bearer: como si no existieran.
    const comoCookie = await api.pedir("/api/auth/yo", { cookie: `ltech_sesion=${token}` });
    assert.equal(comoCookie.status, 401);
    assert.equal(await codigoDe(comoCookie), "caducada");
    const comoBearer = await desdeApp("/api/auth/yo", { token: cookie.split("=")[1] ?? "" });
    assert.equal(comoBearer.status, 401);
    // Y un Bearer web tampoco sirve para saltarse el Origin, ni para cerrar la sesión de la web.
    assert.equal((await desdeApp("/api/perfiles", { metodo: "POST", cuerpo: { idioma: "fr" }, token: cookie.split("=")[1] ?? "" })).status, 401);
    assert.equal((await desdeApp("/api/auth/salir", { metodo: "POST", token: cookie.split("=")[1] ?? "" })).status, 204);
    assert.equal((await api.pedir("/api/auth/yo", { cookie })).status, 200);

    const perfiles = (await (await desdeApp("/api/perfiles", { token })).json()) as { perfiles: { id: string }[] };
    const idLucia = perfiles.perfiles[0]?.id ?? "";
    const tokenPablo = await entrarApp(PABLO);
    assert.equal((await desdeApp(`/api/perfiles/${idLucia}`, { token: tokenPablo })).status, 404);
    assert.equal(((await (await desdeApp("/api/perfiles", { token: tokenPablo })).json()) as { perfiles: unknown[] }).perfiles.length, 0);
  });

  it("salir con Bearer cierra solo esa sesión; salir-de-todo cierra también las de la web", async () => {
    const a = await entrarApp(LUCIA);
    const b = await entrarApp(LUCIA);
    const salir = await desdeApp("/api/auth/salir", { metodo: "POST", token: a });
    assert.equal(salir.status, 204);
    assert.equal((await desdeApp("/api/auth/yo", { token: a })).status, 401);
    assert.equal((await desdeApp("/api/auth/yo", { token: b })).status, 200);

    const cookie = await entrarWeb(LUCIA);
    const tokenPablo = await entrarApp(PABLO);
    assert.equal((await desdeApp("/api/auth/salir-de-todo", { metodo: "POST", token: b })).status, 204);
    assert.equal((await desdeApp("/api/auth/yo", { token: b })).status, 401);
    assert.equal((await api.pedir("/api/auth/yo", { cookie })).status, 401);
    assert.equal((await desdeApp("/api/auth/yo", { token: tokenPablo })).status, 200, "las de otra cuenta siguen");
  });
});
