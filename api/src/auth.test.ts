import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DIAS_PAR_CONOCIDO, LIMITES_INTENTOS, LimitadorIntentos, MINUTOS_BLOQUEO } from "./auth.js";

const DUENO = "lucia@ejemplo.test";
const SU_IP = "203.0.113.7";
const OTRA_IP = "198.51.100.9";

/** Un intento fallido completo (como hace la ruta: reservar y no acertar). */
const fallar = (l: LimitadorIntentos, correo: string, ip: string) => l.empezar(correo, ip);
/** Un intento correcto completo. */
function entrar(l: LimitadorIntentos, correo: string, ip: string): boolean {
  if (l.empezar(correo, ip) > 0) return false;
  l.acertar(correo, ip);
  return true;
}

describe("límite de intentos al entrar (ADR 0010)", () => {
  it("el par (IP, correo) se bloquea a los 5 fallos, también si es conocido", () => {
    const l = new LimitadorIntentos(() => 0);
    assert.ok(entrar(l, DUENO, SU_IP));
    for (let i = 0; i < LIMITES_INTENTOS.par; i++) assert.equal(fallar(l, DUENO, SU_IP), 0);
    assert.equal(l.restante(DUENO, SU_IP), MINUTOS_BLOQUEO * 60_000);
    // Desde otra IP, el dueño no está bloqueado por ese par.
    assert.equal(l.restante(DUENO, OTRA_IP), 0);
  });

  it("20 fallos con correos inventados bloquean la IP para correos desconocidos, pero no al dueño si ya entró desde ella", () => {
    let ahora = 0;
    const l = new LimitadorIntentos(() => ahora);
    assert.ok(entrar(l, DUENO, SU_IP));
    for (let i = 0; i < LIMITES_INTENTOS.ip; i++) fallar(l, `inventado${i}@x.test`, SU_IP);
    assert.ok(l.restante("otro@x.test", SU_IP) > 0, "la IP está bloqueada para quien prueba cuentas");
    assert.ok(entrar(l, DUENO, SU_IP), "el dueño entra desde su IP de siempre");
    // Y el atacante no puede tenerle fuera repitiendo cada 15 minutos.
    for (let ronda = 0; ronda < 5; ronda++) {
      ahora += MINUTOS_BLOQUEO * 60_000 + 1;
      for (let i = 0; i < LIMITES_INTENTOS.ip; i++) fallar(l, `ronda${ronda}-${i}@x.test`, SU_IP);
      assert.ok(entrar(l, DUENO, SU_IP), `ronda ${ronda}`);
    }
  });

  it("50 fallos repartidos entre IP bloquean el correo desde IP nuevas, pero no desde una conocida", () => {
    const l = new LimitadorIntentos(() => 0);
    assert.ok(entrar(l, DUENO, SU_IP));
    for (let i = 0; i < LIMITES_INTENTOS.correo; i++) fallar(l, DUENO, `10.0.${Math.floor(i / 4)}.${i % 4}`);
    assert.ok(l.restante(DUENO, OTRA_IP) > 0, "desde una IP nueva, bloqueado");
    assert.ok(entrar(l, DUENO, SU_IP), "desde su IP, entra");
  });

  it("un par conocido se olvida a los 30 días", () => {
    let ahora = 0;
    const l = new LimitadorIntentos(() => ahora);
    assert.ok(entrar(l, DUENO, SU_IP));
    assert.equal(l.esConocido(DUENO, SU_IP), true);
    assert.equal(l.esConocido(DUENO, OTRA_IP), false);
    assert.equal(l.esConocido("otro@x.test", SU_IP), false);
    // Crear la cuenta desde una IP también la hace conocida (la ruta de registro llama a recordar).
    l.recordar("nueva@x.test", SU_IP);
    assert.equal(l.esConocido("nueva@x.test", SU_IP), true);
    ahora += DIAS_PAR_CONOCIDO * 86_400_000 + 1;
    assert.equal(l.esConocido(DUENO, SU_IP), false);
  });

  it("acertar no vacía el contador de la IP: con una cuenta propia no se pueden probar correos ajenos sin fin", () => {
    const l = new LimitadorIntentos(() => 0);
    for (let i = 0; i < LIMITES_INTENTOS.ip - 1; i++) fallar(l, `ajeno${i}@x.test`, OTRA_IP);
    assert.ok(entrar(l, "propia@x.test", OTRA_IP));
    fallar(l, "ajeno-final@x.test", OTRA_IP);
    assert.ok(l.restante("otro-mas@x.test", OTRA_IP) > 0);
  });
});
