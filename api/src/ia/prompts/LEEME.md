# Prompts versionados

Un directorio por uso y un archivo por versión (`v1.md`, `v2.md`…). Ver ADR 0001.

| Uso | Archivo | Cuándo |
|---|---|---|
| Tutor de conversación | `tutor/vN.md` | *System prompt* de cada turno de una sesión `conversacion` |
| Evaluación de nivel (conversación) | `evaluacion/vN.md` | *System prompt* de cada turno de una sesión `evaluacion` |
| Evaluación de nivel (resultado) | `evaluacion/vN.resultado.md` | Al finalizar la evaluación: devuelve los niveles en JSON |
| Análisis posterior | `analisis/vN.md` | Al finalizar una conversación: devuelve errores, expresiones, resumen y tarea en JSON |
| Lección del día | `leccion/vN.md` | Al abrir una sesión `leccion`: genera la lección de la unidad actual en JSON; la API la convierte en el primer mensaje del tutor (`dominio/leccion.ts`) |
| Práctica de la lección | `leccion-practica/vN.md` | *System prompt* de cada turno de una sesión `leccion` (práctica guiada) |
| Análisis de una lección | `analisis-leccion/vN.md` | Al finalizar una lección: lo mismo que `analisis` más si se cumplieron los objetivos de la unidad |

`leccion/v1` no se llegó a usar: no delimitaba los errores ni el vocabulario del alumno (regla de abajo). La primera
versión activa es `leccion/v2`. Una lección guarda la versión de la práctica en `sesiones.version_prompt` y la de
la lección en `sesiones.version_prompt_leccion`.

Voz ([ADR 0013](../../../../docs/decisiones/0013-integracion-de-la-voz.md)): `analisis/v3`, `analisis-leccion/v2` y
`evaluacion/v2.resultado` marcan en la transcripción las intervenciones dictadas («Alumno (por voz, n.º N)») y
reciben las palabras que el reconocimiento entendió con poca confianza en `<pronunciacion_dudosa>`. Los análisis
devuelven además `pronunciacion` (notas prudentes, vacía sin voz) y la evaluación puede estimar `expresion_oral`
solo si hubo voz (si no, la API la deja en `null` aunque el modelo diga otra cosa).

Reevaluación ([ADR 0015](../../../../docs/decisiones/0015-reevaluacion-mensual.md)): `evaluacion/v2` añade cómo llevar
una reevaluación (partir del nivel anterior de cada destreza y buscar el siguiente). `evaluacion/v3.resultado` juzga
los niveles por lo de hoy y, solo en una reevaluación (la API le pasa entonces un esquema con ese campo), pide
`comentarioCambios`: qué ha cambiado, con citas de la prueba. Las anteriores siguen en el repositorio porque las
sesiones y las evaluaciones guardadas las nombran.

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
  desde `tutor/v2` y `analisis/v2` (y en `leccion/v2`, `leccion-practica/v1` y `analisis-leccion/v1`). `desactivarEtiquetas` (`dominio/contexto.ts`) impide cerrar el bloque desde dentro.
  `evaluacion/v1` no lleva datos de sesiones anteriores (solo el nombre y los niveles), así que no tiene `v2`.
