# voz/

Servicio de voz de LTECH (fase 2): transcripción con [faster-whisper](https://github.com/SYSTRAN/faster-whisper)
y síntesis con [Piper](https://github.com/OHF-Voice/piper1-gpl). Solo lo llama la API, por la red interna de
Docker. Decisiones: [ADR 0010](../docs/decisiones/0010-servicio-de-voz.md).

## Arrancar

```sh
docker compose --profile voz up --build      # desde la raíz; construye la imagen con los modelos dentro
```

No publica puerto: la API lo alcanza en `http://voz:8000` (`VOZ_URL`). Variables en `.env.example`.

## Contrato HTTP

Los errores son JSON, como en la API: `{ "error": { "codigo": "…", "mensaje": "…" } }`, con el mensaje en
español para el usuario.

### `GET /salud`

`200 { estado: "ok", modeloWhisper, voces: { en: [...], … }, vocesPorDefecto: { en, it, fr, de }, limites: {
maxBytesAudio, maxSegundosAudio, maxCaracteresTexto } }`

### `POST /transcribir?idioma=en|it|fr|de`

Cuerpo: el audio tal cual, con `Content-Type` de audio (`audio/webm;codecs=opus`, `audio/ogg`, `audio/wav`,
`audio/mp4`…) y `Content-Length`. El tipo real lo decide el contenido: WebM/Matroska, Ogg, WAV o MP4/M4A, con
una sola pista de audio en Opus, Vorbis, FLAC, AAC, ALAC o PCM, y sin vídeo.

```ts
200 {
  texto: string;
  idioma: "en" | "it" | "fr" | "de";
  duracionSegundos: number;            // del audio recibido, antes de quitar los silencios
  segmentos: {
    inicio: number; fin: number;       // segundos
    texto: string;
    confianza: number;                 // 0–1: media de la confianza de sus palabras
    palabras: { inicio: number; fin: number; texto: string; confianza: number }[];
  }[];
}
```

### `POST /sintetizar`

`Content-Type: application/json`, `{ texto, idioma, voz?, formato? }`. `voz`: una de `/salud` para ese idioma
(por defecto, la de `VOZ_PIPER_<IDIOMA>`). `formato`: `wav` (por defecto) u `ogg` (Opus, ~10 veces más pequeño).
Los saltos de línea cuentan como espacios; no se admiten caracteres de control ni campos desconocidos.

`200` con el audio (`audio/wav` o `audio/ogg`) y las cabeceras `X-Duracion-Segundos` y `X-Voz`.

### Errores

| HTTP | `codigo` |
|---|---|
| 400 | `idioma_no_valido`, `audio_vacio`, `json_no_valido`, `texto_no_valido`, `texto_vacio`, `voz_no_valida`, `formato_no_valido`, `longitud_no_valida`, `cuerpo_incompleto`, `peticion_no_valida` |
| 404 / 405 | `no_encontrado`, `metodo_no_permitido` |
| 411 | `falta_longitud` (sin `Content-Length` o con `chunked`) |
| 413 | `audio_demasiado_grande`, `audio_demasiado_largo`, `texto_demasiado_largo` |
| 415 | `tipo_no_admitido` (cabecera), `audio_no_valido` (contenido) |
| 503 | `voz_ocupada` (no ha habido turno en `VOZ_ESPERA_TURNO_SEGUNDOS`) |
| 500 | `error_interno` (sin detalles) |

## Configuración

| Variable | Por defecto | Qué hace |
|---|---|---|
| `VOZ_MODELO_WHISPER` | `small` | Modelo de Whisper (también argumento de construcción: se descarga al construir). `small` o `base`. |
| `VOZ_HAZ` | `5` | Ancho de búsqueda de Whisper (1–10). |
| `VOZ_HILOS` | `0` | Hilos de CPU de CTranslate2 (0: automático). |
| `VOZ_MAX_MB_AUDIO` | `10` | Tamaño máximo del audio. |
| `VOZ_MAX_SEGUNDOS_AUDIO` | `120` | Duración máxima del audio. |
| `VOZ_MAX_CARACTERES` | `1000` | Longitud máxima del texto que se sintetiza. |
| `VOZ_CONCURRENCIA` | `1` | Transcripciones o síntesis a la vez. |
| `VOZ_ESPERA_TURNO_SEGUNDOS` | `30` | Cuánto espera una petición su turno antes del 503. |
| `VOZ_PIPER_EN`, `_IT`, `_FR`, `_DE` | ver abajo | Voz por defecto de cada idioma (debe estar en la imagen). |
| `VOZ_MODELOS` | `/modelos` | Carpeta de los modelos. |
| `VOZ_PUERTO` | `8000` | Puerto dentro del contenedor. |

## Modelos

Están en `src/voz/modelos.json`, con la revisión de Hugging Face fijada y la huella SHA-256 de cada archivo.
`descargar.py` los baja al construir la imagen y falla si una huella no coincide.

| Modelo | Licencia |
|---|---|
| Whisper `small` / `base` (Systran, CTranslate2) | MIT |
| `en_GB-alba-medium` | CC BY 4.0 |
| `it_IT-paola-medium` | CC0 |
| `fr_FR-siwis-medium` | CC BY 4.0 |
| `de_DE-thorsten-medium` | CC0 |

`piper-tts` es GPL-3.0-or-later (ver «Consecuencias» en el ADR 0010).

## Desarrollo y pruebas

```sh
uv sync
uv run ruff check . && uv run ruff format --check .
uv run pytest                      # con motores falsos: no hace falta ningún modelo (es lo que corre la CI)
```

Prueba de ida y vuelta con los modelos de verdad (Piper lee una frase en cada idioma, en WAV y en Ogg, y
Whisper la transcribe), marcada `modelos`:

```sh
# Dentro de la imagen, sin red y endurecida como en compose:
docker build --target pruebas -t ltech-voz-pruebas .
docker run --rm --network none --read-only --tmpfs /tmp --cap-drop ALL ltech-voz-pruebas

# O en local (~750 MB en voz/modelos/, que no va al repositorio):
uv run python -m voz.descargar --destino modelos
VOZ_MODELOS=modelos uv run pytest -m modelos -s
```

### Tiempos medidos (CPU, 4 núcleos, `small` int8, haz 5)

| Audio | Transcripción | Síntesis (Ogg) |
|---|---|---|
| 3–5 s | 1,9–2,5 s | 0,1–0,5 s |
| 14–16 s | ~2,4 s | ~1 s |
| 37–41 s | 5–6,5 s | ~3 s |

Hay un coste fijo de ~2 s por petición (ventana de 30 s de Whisper y alineado de palabras). Carga de los
modelos al arrancar: ~3 s. Memoria: ~0,85 GB en reposo y ~1,3 GB transcribiendo.
