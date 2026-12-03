/**
 * Límites en PostgreSQL (tabla `limites`, ADR 0010 y 0018): las reglas del límite de intentos, que no se pasan con
 * peticiones a la vez, que sobreviven a un reinicio de la API, que las claves no llevan datos personales, que fallan
 * cerrado si la base de datos no responde y los huecos de concurrencia. Solo corren si TEST_DATABASE_URL está definida.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { DIAS_PAR_CONOCIDO, LIMITES_INTENTOS, LimitadorIntentos, MINUTOS_BLOQUEO } from "./auth.js";
import { iniciarCifrado } from "./cifrado.js";
import { migrar, type Pool } from "./db.js";
import { ErrorApi } from "./errores.js";
import { LimitesIA } from "./ia/limites.js";
import { MS_CONCESION_HUECO, purgarLimites, reservarHueco } from "./limites.js";
import { levantar, limitadorDePrueba, ORIGEN, poolPruebas, SIN_BD, vaciarBaseDatos } from "./pruebas/bd.js";

process.env.LTECH_SIN_REGISTRO = "1";

const DUENO = "lucia@ejemplo.test";
const SU_IP = "203.0.113.7";
const OTRA_IP = "198.51.100.9";
const CUENTA = { correo: DUENO, nombre: "Lucía", contrasena: "caballo-correcto-pila-grapa" };

/** Un intento fallido completo (como hace la ruta: reservar y no acertar). */
const fallar = (l: LimitadorIntentos, correo: string, ip: string) => l.empezar(correo, ip);
/** Un intento correcto completo. */
async function entrar(l: LimitadorIntentos, correo: string, ip: string): Promise<boolean> {
  if ((await l.empezar(correo, ip)) > 0) return false;
  await l.acertar(correo, ip);
  return true;
}

const codigoDe = async (r: Response) => ((await r.json()) as { error: { codigo: string } }).error.codigo;

