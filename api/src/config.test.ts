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
    });
  });

  it("rechaza un proveedor desconocido y una K fuera de rango", () => {
    assert.throws(() => cargarConfig({ ...BASE, IA_PROVEEDOR: "openai" }), /IA_PROVEEDOR: debe ser anthropic, ollama o falso/);
    assert.throws(() => cargarConfig({ ...BASE, ERRORES_SESIONES_PARA_SUPERAR: "0" }), /ERRORES_SESIONES_PARA_SUPERAR/);
    assert.equal(cargarConfig({ ...BASE, ERRORES_SESIONES_PARA_SUPERAR: "3" }).erroresSesionesParaSuperar, 3);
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
