# 0010. Servicio de voz: Python con la biblioteca estándar, modelos dentro de la imagen

- **Fecha:** 2026-12-02
- **Estado:** aceptada

## Contexto

La fase 2 añade la voz: el alumno habla y el tutor le contesta en voz alta. Hace falta reconocimiento de voz
(con confianzas por palabra, para señalar después la pronunciación dudosa) y síntesis en inglés, italiano,
francés y alemán, en local y en CPU. El audio es un dato personal, como las transcripciones (ADR 0003).

## Decisión

- **Un servicio aparte en `voz/`** (Python 3.12 y uv), porque faster-whisper y Piper son de Python. Solo lo
  llama la API, por la red `interna` de Docker: sin puerto publicado y sin salida a internet.
- **HTTP con la biblioteca estándar** (`http.server`), como el servicio de análisis de ATIAS. El cliente es uno
  solo (la API) y conocido, hay tres rutas, y cada petición es un trabajo de CPU de segundos: un framework
  asíncrono no aporta rendimiento y sí dependencias que revisar y actualizar. El precio es escribir a mano la
  lectura del cuerpo, los límites y los errores JSON; está en `servidor.py` y cubierto por pruebas. Para no
  necesitar `multipart/form-data` (que la biblioteca estándar ya no trae), el audio va tal cual en el cuerpo y
  el idioma en la consulta: `POST /transcribir?idioma=en`.
- **Transcripción:** faster-whisper con `small` en int8 (`VOZ_MODELO_WHISPER`; `base` también está en el
  manifiesto), VAD activado, temperatura 0, sin condicionar con el texto anterior, y marcas de tiempo por
  palabra: cada segmento lleva la confianza media de sus palabras y cada palabra la suya.
- **Síntesis:** Piper, una voz por idioma con licencia libre (CC0 o CC BY 4.0), cargadas al arrancar.
  Salida WAV u Ogg/Opus (unas diez veces más pequeño).
- **Validación por contenido:** la firma de los primeros bytes decide el contenedor (WAV, Ogg, WebM o M4A);
  FFmpeg (PyAV, que ya trae faster-whisper) lo abre forzando ese formato, sin autodetección, y solo acepta una
  pista de audio con un códec de una lista. La decodificación se corta al pasar de la duración máxima.
- **Nada en disco:** el audio se decodifica en memoria (PyAV lee de un `BytesIO`), Whisper recibe un array y
  Piper devuelve PCM. El sistema de archivos del contenedor es de solo lectura (con `/tmp` en tmpfs). En los
  registros solo quedan idioma, tamaños, duración, formato y tiempos; un error inesperado se registra solo con
  el tipo de la excepción.
- **Modelos al construir:** `descargar.py` (solo biblioteca estándar) baja cada archivo de una revisión fijada
  de Hugging Face y comprueba su SHA-256 contra `modelos.json`; si no coincide, la construcción falla.
- **Un trabajo pesado a la vez** (`VOZ_CONCURRENCIA`); las peticiones esperan turno hasta
  `VOZ_ESPERA_TURNO_SEGUNDOS` y después reciben `503 voz_ocupada`.

## Alternativas descartadas

- **FastAPI/Starlette:** útiles con muchos clientes o con OpenAPI público; aquí añaden ~10 paquetes para tres
  rutas internas.
- **Descargar los modelos al arrancar:** obligaría a dar salida a internet al contenedor y a confiar en lo
  que haya en ese momento en el repositorio de modelos.
- **ffprobe del sistema:** PyAV ya trae las bibliotecas de FFmpeg; instalar el paquete de Debian añadiría
  ~100 MB y otro FFmpeg con sus propias versiones.
- **Piper como proceso aparte por petición** (`python -m piper`): ~1,5 s más por frase al cargar el modelo.

## Consecuencias

- La imagen pesa ~1,3 GB (≈740 MB de modelos y ≈470 MB de dependencias: CTranslate2, ONNX Runtime, PyAV).
- Cambiar de modelo o de voz es reconstruir la imagen (y apuntar la huella en `modelos.json`).
- **Licencias:** faster-whisper, CTranslate2, PyAV y ONNX Runtime son MIT/BSD, pero `piper-tts` es
  **GPL-3.0-or-later** y el servicio lo importa. Mientras LTECH no se distribuya no obliga a nada; si algún
  día se distribuye la imagen de voz, el servicio `voz/` tendría que publicarse bajo GPL o cambiar de motor de
  síntesis. El resto de LTECH solo le habla por HTTP, como a un programa aparte.
- Whisper tiende a «corregir» lo que oye hacia frases bien formadas: la transcripción no sirve sola para
  detectar errores de gramática del alumno, y las confianzas por palabra son una pista, no una nota.
- Los navegadores graban WebM/Opus sin duración en la cabecera: por eso la duración se mide al decodificar.
