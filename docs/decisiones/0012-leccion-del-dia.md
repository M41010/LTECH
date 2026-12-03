# 0012. La lección del día y el avance por el currículo

- **Fecha:** 2026-12-02
- **Estado:** aceptada

## Contexto

En italiano, francés y alemán (`desde_cero`) una conversación libre no basta: hace falta un orden (el currículo de
`datos/idiomas`, ADR 0007) y una forma de saber cuándo una unidad está aprendida. En inglés (`perfeccionamiento`)
el currículo no es un camino sino una lista de registros (entrevistas, auditorías, reuniones) que el alumno elige.
Las sesiones `leccion` ya existían en el esquema, sin uso.

## Decisión

- **La lección es una sesión con dos prompts.** Al abrirla, una llamada estructurada (`leccion/vN`, validada con
  zod) genera la lección; la API la convierte en texto (`dominio/leccion.ts`) y la guarda cifrada como primer
  mensaje del tutor. La práctica guiada que sigue usa su propio *system prompt* (`leccion-practica/vN`). Se guarda
  la versión de los dos (`sesiones.version_prompt` y `version_prompt_leccion`).
  - Estructurada y no en streaming: así las soluciones van siempre aparte (plegadas) y el formato no depende del
    modelo. El precio es esperar unos segundos al abrir (la web enseña «Preparando la lección…»).
  - `leccion/v1` no se usa: no delimitaba los datos del alumno (regla de `prompts/LEEME.md`). La primera activa es
    `leccion/v2`.
- **El análisis decide.** `analisis-leccion/vN` devuelve el análisis de una conversación más `objetivosCumplidos` y
  `porQue`, con un criterio explícito (lo que el alumno demuestra en sus respuestas; ante la duda, `false`). No hay
  umbral numérico ni examen aparte: el veredicto se guarda (cifrado, con el análisis) y se enseña con su porqué.
- **Avance del currículo** (`aplicarLeccion`, en la transacción del análisis y con el perfil bloqueado):
  - Con los objetivos cumplidos, la unidad de la lección pasa a `completada`. Si era la actual, la siguiente pasa a
    `en_curso` y a ser la actual: la primera sin completar desde el nivel global del perfil y, si en su nivel o por
    encima no queda ninguna, la primera sin completar de cualquier nivel (`unidadTrasCompletar`, núcleo). Lo segundo
    importa porque los currículos de italiano, francés y alemán tienen de A1 a C1 (al escribir este ADR solo
    tenían A1) y la evaluación puede dar más; inglés tiene B2 y C1.
  - Si el alumno cambió de unidad durante la lección, se completa la de la lección pero la actual no se mueve.
  - Al terminar la **evaluación inicial**, si el perfil no ha completado ninguna unidad, la actual pasa a la primera
    sin completar desde el nivel medido (`alinearUnidadConNivel`): alguien evaluado en B1 empieza por la primera
    unidad de B1, no por la de A1 con la que se creó el perfil. Una reevaluación no mueve la unidad actual: el avance
    lo deciden las lecciones (y la elección a mano).
  - Como mucho una unidad `en_curso` por perfil (índice único parcial): la actual. Elegir otra a mano devuelve la
    anterior a `pendiente`. Elegir una `completada` (para repasarla) no la reabre: sigue `completada`.
- **La sesión de hoy** (`recomendarSesion`, núcleo; `Perfil.sesionRecomendada`): la evaluación si falta; en
  `desde_cero`, la lección mientras la unidad actual no esté completada; si no, una conversación. Es una
  recomendación: la web ofrece siempre el otro tipo y la API abre cualquiera. En `perfeccionamiento` la unidad
  elegida es el tema de las conversaciones (ya lo era: `tutor/vN` recibe la unidad).
- **Formato del texto del tutor:** un subconjunto de Markdown (encabezados, listas, negrita, cursiva y plegables
  `<details>`/`<summary>` solo como líneas enteras) que la web parte en bloques (`lib/markdown.ts`) y pinta con
  elementos de React. Nunca se interpreta HTML.

## Consecuencias

- Borrar una lección no deshace el progreso del currículo (sí borra su análisis, errores y tarjetas, como cualquier
  sesión). Recalcularlo bien obligaría a guardar el estado anterior de cada unidad; se puede corregir a mano
  eligiendo la unidad.
- Una unidad completada que se elige para repasar deja la conversación como sesión recomendada (la lección queda
  como alternativa). Si la lección de repaso se cumple, se pasa a la siguiente pendiente.
- El veredicto depende del modelo. Con un modelo pequeño (Ollama) puede ser generoso o severo; el `porQue` y la
  elección manual de unidad son la salida.
- Abrir una lección cuesta una llamada «media» (esfuerzo `medium`) además de los turnos; cuenta para la cuota
  diaria como un saludo.
