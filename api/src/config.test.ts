import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cargarConfig } from "./config.js";

const BASE = { DATABASE_URL: "postgres://u:p@db:5432/ltech", CLAVE_CIFRADO: Buffer.alloc(32, 1).toString("base64") };

describe("configuración de la IA", () => {
  it("por defecto, el proveedor falso y K = 5", () => {
    const config = cargarConfig(BASE);
    assert.deepEqual(config.ia, { proveedor: "falso" });
    assert.equal(config.erroresSesionesParaSuperar, 5);
  });

  it("anthropic exige la clave; el modelo por defecto es claude-opus-5-5", () => {
    assert.throws(() => cargarConfig({ ...BASE, IA_PROVEEDOR: "anthropic" }), /ANTHROPIC_API_KEY: falta/);
    // Una variable vacía cuenta como no puesta.
    assert.throws(() => cargarConfig({ ...BASE, IA_PROVEEDOR: "anthropic", ANTHROPIC_API_KEY: "" }), /ANTHROPIC_API_KEY/);
    assert.deepEqual(cargarConfig({ ...BASE, IA_PROVEEDOR: "anthropic", ANTHROPIC_API_KEY: "sk-ant-x" }).ia, {
      proveedor: "anthropic",
      modelo: "claude-opus-5-5",
      claveApi: "sk-ant-x",
    });
  });

  it("ollama exige el modelo y una URL http(s)", () => {
    assert.throws(() => cargarConfig({ ...BASE, IA_PROVEEDOR: "ollama" }), /OLLAMA_MODELO: falta/);
    assert.throws(() => cargarConfig({ ...BASE, IA_PROVEEDOR: "ollama", OLLAMA_MODELO: "m", OLLAMA_URL: "ftp://x" }), /OLLAMA_URL/);
    assert.deepEqual(cargarConfig({ ...BASE, IA_PROVEEDOR: "ollama", OLLAMA_MODELO: "qwen3:14b", OLLAMA_URL: "http://localhost:11434/" }).ia, {
      proveedor: "ollama",
      url: "http://localhost:11434",
      modelo: "qwen3:14b",
      contexto: 16_384,
    });
    assert.deepEqual(cargarConfig({ ...BASE, IA_PROVEEDOR: "ollama", OLLAMA_MODELO: "m", OLLAMA_CONTEXTO: "32768" }).ia, {
      proveedor: "ollama",
      url: "http://ollama:11434",
      modelo: "m",
      contexto: 32_768,
    });
    assert.throws(() => cargarConfig({ ...BASE, IA_PROVEEDOR: "ollama", OLLAMA_MODELO: "m", OLLAMA_CONTEXTO: "100" }), /OLLAMA_CONTEXTO/);
  });

  it("rechaza un proveedor desconocido y una K fuera de rango", () => {
    assert.throws(() => cargarConfig({ ...BASE, IA_PROVEEDOR: "openai" }), /IA_PROVEEDOR: debe ser anthropic, ollama o falso/);
    assert.throws(() => cargarConfig({ ...BASE, ERRORES_SESIONES_PARA_SUPERAR: "0" }), /ERRORES_SESIONES_PARA_SUPERAR/);
    assert.equal(cargarConfig({ ...BASE, ERRORES_SESIONES_PARA_SUPERAR: "3" }).erroresSesionesParaSuperar, 3);
  });

  it("REEVALUACION_DIAS: 30 por defecto, de 1 a 365", () => {
    assert.equal(cargarConfig(BASE).diasReevaluacion, 30);
    assert.equal(cargarConfig({ ...BASE, REEVALUACION_DIAS: "45" }).diasReevaluacion, 45);
    assert.throws(() => cargarConfig({ ...BASE, REEVALUACION_DIAS: "0" }), /REEVALUACION_DIAS/);
    assert.throws(() => cargarConfig({ ...BASE, REEVALUACION_DIAS: "366" }), /REEVALUACION_DIAS/);
  });
});

describe("configuración de la voz (ADR 0013)", () => {
  it("sin VOZ_URL (o vacía), la voz está desactivada", () => {
    assert.equal(cargarConfig(BASE).voz, null);
    assert.equal(cargarConfig({ ...BASE, VOZ_URL: "" }).voz, null);
  });

  it("con VOZ_URL, la URL sin barra final y los límites (10 MB y 600 al día por defecto)", () => {
    assert.deepEqual(cargarConfig({ ...BASE, VOZ_URL: "http://voz:8000/" }).voz, {
      url: "http://voz:8000",
      maxBytesAudio: 10 * 1024 * 1024,
      peticionesDiarias: 600,
    });
    assert.equal(cargarConfig({ ...BASE, VOZ_URL: "http://voz:8000", VOZ_MAX_MB_AUDIO: "2" }).voz?.maxBytesAudio, 2 * 1024 * 1024);
  });

  it("rechaza una URL que no es http(s) y límites fuera de rango", () => {
    assert.throws(() => cargarConfig({ ...BASE, VOZ_URL: "voz:8000" }), /VOZ_URL/);
    assert.throws(() => cargarConfig({ ...BASE, VOZ_URL: "file:///etc/passwd" }), /VOZ_URL/);
    assert.throws(() => cargarConfig({ ...BASE, VOZ_PETICIONES_DIARIAS: "0" }), /VOZ_PETICIONES_DIARIAS/);
  });
});

describe("configuración de los proxies de confianza (ADR 0010)", () => {
  it("por defecto, loopback y redes privadas; 0 = ninguno", () => {
    assert.deepEqual(cargarConfig(BASE).proxiesDeConfianza, ["loopback", "uniquelocal"]);
    assert.deepEqual(cargarConfig({ ...BASE, PROXIES_DE_CONFIANZA: "0" }).proxiesDeConfianza, []);
    assert.deepEqual(
      cargarConfig({ ...BASE, PROXIES_DE_CONFIANZA: "loopback, 172.18.0.0/16 ,10.0.0.2,fd00::/8" }).proxiesDeConfianza,
      ["loopback", "172.18.0.0/16", "10.0.0.2", "fd00::/8"],
    );
  });

  it("nunca confía en todo ni acepta valores raros", () => {
    for (const malo of ["1", "true", "*", "0.0.0.0/0", "172.18.0.0/33", "300.1.1.1", "loopback,quizas"]) {
      assert.throws(() => cargarConfig({ ...BASE, PROXIES_DE_CONFIANZA: malo }), /PROXIES_DE_CONFIANZA/, malo);
    }
  });
});

describe("configuración de las cuentas (ADR 0016)", () => {
  it("TOKEN_PRIMERA_CUENTA: sin poner (o vacío), no se exige; si está, al menos 20 caracteres", () => {
    assert.equal(cargarConfig(BASE).tokenPrimeraCuenta, null);
    assert.equal(cargarConfig({ ...BASE, TOKEN_PRIMERA_CUENTA: "" }).tokenPrimeraCuenta, null);
    assert.equal(cargarConfig({ ...BASE, TOKEN_PRIMERA_CUENTA: " un-codigo-largo-de-veinte " }).tokenPrimeraCuenta, "un-codigo-largo-de-veinte");
    assert.throws(() => cargarConfig({ ...BASE, TOKEN_PRIMERA_CUENTA: "corto" }), /TOKEN_PRIMERA_CUENTA: debe tener al menos 20/);
  });
});
