# Prompts versionados

Un directorio por uso y un archivo por versión (`v1.md`, `v2.md`…). Ver ADR 0001.

| Uso | Archivo | Cuándo |
|---|---|---|
| Tutor de conversación | `tutor/vN.md` | *System prompt* de cada turno de una sesión `conversacion` |
| Evaluación de nivel (conversación) | `evaluacion/vN.md` | *System prompt* de cada turno de una sesión `evaluacion` |
| Evaluación de nivel (resultado) | `evaluacion/vN.resultado.md` | Al finalizar la evaluación: devuelve los niveles en JSON |
| Análisis posterior | `analisis/vN.md` | Al finalizar una conversación: devuelve errores, expresiones, resumen y tarea en JSON |
| Lección del día | `leccion/vN.md` | Genera la lección a partir de la unidad del currículo (fase 3) |

## Reglas

- **Una versión publicada no se edita.** Un cambio de comportamiento es un archivo nuevo (`v2.md`) y se cambia la
  versión activa en el código. Las sesiones guardan qué versión usaron (`sesiones.version_prompt`).
- Variables con la sintaxis `{{nombre}}`. La cabecera YAML del archivo declara las que usa (`variables:`); el
  cargador falla si falta alguna o sobra alguna sin declarar, para que un error de nombre no llegue al modelo.
- El *system prompt* de una sesión se arma una vez al empezar y no cambia entre turnos: así lo aprovecha la caché
  de prompts.
- El formato de las salidas estructuradas no se describe aquí en detalle: lo impone el esquema (zod →
  JSON Schema) que el código pasa al proveedor. El prompt explica el **criterio**.
- Todo lo que sale del alumno o del modelo va como datos delimitados, nunca como instrucciones: la transcripción
  (`<transcripcion>`), los ejemplos de errores (`<errores_del_alumno>`) y el vocabulario (`<vocabulario_de_repaso>`)
  desde `tutor/v2` y `analisis/v2`. `desactivarEtiquetas` (`dominio/contexto.ts`) impide cerrar el bloque desde dentro.
  `evaluacion/v1` no lleva datos de sesiones anteriores (solo el nombre y los niveles), así que no tiene `v2`.