describe("límites en PostgreSQL", { skip: SIN_BD }, () => {
  let pool: Pool;

  before(async () => {
    iniciarCifrado(randomBytes(32));
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
    await migrar(pool);
  });
  after(() => pool.end());

  describe("límite de intentos al entrar (ADR 0010)", () => {
    it("el par (IP, correo) se bloquea a los 5 fallos, también si es conocido", async () => {
      const l = limitadorDePrueba(pool, { ahora: () => 0 });
      assert.ok(await entrar(l, DUENO, SU_IP));
      for (let i = 0; i < LIMITES_INTENTOS.par; i++) assert.equal(await fallar(l, DUENO, SU_IP), 0);
      assert.equal(await l.restante(DUENO, SU_IP), MINUTOS_BLOQUEO * 60_000);
      assert.equal(await fallar(l, DUENO, SU_IP), MINUTOS_BLOQUEO * 60_000, "bloqueado: no cuenta ni alarga el bloqueo");
      // Desde otra IP, el dueño no está bloqueado por ese par.
      assert.equal(await l.restante(DUENO, OTRA_IP), 0);
    });

    it("20 fallos con correos inventados bloquean la IP para correos desconocidos, pero no al dueño si ya entró desde ella", async () => {
      let ahora = 0;
      const l = limitadorDePrueba(pool, { ahora: () => ahora });
      assert.ok(await entrar(l, DUENO, SU_IP));
      for (let i = 0; i < LIMITES_INTENTOS.ip; i++) await fallar(l, `inventado${i}@x.test`, SU_IP);
      assert.ok((await l.restante("otro@x.test", SU_IP)) > 0, "la IP está bloqueada para quien prueba cuentas");
      assert.ok(await entrar(l, DUENO, SU_IP), "el dueño entra desde su IP de siempre");
      // Y el atacante no puede tenerle fuera repitiendo cada 15 minutos.
      for (let ronda = 0; ronda < 3; ronda++) {
        ahora += MINUTOS_BLOQUEO * 60_000 + 1;
        for (let i = 0; i < LIMITES_INTENTOS.ip; i++) await fallar(l, `ronda${ronda}-${i}@x.test`, SU_IP);
        assert.ok(await entrar(l, DUENO, SU_IP), `ronda ${ronda}`);
      }
    });

    it("50 fallos repartidos entre IP bloquean el correo desde IP nuevas, pero no desde una conocida", async () => {
      const l = limitadorDePrueba(pool, { ahora: () => 0 });
      assert.ok(await entrar(l, DUENO, SU_IP));
      for (let i = 0; i < LIMITES_INTENTOS.correo; i++) await fallar(l, DUENO, `10.0.${Math.floor(i / 4)}.${i % 4}`);
      assert.ok((await l.restante(DUENO, OTRA_IP)) > 0, "desde una IP nueva, bloqueado");
      assert.ok(await entrar(l, DUENO, SU_IP), "desde su IP, entra");
    });

    it("un par conocido se olvida a los 30 días", async () => {
      let ahora = 0;
      const l = limitadorDePrueba(pool, { ahora: () => ahora });
      assert.ok(await entrar(l, DUENO, SU_IP));
      assert.equal(await l.esConocido(DUENO, SU_IP), true);
      assert.equal(await l.esConocido(DUENO, OTRA_IP), false);
      assert.equal(await l.esConocido("otro@x.test", SU_IP), false);
      // Crear la cuenta desde una IP también la hace conocida (la ruta de registro llama a recordar).
      await l.recordar("nueva@x.test", SU_IP);
      assert.equal(await l.esConocido("nueva@x.test", SU_IP), true);
      ahora += DIAS_PAR_CONOCIDO * 86_400_000 + 1;
      assert.equal(await l.esConocido(DUENO, SU_IP), false);
    });

    it("acertar no vacía el contador de la IP: con una cuenta propia no se pueden probar correos ajenos sin fin", async () => {
      const l = limitadorDePrueba(pool, { ahora: () => 0 });
      for (let i = 0; i < LIMITES_INTENTOS.ip - 1; i++) await fallar(l, `ajeno${i}@x.test`, OTRA_IP);
      assert.ok(await entrar(l, "propia@x.test", OTRA_IP));
      await fallar(l, "ajeno-final@x.test", OTRA_IP);
      assert.ok((await l.restante("otro-mas@x.test", OTRA_IP)) > 0);
    });

    it("el fallo 15 minutos después del último empieza de cero", async () => {
      let ahora = 0;
      const l = limitadorDePrueba(pool, { ahora: () => ahora });
      for (let i = 0; i < LIMITES_INTENTOS.par - 1; i++) await fallar(l, DUENO, SU_IP);
      ahora += MINUTOS_BLOQUEO * 60_000 + 1;
      for (let i = 0; i < LIMITES_INTENTOS.par - 1; i++) assert.equal(await fallar(l, DUENO, SU_IP), 0);
      assert.equal(await l.restante(DUENO, SU_IP), 0);
    });
  });

  describe("a la vez", () => {
    it("30 intentos simultáneos del mismo par: pasan exactamente 5", async () => {
      const l = limitadorDePrueba(pool);
      const resultados = await Promise.all(Array.from({ length: 30 }, () => l.empezar(DUENO, SU_IP)));
      assert.equal(resultados.filter((ms) => ms === 0).length, LIMITES_INTENTOS.par);
      const { rows } = await pool.query<{ contador: number }>("SELECT contador FROM limites WHERE clave LIKE $1", [`${l["espacio"]}:p:%`]);
      assert.deepEqual(rows.map((f) => f.contador), [LIMITES_INTENTOS.par], "los rechazados no cuentan");
    });

    it("pares e IP que se cruzan a la vez no se interbloquean y la IP se para en 20", async () => {
      const l = limitadorDePrueba(pool);
      const resultados = await Promise.all(Array.from({ length: 40 }, (_, i) => l.empezar(`cruce${i % 8}@x.test`, SU_IP)));
      assert.equal(resultados.filter((ms) => ms === 0).length, LIMITES_INTENTOS.ip);
    });

    it("por HTTP: 12 contraseñas equivocadas a la vez → 5 veces 401 y el resto 429 con Retry-After", async () => {
      const api = await levantar({ pool, origenesPermitidos: [ORIGEN], registroAbierto: true });
      try {
        const respuestas = await Promise.all(
          Array.from({ length: 12 }, () => api.pedir("/api/auth/entrar", { metodo: "POST", cuerpo: { correo: "nadie@x.test", contrasena: "no-es-esta-para-nada" } })),
        );
        const estados = respuestas.map((r) => r.status).sort();
        assert.deepEqual(estados, [...Array.from({ length: 5 }, () => 401), ...Array.from({ length: 7 }, () => 429)]);
        for (const r of respuestas.filter((r) => r.status === 429)) assert.ok(Number(r.headers.get("retry-after")) > 0);
        await Promise.all(respuestas.map((r) => r.text()));
      } finally {
        await api.cerrar();
      }
    });
  });

  describe("sobrevive a un reinicio", () => {
    it("un bloqueo y un par conocido siguen ahí con otra API, otro pool y otro limitador", async () => {
      const espacio = `reinicio${randomBytes(4).toString("hex")}`;
      const primera = await levantar({ pool, origenesPermitidos: [ORIGEN], registroAbierto: true, limitador: new LimitadorIntentos(pool, { espacio }) });
      const entrarEn = (api: typeof primera, correo: string, contrasena: string) =>
        api.pedir("/api/auth/entrar", { metodo: "POST", cuerpo: { correo, contrasena } });
      try {
        assert.equal((await primera.pedir("/api/auth/registro", { metodo: "POST", cuerpo: CUENTA })).status, 201);
        for (let i = 0; i < LIMITES_INTENTOS.par; i++) assert.equal((await entrarEn(primera, "atacada@x.test", `mala-${i}-xxxxxxxx`)).status, 401);
        assert.equal((await entrarEn(primera, "atacada@x.test", "otra-mala-xxxxxxx")).status, 429);
      } finally {
        await primera.cerrar();
      }

      // «Reinicio»: nada de la memoria de antes, solo la base de datos.
      const otroPool = poolPruebas();
      const segunda = await levantar({ pool: otroPool, origenesPermitidos: [ORIGEN], limitador: new LimitadorIntentos(otroPool, { espacio }) });
      try {
        const bloqueada = await entrarEn(segunda, "atacada@x.test", "otra-mala-xxxxxxx");
        assert.equal(bloqueada.status, 429);
        assert.equal(await codigoDe(bloqueada), "demasiados_intentos");
        const retry = Number(bloqueada.headers.get("retry-after"));
        assert.ok(retry > 0 && retry <= MINUTOS_BLOQUEO * 60);
        // El par conocido (registro desde 127.0.0.1) también sigue: 20 fallos de la IP no dejan fuera a la dueña.
        for (let i = 0; i < LIMITES_INTENTOS.ip; i++) await (await entrarEn(segunda, `inventado${i}@x.test`, "mala-mala-mala-1")).text();
        assert.equal((await entrarEn(segunda, "desconocido@x.test", "mala-mala-mala-1")).status, 429);
        assert.equal((await entrarEn(segunda, CUENTA.correo, CUENTA.contrasena)).status, 200);
      } finally {
        await segunda.cerrar();
        await otroPool.end();
      }
    });

    it("el hueco de una API que se cae a mitad de una llamada se libera solo al caducar la concesión", async () => {
      let ahora = Date.now();
      const grupo = `ia:${"a".repeat(64)}`;
      const reservar = () => reservarHueco(pool, { grupo, maximo: 1, ahora: () => new Date(ahora), que: "la prueba" });
      const primero = await reservar();
      assert.ok(primero, "primer hueco");
      assert.equal(await reservar(), null, "ocupado");
      // La API «se cae»: nadie libera ni renueva el hueco. Pasada la concesión, se puede volver a reservar.
      ahora += MS_CONCESION_HUECO + 1;
      const tras = await reservar();
      assert.ok(tras, "libre tras la concesión");
      await tras();
      await primero();
      assert.equal((await pool.query("SELECT 1 FROM limites WHERE clave LIKE $1", [`${grupo}/%`])).rowCount, 0);
    });
  });

  describe("huecos de concurrencia", () => {
    it("10 reservas a la vez con máximo 2: exactamente 2; al liberar, vuelve a haber sitio", async () => {
      const grupo = `voz:${"b".repeat(64)}`;
      const reservas = await Promise.all(Array.from({ length: 10 }, () => reservarHueco(pool, { grupo, maximo: 2, que: "la prueba" })));
      const conseguidas = reservas.filter((r) => r !== null);
      assert.equal(conseguidas.length, 2);
      await conseguidas[0]?.();
      const otra = await reservarHueco(pool, { grupo, maximo: 2, que: "la prueba" });
      assert.ok(otra);
      await Promise.all([otra(), conseguidas[1]?.()]);
    });

    it("LimitesIA: dos copias de la API comparten la concurrencia del mismo usuario", async () => {
      const { rows } = await pool.query<{ id: string }>(
        "INSERT INTO usuarios (correo, nombre, hash_contrasena) VALUES ('copias@x.test', 'C', 'x') RETURNING id",
      );
      const usuario = rows[0]?.id ?? "";
      const copiaA = new LimitesIA(pool, { llamadasDiarias: 100, concurrencia: 1 });
      const copiaB = new LimitesIA(pool, { llamadasDiarias: 100, concurrencia: 1 });
      const liberar = await copiaA.reservar(usuario);
      await assert.rejects(copiaB.reservar(usuario), (e: unknown) => e instanceof ErrorApi && e.estado === 429 && e.codigo === "ia_ocupada");
      await liberar();
      await (await copiaB.reservar(usuario))();
      // Las filas de una cuenta se van con ella.
      const sigue = await copiaA.reservar(usuario);
      await pool.query("DELETE FROM usuarios WHERE id = $1", [usuario]);
      assert.equal((await pool.query("SELECT 1 FROM limites WHERE usuario_id = $1", [usuario])).rowCount, 0);
      await sigue();
    });
  });

  describe("datos personales y limpieza", () => {
    it("ninguna clave lleva un correo, una IP ni un id en claro", async () => {
      const l = limitadorDePrueba(pool);
      await fallar(l, "secreto@ejemplo.test", "192.0.2.55");
      await l.acertar("secreto@ejemplo.test", "192.0.2.55");
      await fallar(l, "secreto@ejemplo.test", "192.0.2.55");
      const { rows } = await pool.query<{ clave: string }>("SELECT clave FROM limites");
      assert.ok(rows.length > 0);
      for (const { clave } of rows) {
        assert.doesNotMatch(clave, /secreto|ejemplo|192\.0|@/);
        assert.match(clave, /^[a-z0-9]+(:[a-z])?:[0-9a-f]{64}(\/[0-9a-f]{32})?$/);
      }
    });

    it("purgarLimites borra solo lo caducado", async () => {
      const l = limitadorDePrueba(pool, { ahora: () => 0 });
      await fallar(l, "viejo@x.test", SU_IP);
      const borradas = await purgarLimites(pool);
      assert.ok(borradas >= 3, "los fallos de 1970 ya han caducado");
      assert.equal((await pool.query("SELECT 1 FROM limites WHERE caduca_en <= now()")).rowCount, 0);
    });
  });

  describe("falla cerrado si la base de datos no responde (ADR 0018)", () => {
    // Un pool que nunca contesta: ni conexiones ni consultas.
    const colgado = {
      connect: () => new Promise<never>(() => undefined),
      query: () => new Promise<never>(() => undefined),
    } as unknown as Pool;

    it("el limitador rechaza con 503 base_de_datos_no_disponible en el plazo", async () => {
      const l = new LimitadorIntentos(colgado, { msPlazo: 100 });
      const inicio = Date.now();
      await assert.rejects(l.empezar(DUENO, SU_IP), (e: unknown) => e instanceof ErrorApi && e.estado === 503 && e.codigo === "base_de_datos_no_disponible");
      assert.ok(Date.now() - inicio < 2000);
    });

    it("al entrar: 503 con Retry-After, sin comprobar la contraseña", async () => {
      const api = await levantar({ pool, origenesPermitidos: [ORIGEN], limitador: new LimitadorIntentos(colgado, { msPlazo: 100 }) });
      try {
        const r = await api.pedir("/api/auth/entrar", { metodo: "POST", cuerpo: { correo: CUENTA.correo, contrasena: CUENTA.contrasena } });
        assert.equal(r.status, 503);
        assert.equal(r.headers.get("retry-after"), "5");
        assert.equal(await codigoDe(r), "base_de_datos_no_disponible");
      } finally {
        await api.cerrar();
      }
    });

    it("la IA y la voz también fallan cerradas", async () => {
      const limites = new LimitesIA(colgado, { llamadasDiarias: 10, concurrencia: 2 }, undefined, undefined, 100);
      await assert.rejects(limites.reservar("00000000-0000-0000-0000-000000000000"), (e: unknown) => e instanceof ErrorApi && e.estado === 503);
    });
  });
});
