/**
 * Límites en PostgreSQL (tabla `limites`, ADR 0010 y 0019): las reglas del límite de intentos, que no se pasan con
 * peticiones a la vez, que sobreviven a un reinicio de la API, que las claves no llevan datos personales, que fallan
 * cerrado si la base de datos no responde y los huecos de concurrencia. Solo corren si TEST_DATABASE_URL está definida.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { DIAS_PAR_CONOCIDO, LIMITES_INTENTOS, LimitadorIntentos, MINUTOS_BLOQUEO } from "./auth.js";
import { iniciarCifrado } from "./cifrado.js";
import { migrar, MS_ESPERA_CONEXION, type Pool } from "./db.js";
import { ErrorApi } from "./errores.js";
import { LimitesIA } from "./ia/limites.js";
import { huellaLimite, MS_CONCESION_HUECO, purgarLimites, reservarHueco } from "./limites.js";
import { adelantarLimites, cookieDe, levantar, limitadorDePrueba, ORIGEN, poolPruebas, SIN_BD, vaciarBaseDatos } from "./pruebas/bd.js";
import { cargarSemillas } from "./semillas.js";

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

const MS_BLOQUEO = MINUTOS_BLOQUEO * 60_000;
/** «Adelanta el reloj» de las filas de un limitador (los límites usan el reloj de la base de datos). */
const adelantar = (pool: Pool, l: LimitadorIntentos, ms: number) => adelantarLimites(pool, `${l.espacio}:`, ms);
/** Lo que queda de un bloqueo recién puesto: 15 minutos menos lo que tarden las consultas. */
function casiQuinceMinutos(ms: number): void {
  assert.ok(ms > MS_BLOQUEO - 10_000 && ms <= MS_BLOQUEO, `quedan ${ms} ms`);
}
const esperar = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const codigoDe = async (r: Response) => ((await r.json()) as { error: { codigo: string } }).error.codigo;

