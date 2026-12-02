# voz/

Servicio Python 3.12 con uv: transcripción con faster-whisper y síntesis con Piper. Contrato y configuración en
`README.md`; decisiones en `docs/decisiones/0011-servicio-de-voz.md`.

## Mapa

| Archivo | Qué hace |
|---|---|
| `src/voz/servidor.py` | HTTP con `http.server`: rutas, lectura del cuerpo con límites, turnos, errores JSON, registro |
| `src/voz/audio.py` | Firma del contenedor, decodificación en memoria con PyAV (16 kHz mono) y codificación WAV/Ogg |
| `src/voz/transcripcion.py` | Interfaz `Transcriptor` y `TranscriptorWhisper` |
| `src/voz/sintesis.py` | Interfaz `Sintetizador` y `SintetizadorPiper` |
| `src/voz/config.py` | Variables `VOZ_*`, validadas al arrancar |
| `src/voz/descargar.py`, `modelos.json` | Descarga de los modelos al construir la imagen, con SHA-256 |

## Reglas

- Solo lo llama la API, por la red interna de Docker (`interna`): sin puerto publicado ni salida a internet en
  funcionamiento. Los modelos se descargan al construir la imagen; nada se descarga al arrancar.
- El audio y el texto son datos personales: solo en memoria (nada en disco) y nunca en los registros ni en
  los mensajes de error. En el registro: idioma, tamaños, duración, formato y tiempos. Un fallo inesperado se
  registra solo con el tipo de la excepción.
- El tipo del audio lo decide su contenido (`audio.py`), no la extensión ni `Content-Type`.
- Un modelo o voz nuevos van a `modelos.json` con su revisión fijada y su SHA-256; una voz, con licencia
  compatible (anótala en `README.md`).
- Si cambia una ruta o su respuesta, se cambia `README.md` en la misma PR.

## Comandos

- `uv sync`, `uv run ruff check .`, `uv run ruff format --check .`, `uv run pytest` (con motores falsos; es lo
  que corre `node scripts/ci.mjs voz`).
- `uv run pytest -m modelos -s`: ida y vuelta con los modelos de verdad (necesita `VOZ_MODELOS`, o dentro de la
  imagen `--target pruebas`). Córrela si tocas `audio.py`, `transcripcion.py`, `sintesis.py` o los modelos.
- Python fijado en 3.12 (`.python-version`); las dependencias, en `uv.lock` (`uv lock` para cambiarlas).
