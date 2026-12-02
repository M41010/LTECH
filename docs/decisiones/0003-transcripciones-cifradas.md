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

## Nota (2026-12-02, revisión de seguridad 1)

- **Formato `v2` con datos asociados.** `v1` no ataba el valor a su sitio: quien pudiera escribir en la base de
  datos podía copiar el cifrado de una fila a otra (o de una columna a otra) y la API lo descifraba sin quejarse.
  Ahora se cifra en `v2:<nonce>:<cifrado + etiqueta>` con AAD `tabla:columna:id_fila`: un valor movido de fila,
  de columna o de tabla no se descifra. `v1` se sigue leyendo; al arrancar, tras las migraciones SQL,
  `migrarCifrado` (`api/src/recifrado.ts`) reescribe en `v2` lo que quede, por lotes y de forma idempotente (solo
  toca lo que no empieza por `v2:`). Si un `v1` no se descifra, la API no arranca: casi seguro que
  `CLAVE_CIFRADO` no es la de los datos. Como el id va en el cifrado, la API genera los id de las filas cifradas
  antes de insertarlas.
- **Más columnas cifradas.** `errores.explicacion` (suele citar lo que dijo el alumno), la nueva
  `apariciones_error.explicacion` y `tarjetas_vocabulario.ejemplo` (el modelo puede construirlo con detalles de
  la sesión). Lo que estaba en claro se cifra en el mismo paso del arranque. La lista completa está en `CIFRADAS`
  (`api/src/cifrado.ts`), que es también la que recorre la migración.
- **Lo que sigue en claro, a propósito:**
  - `tarjetas_vocabulario.expresion` y `traduccion`: son vocabulario del idioma, no texto del alumno; el índice
    único por `lower(expresion)` evita duplicar tarjetas y el repaso las necesita. Cifrarlas obligaría a un índice
    ciego (HMAC) sin ganancia real.
  - `evaluaciones.niveles`: son niveles MCER (A1–C2), no texto, y los mismos están en claro en
    `perfiles_idioma.nivel_*`, que la API lee para decidir el contexto y el nivel global. Cifrar solo la copia de
    `evaluaciones` no protegería nada.
  - `errores.clave_patron` y las categorías: identificadores del tipo de error (`en.present-perfect…`), no frases.
- **Borrar una sesión borra lo que salió de ella** (`DELETE /api/sesiones/:id`, ver `docs/API.md`): su
  evaluación, las apariciones de errores (y los errores que solo venían de ella) y las tarjetas creadas en ella
  que aún no se han repasado.

## Nota (2026-12-02, reevaluación mensual)

`evaluaciones.comentario_cambios` (qué ha cambiado en una reevaluación, con citas de la prueba) se cifra como la
justificación. Los niveles de partida (`evaluaciones.niveles_anteriores`) van en claro, como `niveles`. Ver ADR 0015.
