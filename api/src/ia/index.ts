/**
 * Elige el proveedor de IA según la configuración (`IA_PROVEEDOR`, ADR 0001). La configuración ya comprueba
 * al arrancar que no falte la clave de Anthropic ni el modelo de Ollama (ver `config.ts`).
 */
import type { ConfigIA } from "../config.js";
import { crearProveedorAnthropic } from "./anthropic.js";
import { crearProveedorFalso } from "./falso.js";
import { crearProveedorOllama } from "./ollama.js";
import type { ProveedorIA } from "./proveedor.js";

export type { ProveedorIA } from "./proveedor.js";

export function crearProveedorIA(config: ConfigIA): ProveedorIA {
  switch (config.proveedor) {
    case "anthropic":
      if (!config.claveApi) throw new Error("Falta ANTHROPIC_API_KEY: IA_PROVEEDOR=anthropic la necesita.");
      return crearProveedorAnthropic({ claveApi: config.claveApi, modelo: config.modelo });
    case "ollama":
      if (!config.modelo) throw new Error("Falta OLLAMA_MODELO: IA_PROVEEDOR=ollama lo necesita.");
      return crearProveedorOllama({ url: config.url, modelo: config.modelo, contexto: config.contexto });
    case "falso":
      // Una pausa corta entre palabras: en la web se ve el streaming como con un modelo de verdad.
      return crearProveedorFalso({ retardoMs: 30 });
  }
}

/** Descripción para el registro de arranque (sin la clave). */
export function describirIA(config: ConfigIA): string {
  switch (config.proveedor) {
    case "anthropic":
      return `anthropic (${config.modelo})`;
    case "ollama":
      return `ollama (${config.modelo} en ${config.url})`;
    case "falso":
      return "falso (respuestas fijas, sin red)";
  }
}
