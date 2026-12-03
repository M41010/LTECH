# 0018. Voz en la app: M4A al grabar, WAV para iOS al escuchar y archivos temporales que se borran

- **Fecha:** 2026-12-03
- **Estado:** aceptada (PR `movil-voz`). Lleva a la app (`movil/`) la voz del chat de la web
  ([ADR 0013](0013-integracion-de-la-voz.md)), con la sesión de la app ([ADR 0014](0014-sesiones-de-la-app.md)).

## Contexto

La app era solo de texto. La voz ya existe en la API (transcripción y lectura en voz alta por partes) y en la web
(`MediaRecorder` y `<audio>`). En el teléfono, con `expo-audio` (SDK 58):

- **Grabar**: los dos sistemas graban de serie AAC en un contenedor MPEG-4 (M4A); WebM/Opus no está en iOS. El
  grabador escribe un archivo en la caché de la app: no hay un `Blob` en memoria como en el navegador.
- **Reproducir**: el reproductor de `expo-audio` usa AVPlayer en iOS y Media3/ExoPlayer en Android. Android reproduce
  Ogg/Opus; **iOS no reproduce el contenedor Ogg** (AVFoundation solo admite Opus dentro de MP4/CAF, y desde iOS 17).
  El audio del tutor se pide con `POST` y `Authorization: Bearer`, que una fuente remota del reproductor no puede
  hacer (solo `GET` con cabeceras).
- El audio es un dato personal (ADR 0003 y 0013): no debe quedarse en el teléfono.

## Decisión

- **Grabar M4A (AAC, mono, 44,1 kHz, 64 kbit/s)** y mandarlo como `audio/mp4`, tipo que la API y el servicio de voz ya
  aceptaban (el servicio lo reconoce por la firma `ftyp` y admite AAC). No hace falta tocar la transcripción. Un
  minuto son unos 480 KB, muy por debajo de `VOZ_MAX_MB_AUDIO`. Mismos límites que la web: como mucho 60 s, como
  mínimo 0,6 s, pulsar para empezar y para parar.
- **La lectura en voz alta admite `formato=wav`** (`POST …/audio?parte=N&formato=wav`): la API pide al servicio WAV en
  vez de Ogg (el servicio ya sabía hacer los dos) y responde `audio/wav`. Sin `formato`, todo sigue igual (`ogg`).
  La app pide **Ogg en Android y WAV en iOS**.
- **Archivos temporales que se borran**: la grabación se lee a memoria y **se borra antes de mandarla**, también si
  falla o se sale del chat. Cada parte del audio del tutor se escribe en `cache/voz/`, suena y se borra al terminar
  (o al cortarla). La carpeta entera se vacía al abrir y cerrar el chat y al cerrar la sesión de la app, por si un
  cierre inesperado dejó algo.

  _Nota (PR `movil-limpieza-temporales`)_: el grabador de `expo-audio` no deja elegir la carpeta (solo `cache` o
  `document` y el nombre): escribe en `<caché>/Audio/` (Android) o `<caché>/ExpoAudio/` (iOS), fuera de `cache/voz/`.
  Si la app moría a mitad de una grabación, el M4A se quedaba ahí. Ahora cada grabación se llama `ltech-voz-…` y el
  barrido borra también, en esa carpeta, los `.m4a` con ese prefijo (o con el `recording-` por defecto de versiones
  anteriores). El barrido se hace además al arrancar la app. La exportación de los datos (JSON en claro, en
  `cache/exportacion/`) se borra igual al arrancar y al entrar y salir de «Tu cuenta»; no justo al volver
  `shareAsync`, porque en Android la app de destino puede seguir leyendo el archivo.
- **Permiso del micrófono**: no se pide al abrir el chat, sino al pulsar el micrófono, y antes de la pregunta del
  sistema la app explica para qué es (en la pantalla, con «Permitir el micrófono» y «Ahora no»). Si el sistema ya no
  deja preguntar, la app lo dice y ofrece «Abrir los ajustes». El texto de iOS (`NSMicrophoneUsageDescription`) va en
  español en el plugin de `expo-audio` (`app.json`); en Android se quita `RECORD_AUDIO` de `blockedPermissions`. Sin
  grabación ni reproducción en segundo plano (`enableBackgroundRecording` y `enableBackgroundPlayback` a `false`).
- **Palabras dudosas fuera de la caja**: un `TextInput` de React Native no subraya trozos de su propio texto de forma
  fiable (la técnica de poner `Text` dentro del `TextInput` da problemas con el cursor y el teclado). Debajo de la caja
  se enumeran, resaltadas, las palabras dudosas que siguen en el texto («Revisa: puede que no se hayan entendido bien
  …»), y el borde de la caja se pone del color de aviso. Al enviar va `origen: "voz"` con las que sigan en el texto,
  igual que la web.
- **«Leer respuestas en voz alta»** se guarda en el teléfono (`expo-secure-store`, como el resto de ajustes), no en la
  cuenta, igual que en la web es del navegador.
- **Solo en Android e iOS**: la versión web de la app (para desarrollar) no enseña la voz; para eso está la web.

## Alternativas descartadas

- **Grabar en WAV o PCM** para que lo lea cualquiera: unas diez veces más pesado, sin ventaja (la API ya acepta M4A).
- **Que la API transcodifique a AAC/M4A para iOS**: haría falta FFmpeg en la API (o en el servicio, que ya lo trae por
  PyAV, pero sin un codificador AAC libre de calidad en la build) para ahorrar ancho de banda en una red que casi
  siempre es la local. El WAV de una parte (≤ 800 caracteres, unos 50 s) pesa unos 2 MB.
- **Reproducir desde una URL con cabeceras** (fuente remota de `expo-audio`): exige `GET`, y la lectura es `POST`
  porque gasta cuota (ADR 0013). Cambiar el método solo para la app abriría la puerta a peticiones de lectura desde
  la web sin comprobar `Origin`.
- **Pedir el permiso al abrir el chat**: interrumpe a quien solo quiere escribir, y sin contexto se deniega más.

## Consecuencias

- En iOS, escuchar gasta más datos (WAV). Si algún día se usa fuera de la red local, se puede añadir AAC al servicio.
- La transcripción, el análisis (`pronunciacion`) y la evaluación oral funcionan igual que desde la web: los mensajes
  dictados en la app llevan `origen: "voz"` y sus palabras dudosas.
- La voz de la app no se ha probado en un teléfono real dentro de este cambio (ver la PR): el empaquetado y la lógica
  sí (Vitest y `expo export`).
