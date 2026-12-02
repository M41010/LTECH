# 0015. Reevaluación mensual

- **Fecha:** 2026-12-02
- **Estado:** aceptada

## Contexto

La evaluación inicial sitúa al alumno, pero su nivel cambia: sin volver a medirlo, el tutor ajusta mal la dificultad y
el panel de progreso no tiene nada que enseñar en la evolución del nivel. El esquema ya distinguía `inicial` y
`reevaluacion` (la segunda evaluación de un perfil ya era una reevaluación), pero nada la proponía ni la comparaba
con la anterior.

## Decisión

- **Cuándo toca.** A los `REEVALUACION_DIAS` (30 por defecto, de 1 a 365) de la última evaluación terminada
  (`perfiles_idioma.fecha_ultima_evaluacion`). Es una regla pura del núcleo (`web/src/lib/reevaluacion.ts`): la API
  la calcula en cada respuesta (`Perfil.reevaluacionPendiente` y `proximaReevaluacion`), sin trabajos programados.
- **Es la sesión de hoy, pero no obliga.** `recomendarSesion` devuelve `evaluacion` cuando toca, antes que la lección:
  una prueba al mes pesa poco y, si no se propone, no se hace. La web y la app la enseñan como aviso («Ha pasado un
  mes: ¿vemos cuánto has avanzado?») con «Empezar», «Recordármelo en una semana» y la sesión de siempre debajo.
- **Posponer** (`POST /api/perfiles/:id/reevaluacion/posponer`) guarda `reevaluacion_pospuesta_hasta = ahora + 7
  días`. Es idempotente mientras dure el aplazamiento (un doble clic no la aplaza dos semanas) y responde `409` si no
  hay evaluación o si aún no toca. Al terminar cualquier evaluación, el aplazamiento se borra.
- **Antes de tiempo**: `POST /api/sesiones { tipo: "evaluacion" }` ya abría una evaluación cuando se quisiera; la web
  lo ofrece en el perfil («Reevaluarme ahora», con la fecha de la próxima).
- **Prompts nuevos, sin tocar los publicados.** `evaluacion/v2` (la conversación) añade cómo llevar una
  reevaluación: empezar por el nivel anterior de cada destreza y buscar si ya llega al siguiente, sin decirle sus
  niveles. `evaluacion/v3.resultado` pide, solo en una reevaluación, `comentarioCambios`: qué ha cambiado, con citas
  de la prueba y coherente con los niveles. Los niveles se juzgan por lo que demuestra hoy.
- **La comparación la calcula la API, no el modelo.** Se guardan con la evaluación los niveles de partida
  (`evaluaciones.niveles_anteriores`, en claro como `niveles`: ADR 0003) y el comentario, **cifrado** (`v2`, AAD
  `evaluaciones:comentario_cambios:id`: cita frases del alumno). Sube/igual/baja por destreza y del nivel global sale
  de `compararEvaluaciones` del núcleo al responder; `sin_datos` si falta alguno (las orales sin voz).
- **Los «niveles anteriores» son los del perfil al finalizar**, que son los de la última evaluación que queda. Se
  guardan como instantánea: si después se borra la evaluación anterior, la comparación sigue diciendo de dónde partía.
- **Borrar** una reevaluación ya devolvía el perfil a la evaluación anterior (`recalcularNiveles`); con ella vuelve
  también su fecha y, por tanto, el plazo (si ya pasó, vuelve a tocar).

## Consecuencias

- Las reevaluaciones anteriores a esta versión no tienen comparación (`comparacion: null`): no se puede reconstruir el
  comentario sin volver a llamar a la IA.
- La expresión oral sigue la regla de la ADR 0013: sin voz en la reevaluación queda en `null`, aunque antes tuviera
  nivel. En la comparación sale como `sin_datos`, y el perfil pierde ese nivel hasta la próxima evaluación con voz.
- La hora de «toca» es la del servidor, en UTC y por instantes (30 × 24 h), no por días de calendario en la zona del
  alumno: puede aparecer a media tarde. Es un aviso, no una fecha límite.
- Una reevaluación cuesta lo mismo que la inicial (unos 8–12 turnos y un resultado con esfuerzo alto) y cuenta para la
  cuota diaria de la IA.
