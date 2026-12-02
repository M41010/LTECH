# 0001. Proveedor de IA intercambiable y prompts versionados

- **Fecha:** 2026-12-02
- **Estado:** aceptada

## Contexto

Claude corrige mejor; un modelo local (Ollama) no cuesta por uso y no saca las transcripciones del equipo.
Queremos poder cambiar sin tocar código, y poder reproducir por qué el tutor dijo lo que dijo.

## Decisión

- `api/src/ia/proveedor.ts` define `ProveedorIA` con `conversar()` (streaming de texto) y
  `generarEstructurado()` (JSON con esquema). Adaptadores: `anthropic`, `ollama` y `falso` (determinista).
- `IA_PROVEEDOR` elige el adaptador. `IA_MODELO` / `OLLAMA_MODELO` eligen el modelo.
- Anthropic: SDK oficial, `claude-opus-5-5` por defecto, esfuerzo `low` en la conversación y `high` en el
  análisis y la evaluación, salida estructurada con `output_config.format`, caché de prompts en el contexto del
  tutor y *fallbacks* del servidor ante un rechazo (`stop_reason: "refusal"`).
- La salida estructurada se valida siempre con zod en la API, venga del proveedor que venga.
- Cada prompt vive en `api/src/ia/prompts/<uso>/vN.md`. Un cambio de comportamiento es una versión nueva, no una
  edición. Cada sesión y cada análisis guardan el modelo y la versión del prompt.

## Consecuencias

- Con `anthropic`, las transcripciones salen del equipo hacia la API de Anthropic (ver `SECURITY.md`).
- Las pruebas no gastan ni dependen de la red: usan `falso`.
