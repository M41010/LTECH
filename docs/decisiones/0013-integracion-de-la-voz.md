# 0013. Integración de la voz: la API como intermediaria, nada guardado salvo el texto enviado

- **Fecha:** 2026-12-02
- **Estado:** aceptada

## Contexto

El servicio `voz/` (ADR 0011) transcribe y sintetiza, pero solo es alcanzable desde la red interna. Hay que llevarlo
al chat: el alumno dicta en vez de escribir y el tutor le contesta en voz alta. El audio es un dato personal tan
sensible como la transcripción (ADR 0003), el servicio atiende un trabajo pesado a la vez, y Whisper «corrige» lo
que oye hacia frases bien formadas: no sirve para detectar errores de pronunciación con seguridad.

## Decisión

- **La API hace de intermediaria.** La web nunca habla con `voz`: manda el audio crudo a
  `POST /api/sesiones/:id/transcripcion`, y la API comprueba sesión, `Origin`, dueño, que la sesión siga en curso,
  el `Content-Type` (lista de tipos de audio) y el tamaño (`VOZ_MAX_MB_AUDIO`, antes de leer el cuerpo si
  `Content-Length` ya lo pasa) y lo reenvía con el idioma del perfil. Los errores del servicio se traducen a
  códigos de la API en español (`voz_no_disponible`, `voz_ocupada`, `audio_invalido`, `audio_demasiado_largo`,
  `audio_demasiado_grande`). Sin `VOZ_URL`, la voz está desactivada; `GET /api/capacidades` pregunta a `/salud`
  (caché de 30 s si responde, 5 s si no) para que la web enseñe u oculte el micrófono.
- **Nada se guarda al transcribir.** El audio solo pasa por la memoria de la API y del servicio. La transcripción
  vuelve a la web, que la pone **editable** en la caja con las palabras dudosas marcadas; solo si el alumno la
  envía se guarda, como cualquier mensaje, cifrada. El mensaje lleva `origen: "voz"` (columna `origen`) y las
  palabras dudosas que **siguen en el texto enviado** (la API las vuelve a filtrar), cifradas con `v2` en
  `mensajes_sesion.palabras_dudosas`.
- **Palabra dudosa = confianza < 0,6** en Whisper (media de la probabilidad de sus tokens), sin puntuación, sin
  repetir y como mucho 30 por mensaje. El umbral es una pista, no una nota.
- **Prompts nuevos (`analisis/v3`, `analisis-leccion/v2`, `evaluacion/v2.resultado`)**: las intervenciones dictadas
  van marcadas en la transcripción («Alumno (por voz, n.º N)») y las palabras dudosas, en un bloque de datos
  delimitado `<pronunciacion_dudosa>`. El análisis devuelve `pronunciacion` (hasta 5 notas prudentes, «puede que…»,
  solo apoyadas en esa lista; vacía sin voz) y no registra errores de pronunciación en `errores` ni cuenta la
  puntuación o las mayúsculas que pone el reconocimiento. La evaluación puede estimar `expresion_oral` solo si
  hubo voz; si no la hubo, la API la deja en `null` aunque el modelo diga otra cosa. `comprension_oral` sigue a
  `null` (el tutor escribe).
- **Lectura en voz alta por partes.** `POST /api/sesiones/:id/mensajes/:mensajeId/audio?parte=N` devuelve Ogg/Opus
  de la parte N del mensaje del tutor (cabecera `X-Partes`). El texto se prepara en el núcleo (`lib/lectura.ts`):
  sin marcas de Markdown ni énfasis, **sin los plegables** (las soluciones de los ejercicios), con punto tras
  títulos y elementos de lista, y troceado por frases en partes de ≤ 800 caracteres (por debajo de
  `VOZ_MAX_CARACTERES`), como mucho 12 (`X-Recortado: 1` si se corta). La web pide la primera, la reproduce y pide
  la siguiente mientras suena: empieza a sonar antes y nunca se pasa del límite del servicio. Es `POST` porque
  gasta cuota (y así pasa por la comprobación de `Origin`). No se guarda ni se cachea.
- **Se lee todo con la voz del idioma meta**, también las explicaciones en español de las lecciones. Separar los
  trozos en español exigiría detectar el idioma frase a frase (las lecciones mezclan los dos en la misma línea);
  no es simple ni fiable, así que no se hace por ahora.
- **Límites de voz propios**, no los de la IA: tabla `uso_voz` y `VOZ_PETICIONES_DIARIAS` (600 al día por usuario;
  cada transcripción y cada parte leída cuentan una) y dos peticiones a la vez por usuario (`429 voz_ocupada`). La
  voz cuesta máquina local, no dinero, y no debe gastar la cuota del tutor; además, una respuesta leída en
  voz alta son varias partes.
- **En el navegador:** `MediaRecorder` con Opus en WebM u Ogg (o MP4 en Safari), pulsar para grabar y pulsar para
  parar (un botón normal: ratón, dedo, teclado), máximo 60 s y mínimo 0,6 s. `Permissions-Policy:
  microphone=(self)` y `media-src 'self' blob:` en la CSP; nada más. La preferencia «Leer respuestas en voz alta» se
  guarda en `localStorage` (es de este navegador, no de la cuenta).

## Alternativas descartadas

- **Que la web hable directamente con `voz`:** habría que publicar su puerto y repetir allí sesión, dueño, límites y
  `Origin`.
- **Guardar el audio** (para reescucharlo o reanalizarlo): más datos personales en disco a cambio de poco; el texto
  revisado es lo que se analiza.
- **Un único audio por mensaje concatenando Ogg:** los Ogg encadenados no se reproducen bien en todos los
  navegadores, y un WAV unido pesaría diez veces más y tardaría en empezar.
- **Contar la voz en la cuota de la IA:** la lectura automática de cada respuesta la duplicaría.

## Consecuencias

- El análisis puede comentar la pronunciación, pero solo como pista. La pronunciación real (fonemas, acento) queda
  fuera: haría falta otro modelo (evaluación de pronunciación con alineado fonético).
- La expresión oral sale de lo que se dijo (rango, corrección, fluidez aparente), no de cómo sonó.
- Con varias personas usando la voz a la vez, el servicio las atiende por turnos (ADR 0011): la segunda puede
  recibir `503 voz_ocupada` tras 30 s de espera.
- La lectura automática depende de que el navegador deje reproducir audio sin un clic justo antes; si no lo deja,
  la web lo dice y basta con pulsar «Escuchar».

## Nota (2026-12-02, reevaluación mensual)

Una evaluación sin voz sigue guardando `expresion_oral: null`, pero desde la ADR 0015 el **perfil** conserva el último
nivel oral que tuvo (`nivelesDelHistorial`, núcleo), también al borrar evaluaciones. La comparación de la reevaluación
la marca «no evaluada esta vez».
