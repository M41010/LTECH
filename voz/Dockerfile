# Servicio de voz. Los modelos se descargan AQUÍ, al construir: en funcionamiento el contenedor está solo en
# la red interna, sin salida a internet.
#   docker build -t ltech-voz voz                                   (o docker compose --profile voz build)
#   docker build --target pruebas -t ltech-voz-pruebas voz && docker run --rm --network none ltech-voz-pruebas
#
# Imágenes fijadas por su huella: un cambio en el registro no entra sin pasar por aquí.
FROM ghcr.io/astral-sh/uv:0.13.9@sha256:d3b601f0c7b118bc1753febf7c41cc80981df678445e0254284eecf84db79a7d AS uv
FROM python:3.12.16-slim@sha256:5e2bdb1b0d542d5039cffb8181c65930093949194a65c365dfb1b0fe13a4fa5b AS base
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

# ---- Modelos: solo la biblioteca estándar; cada archivo se comprueba con su SHA-256 (modelos.json) ----
FROM base AS modelos
# small (por defecto) o base (más rápido, acierta menos). Debe estar en modelos.json.
ARG VOZ_MODELO_WHISPER=small
COPY src/voz/descargar.py src/voz/modelos.json /descarga/
RUN python /descarga/descargar.py --destino /modelos --whisper "${VOZ_MODELO_WHISPER}"

# ---- Dependencias: uv instala exactamente lo de uv.lock (con sus huellas) ----
FROM base AS dependencias
ENV UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=1 \
    UV_PYTHON_DOWNLOADS=never
WORKDIR /app
COPY --from=uv /uv /usr/local/bin/uv
# Primero las dependencias: un cambio en el código no las vuelve a instalar.
COPY pyproject.toml uv.lock .python-version README.md ./
RUN uv sync --frozen --no-dev --no-install-project
COPY src ./src
RUN uv sync --frozen --no-dev --no-editable

# Las mismas más pytest, para la prueba de ida y vuelta.
FROM dependencias AS dependencias-pruebas
RUN uv sync --frozen --no-editable

# ---- Lo común de la imagen final y la de pruebas ----
FROM base AS ejecucion
ARG VOZ_MODELO_WHISPER=small
# Todo es de root y de solo lectura para el proceso, que corre como voz (uid 1000).
RUN useradd --uid 1000 --no-create-home --shell /usr/sbin/nologin voz
WORKDIR /app
COPY --from=modelos /modelos /modelos
ENV PATH="/app/.venv/bin:${PATH}" \
    VOZ_MODELOS=/modelos \
    VOZ_MODELO_WHISPER=${VOZ_MODELO_WHISPER} \
    HF_HUB_OFFLINE=1 \
    HOME=/tmp
EXPOSE 8000

# ---- Pruebas con los modelos de verdad (no va a producción) ----
FROM ejecucion AS pruebas
COPY --from=dependencias-pruebas /app/.venv /app/.venv
COPY pyproject.toml ./
COPY tests ./tests
USER voz
CMD ["python", "-m", "pytest", "-m", "modelos", "-s", "-q", "-p", "no:cacheprovider"]

# ---- Producción (el objetivo por defecto: la última etapa) ----
FROM ejecucion AS produccion
COPY --from=dependencias /app/.venv /app/.venv
USER voz
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=4 \
    CMD ["python", "-c", "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/salud', timeout=4)"]
CMD ["python", "-m", "voz.servidor"]
