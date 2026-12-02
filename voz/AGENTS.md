# voz/ (fase 2, todavía sin código)

Servicio Python 3.12 con uv: reconocimiento de voz con faster-whisper y síntesis con Piper (o similar).

- Solo lo llama la API, por la red interna de Docker (`interna`): sin puerto publicado ni salida a internet en
  funcionamiento (los modelos se descargan al construir la imagen).
- El audio es un dato personal: no se guarda en disco más allá de la petición y no se escribe en los registros.
- `uv sync`, `uv run pytest`, `uv run ruff check .`. Python fijado en 3.12 (`.python-version`).
