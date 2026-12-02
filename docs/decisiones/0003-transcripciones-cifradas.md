# 0003. Transcripciones cifradas en la aplicación

- **Fecha:** 2026-12-02
- **Estado:** aceptada

## Contexto

Lo que digo en una sesión es un dato personal: puede contener mi vida, mi trabajo o terceros. Una copia de la base
de datos o un volcado no deberían bastar para leerlo.

## Decisión

- AES-256-GCM en la API (`api/src/cifrado.ts`), con una clave de 32 bytes en `CLAVE_CIFRADO` (base64) y un
  nonce aleatorio por valor. Formato guardado: `v1:<nonce>:<texto cifrado + etiqueta>` en base64.
- Se cifra: el contenido de `mensajes_sesion`, `sesiones.resumen` y `sesiones.tarea_manana`, el JSON de
  `analisis_sesion`, y `dicho`/`correccion` de `errores` y `apariciones_error`.
- Nunca se escribe texto de una sesión en los registros.
- `DELETE /api/sesiones/:id` borra la sesión, sus mensajes y su análisis.

## Consecuencias

- Perder `CLAVE_CIFRADO` es perder las transcripciones: hay que guardarla aparte de las copias de la base.
- No se puede buscar dentro de las transcripciones desde SQL (no hace falta).
- El prefijo `v1:` permite rotar la clave más adelante.

## Nota (2026-12-02, PR `api-ia`)

También se cifran `sesiones.prompt_sistema` (el *system prompt* de la sesión lleva ejemplos de lo que dijo el
alumno) y `evaluaciones.justificacion` (cita frases de la prueba). Las tarjetas de vocabulario no: son expresiones
del idioma, no texto personal, y el índice único por `lower(expresion)` necesita el texto.