describe("límites en PostgreSQL", { skip: SIN_BD }, () => {
  let pool: Pool;

  before(async () => {
    iniciarCifrado(randomBytes(32));
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
    await migrar(pool);
    await cargarSemillas(pool);
  });
  after(() => pool.end());

  describe("límite de intentos al entrar (ADR 0010)", () => {
    it("el par (IP, correo) se bloquea a los 5 fallos, también si es conocido", async () => {
      const l = limitadorDePrueba(pool);
      assert.ok(await entrar(l, DUENO, SU_IP));
      for (let i = 0; i < LIMITES_INTENTOS.par; i++) assert.equal(await fallar(l, DUENO, SU_IP), 0);
      const restante = await l.restante(DUENO, SU_IP);
      casiQuinceMinutos(restante);
      const otraVez = await fallar(l, DUENO, SU_IP);
      casiQuinceMinutos(otraVez);
      assert.ok(otraVez <= restante, "bloqueado: no cuenta ni alarga el bloqueo");
      // Desde otra IP, el dueño no está bloqueado por ese par.
      assert.equal(await l.restante(DUENO, OTRA_IP), 0);
    });

    it("20 fallos con correos inventados bloquean la IP para correos desconocidos, pero no al dueño si ya entró desde ella", async () => {
      const l = limitadorDePrueba(pool);
      assert.ok(await entrar(l, DUENO, SU_IP));
      for (let i = 0; i < LIMITES_INTENTOS.ip; i++) await fallar(l, `inventado${i}@x.test`, SU_IP);
      assert.ok((await l.restante("otro@x.test", SU_IP)) > 0, "la IP está bloqueada para quien prueba cuentas");
      assert.ok(await entrar(l, DUENO, SU_IP), "el dueño entra desde su IP de siempre");
      // Y el atacante no puede tenerle fuera repitiendo cada 15 minutos.
      for (let ronda = 0; ronda < 3; ronda++) {
        await adelantar(pool, l, MS_BLOQUEO + 1);
        for (let i = 0; i < LIMITES_INTENTOS.ip; i++) await fallar(l, `ronda${ronda}-${i}@x.test`, SU_IP);
        assert.ok(await entrar(l, DUENO, SU_IP), `ronda ${ronda}`);
      }
    });

    it("50 fallos repartidos entre IP bloquean el correo desde IP nuevas, pero no desde una conocida", async () => {
      const l = limitadorDePrueba(pool);
      assert.ok(await entrar(l, DUENO, SU_IP));
      for (let i = 0; i < LIMITES_INTENTOS.correo; i++) await fallar(l, DUENO, `10.0.${Math.floor(i / 4)}.${i % 4}`);
      assert.ok((await l.restante(DUENO, OTRA_IP)) > 0, "desde una IP nueva, bloqueado");
      assert.ok(await entrar(l, DUENO, SU_IP), "desde su IP, entra");
    });

    it("un par conocido se olvida a los 30 días", async () => {
      const l = limitadorDePrueba(pool);
      assert.ok(await entrar(l, DUENO, SU_IP));
      assert.equal(await l.esConocido(DUENO, SU_IP), true);
      assert.equal(await l.esConocido(DUENO, OTRA_IP), false);
      assert.equal(await l.esConocido("otro@x.test", SU_IP), false);
      // Crear la cuenta desde una IP también la hace conocida (la ruta de registro llama a recordar).
      await l.recordar("nueva@x.test", SU_IP);
      assert.equal(await l.esConocido("nueva@x.test", SU_IP), true);
      await adelantar(pool, l, DIAS_PAR_CONOCIDO * 86_400_000 + 1);
      assert.equal(await l.esConocido(DUENO, SU_IP), false);
    });

    it("acertar no vacía el contador de la IP: con una cuenta propia no se pueden probar correos ajenos sin fin", async () => {
      const l = limitadorDePrueba(pool);
      for (let i = 0; i < LIMITES_INTENTOS.ip - 1; i++) await fallar(l, `ajeno${i}@x.test`, OTRA_IP);
      assert.ok(await entrar(l, "propia@x.test", OTRA_IP));
      await fallar(l, "ajeno-final@x.test", OTRA_IP);
      assert.ok((await l.restante("otro-mas@x.test", OTRA_IP)) > 0);
    });

    it("el fallo 15 minutos después del último empieza de cero", async () => {
      const l = limitadorDePrueba(pool);
      for (let i = 0; i < LIMITES_INTENTOS.par - 1; i++) await fallar(l, DUENO, SU_IP);
      await adelantar(pool, l, MS_BLOQUEO + 1);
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
      const grupo = `ia:${"a".repeat(64)}`;
      const reservar = () => reservarHueco(pool, { grupo, maximo: 1, que: "la prueba" });
      const primero = await reservar();
      assert.ok(primero, "primer hueco");
      assert.equal(await reservar(), null, "ocupado");
      // La API «se cae»: nadie libera ni renueva el hueco. Pasada la concesión, se puede volver a reservar.
      await adelantarLimites(pool, `${grupo}/`, MS_CONCESION_HUECO + 1);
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
      const viejo = limitadorDePrueba(pool);
      await fallar(viejo, "viejo@x.test", SU_IP);
      await adelantar(pool, viejo, MS_BLOQUEO + 1);
      const reciente = limitadorDePrueba(pool);
      await fallar(reciente, "reciente@x.test", SU_IP);
      const borradas = await purgarLimites(pool);
      assert.ok(borradas >= 3, "los fallos de hace más de 15 minutos ya han caducado");
      assert.equal((await pool.query("SELECT 1 FROM limites WHERE caduca_en <= now()")).rowCount, 0);
      assert.equal((await pool.query("SELECT 1 FROM limites WHERE starts_with(clave, $1)", [`${viejo.espacio}:`])).rowCount, 0);
      assert.equal((await pool.query("SELECT 1 FROM limites WHERE starts_with(clave, $1)", [`${reciente.espacio}:`])).rowCount, 3, "lo vigente se queda");
    });
  });

  describe("falla cerrado si la base de datos no responde (ADR 0019)", () => {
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

  describe("revisión de seguridad (ADR 0019)", () => {
    const es503 = (e: unknown) => e instanceof ErrorApi && e.estado === 503 && e.codigo === "base_de_datos_no_disponible";

    /** El pool de pruebas contando lo que se le pide: cada `connect` de un límite es una transacción. */
    function contado(base: Pool): { pool: Pool; cuenta: { conexiones: number; consultas: number } } {
      const cuenta = { conexiones: 0, consultas: 0 };
      const envoltorio = {
        connect: () => {
          cuenta.conexiones++;
          return base.connect();
        },
        query: (...args: Parameters<Pool["query"]>) => {
          cuenta.consultas++;
          return (base.query as (...a: unknown[]) => unknown)(...args);
        },
      };
      return { pool: envoltorio as unknown as Pool, cuenta };
    }

    it("avalancha contra un correo bloqueado: se rechaza sin transacciones y la dueña entra desde su IP", async () => {
      const { pool: limitesContados, cuenta } = contado(pool);
      const l = limitadorDePrueba(limitesContados);
      const api = await levantar({ pool, origenesPermitidos: [ORIGEN], registroAbierto: true, proxiesDeConfianza: ["loopback"], limitador: l });
      const desde = (ip: string, ruta: string, cuerpo: unknown) =>
        fetch(`${api.url}${ruta}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: ORIGEN, "x-forwarded-for": ip },
          body: JSON.stringify(cuerpo),
        });
      const correo = "avalancha@x.test";
      try {
        assert.equal((await desde(SU_IP, "/api/auth/registro", { correo, nombre: "Ava", contrasena: CUENTA.contrasena })).status, 201);
        // 50 fallos repartidos entre IP: el correo queda bloqueado para cualquier IP que no sea conocida.
        for (let i = 0; i < LIMITES_INTENTOS.correo; i++) await l.empezar(correo, `10.1.${Math.floor(i / 4)}.${i % 4}`);

        const antes = cuenta.conexiones;
        const ataque = Array.from({ length: 100 }, (_, i) =>
          desde(`10.2.0.${i}`, "/api/auth/entrar", { correo, contrasena: "mala-mala-mala-1" }),
        );
        const dueña = desde(SU_IP, "/api/auth/entrar", { correo, contrasena: CUENTA.contrasena });
        const respuestas = await Promise.all(ataque);
        assert.deepEqual([...new Set(respuestas.map((r) => r.status))], [429]);
        await Promise.all(respuestas.map((r) => r.text()));
        const suya = await dueña;
        assert.equal(suya.status, 200, "la dueña entra desde su IP de siempre");
        await suya.text();
        assert.equal(cuenta.conexiones - antes, 1, "solo el intento de la dueña abre una transacción");
      } finally {
        await api.cerrar();
      }
    });

    it("el escudo por IP corta una ráfaga a /api/auth antes de la base de datos, sin tocar los GET", async () => {
      const { pool: limitesContados, cuenta } = contado(pool);
      const api = await levantar({ pool, origenesPermitidos: [ORIGEN], peticionesAuthPorMinuto: 3, limitador: limitadorDePrueba(limitesContados) });
      const intento = () => api.pedir("/api/auth/entrar", { metodo: "POST", cuerpo: { correo: "escudo@x.test", contrasena: "mala-mala-mala-1" } });
      try {
        for (let i = 0; i < 3; i++) {
          const r = await intento();
          assert.equal(r.status, 401);
          await r.text();
        }
        const consultas = cuenta.consultas + cuenta.conexiones;
        for (let i = 0; i < 2; i++) {
          const r = await intento();
          assert.equal(r.status, 429);
          assert.equal(await codigoDe(r), "demasiadas_peticiones");
          assert.ok(Number(r.headers.get("retry-after")) > 0);
        }
        assert.equal(cuenta.consultas + cuenta.conexiones, consultas, "lo que para el escudo no llega a la base de datos");
        assert.equal((await api.pedir("/api/auth/estado-registro")).status, 200);
      } finally {
        await api.cerrar();
      }
    });

    it("una conexión que llega tras el plazo no deja un hueco ocupado ni cuenta un intento", async () => {
      const lento = {
        connect: async () => {
          await esperar(300);
          return pool.connect();
        },
        query: pool.query.bind(pool),
      } as unknown as Pool;
      const grupo = `ia:${"c".repeat(64)}`;
      await assert.rejects(reservarHueco(lento, { grupo, maximo: 1, msPlazo: 100, que: "la prueba" }), es503);
      const l = limitadorDePrueba(lento, { msPlazo: 100 });
      await assert.rejects(l.empezar(DUENO, SU_IP), es503);
      await esperar(700);
      assert.equal((await pool.query("SELECT 1 FROM limites WHERE starts_with(clave, $1)", [`${grupo}/`])).rowCount, 0, "ningún hueco huérfano");
      assert.equal((await pool.query("SELECT 1 FROM limites WHERE starts_with(clave, $1) AND contador > 0", [`${l.espacio}:`])).rowCount, 0);
      // Y el usuario puede reservar en cuanto la base de datos responde.
      const liberar = await reservarHueco(pool, { grupo, maximo: 1, que: "la prueba" });
      assert.ok(liberar);
      await liberar();
    });

    it("un hueco confirmado justo después del plazo se borra", async () => {
      // El COMMIT sale tarde: quien pidió el hueco ya tiene su 503 cuando la transacción se confirma.
      const commitTardio = {
        connect: async () => {
          const cliente = await pool.connect();
          return {
            query: async (texto: string, valores?: unknown[]) => {
              if (texto === "COMMIT") await esperar(300);
              return cliente.query(texto, valores);
            },
            release: () => cliente.release(),
          };
        },
        query: pool.query.bind(pool),
      } as unknown as Pool;
      const grupo = `voz:${"e".repeat(64)}`;
      await assert.rejects(reservarHueco(commitTardio, { grupo, maximo: 1, msPlazo: 100, que: "la prueba" }), es503);
      await esperar(700);
      assert.equal((await pool.query("SELECT 1 FROM limites WHERE starts_with(clave, $1)", [`${grupo}/`])).rowCount, 0);
    });

    it("el id de una sesión ajena da 404 (no 409) aunque esté ocupada, y no la ocupa", async () => {
      const api = await levantar({ pool, origenesPermitidos: [ORIGEN], registroAbierto: true });
      const registrar = async (correo: string) =>
        cookieDe(await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: { correo, nombre: "X", contrasena: CUENTA.contrasena } }));
      try {
        const ana = await registrar("ana-sesion@x.test");
        const intrusa = await registrar("intrusa-sesion@x.test");
        const creado = await api.pedir("/api/perfiles", { metodo: "POST", cuerpo: { idioma: "en" }, cookie: ana });
        assert.equal(creado.status, 201);
        const { sesion } = (await creado.json()) as { sesion: { id: string } };
        const grupo = `sesion:${huellaLimite("sesion", sesion.id)}`;

        // Ana tiene un turno en marcha: para la intrusa, la sesión sigue sin existir (antes, 409 la delataba).
        const turnoDeAna = await reservarHueco(pool, { grupo, maximo: 1, que: "la prueba" });
        assert.ok(turnoDeAna);
        for (const [ruta, cuerpo] of [["mensajes", { contenido: "Hello" }], ["finalizar", undefined]] as const) {
          const ajena = await api.pedir(`/api/sesiones/${sesion.id}/${ruta}`, { metodo: "POST", cuerpo, cookie: intrusa });
          assert.equal(ajena.status, 404, ruta);
          assert.equal(await codigoDe(ajena), "no_encontrado");
        }
        await turnoDeAna();

        // Libre: las peticiones de la intrusa no han dejado nada y Ana sigue con su sesión.
        assert.equal((await pool.query("SELECT 1 FROM limites WHERE starts_with(clave, $1)", [`${grupo}/`])).rowCount, 0);
        const ajena = await api.pedir(`/api/sesiones/${sesion.id}/mensajes`, { metodo: "POST", cuerpo: { contenido: "Hello" }, cookie: intrusa });
        assert.equal(ajena.status, 404);
        await ajena.text();
        const suya = await api.pedir(`/api/sesiones/${sesion.id}/mensajes`, { metodo: "POST", cuerpo: { contenido: "Hello, how are you?" }, cookie: ana });
        assert.equal(suya.status, 200);
        assert.match(await suya.text(), /event: fin/);
      } finally {
        await api.cerrar();
      }
    });

    it("las concesiones salen del reloj de la base de datos", async () => {
      const grupo = `voz:${"f".repeat(64)}`;
      const liberar = await reservarHueco(pool, { grupo, maximo: 1, que: "la prueba" });
      assert.ok(liberar);
      const { rows } = await pool.query<{ s: number }>(
        "SELECT extract(epoch FROM caduca_en - now())::float8 AS s FROM limites WHERE starts_with(clave, $1)",
        [`${grupo}/`],
      );
      const s = rows[0]?.s ?? 0;
      assert.ok(s > MS_CONCESION_HUECO / 1000 - 5 && s <= MS_CONCESION_HUECO / 1000, `quedan ${s} s`);
      await liberar();
    });

    it("si el pool no da una conexión a tiempo: 503 base_de_datos_no_disponible, no 500", async () => {
      assert.equal((pool as unknown as { options: { connectionTimeoutMillis: number } }).options.connectionTimeoutMillis, MS_ESPERA_CONEXION);
      const agotado = () => Promise.reject(new Error("timeout exceeded when trying to connect"));
      const api = await levantar({ pool: { query: agotado, connect: agotado } as unknown as Pool, origenesPermitidos: [ORIGEN] });
      try {
        const r = await api.pedir("/api/auth/yo", { cookie: `ltech_sesion=${"a".repeat(43)}` });
        assert.equal(r.status, 503);
        assert.equal(r.headers.get("retry-after"), "5");
        assert.equal(await codigoDe(r), "base_de_datos_no_disponible");
      } finally {
        await api.cerrar();
      }
    });
  });
});
