"""Servidor HTTP del servicio de voz. Solo lo llama la API, por la red interna de Docker.

- ``GET /salud``: estado, modelo de Whisper, voces y límites.
- ``POST /transcribir?idioma=en``: el audio en el cuerpo (WebM/Opus, Ogg, WAV o M4A) → texto con segmentos,
  palabras y confianzas.
- ``POST /sintetizar``: ``{ "texto", "idioma", "voz"?, "formato"? }`` → audio WAV u Ogg/Opus.

Usa la biblioteca estándar (``http.server``), como el servicio de análisis de ATIAS: el cliente es uno
solo y conocido, y no hace falta un framework (ADR 0011). El audio y el texto no se escriben en disco ni
en los registros: solo el idioma, los tamaños, la duración y los tiempos.
"""

from __future__ import annotations

import json
import logging
import signal
import threading
import time
import unicodedata
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from .audio import a_ogg_opus, a_wav, decodificar
from .config import IDIOMAS, Configuracion
from .errores import ErrorVoz
from .sintesis import Sintetizador
from .transcripcion import Transcriptor

registro = logging.getLogger("voz")

MAX_BYTES_JSON = 64 * 1024
# Lo que se lee y se tira de un cuerpo que no se usa: pasa del límite o la petición se rechaza antes (ver
# _descartar_cuerpo).
MAX_BYTES_DESCARTE = 16 * 1024 * 1024
TIPOS_AUDIO = frozenset(
    {
        "audio/webm",
        "audio/ogg",
        "audio/opus",
        "audio/wav",
        "audio/x-wav",
        "audio/wave",
        "audio/vnd.wave",
        "audio/mp4",
        "audio/m4a",
        "audio/x-m4a",
        "application/octet-stream",
    }
)
FORMATOS_SALIDA = {"wav": "audio/wav", "ogg": "audio/ogg"}
CAMPOS_SINTESIS = frozenset({"texto", "idioma", "voz", "formato"})


def _tipo(cabecera: str | None) -> str:
    """``audio/webm;codecs=opus`` → ``audio/webm``."""
    return (cabecera or "").split(";", 1)[0].strip().lower()


def _idioma(valor: object) -> str:
    if not isinstance(valor, str) or valor not in IDIOMAS:
        raise ErrorVoz(400, "idioma_no_valido", f"El idioma debe ser uno de estos: {', '.join(IDIOMAS)}.")
    return valor


def limpiar_texto(valor: object, maximo: int) -> str:
    """Texto para sintetizar: sin caracteres de control y con los saltos de línea como espacios."""
    if not isinstance(valor, str):
        raise ErrorVoz(400, "texto_no_valido", "Falta el texto que hay que leer en voz alta.")
    if any(unicodedata.category(c) == "Cc" and c not in "\n\r\t" for c in valor):
        raise ErrorVoz(400, "texto_no_valido", "El texto tiene caracteres de control. Quítalos e inténtalo otra vez.")
    texto = " ".join(valor.split())
    if not texto:
        raise ErrorVoz(400, "texto_vacio", "El texto está vacío. Escribe algo para leerlo en voz alta.")
    if len(texto) > maximo:
        raise ErrorVoz(
            413, "texto_demasiado_largo", f"El texto pasa de {maximo} caracteres. Divídelo en partes más cortas."
        )
    return texto


class ServidorVoz(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(
        self,
        direccion: tuple[str, int],
        config: Configuracion,
        transcriptor: Transcriptor,
        sintetizador: Sintetizador,
    ) -> None:
        super().__init__(direccion, Manejador)
        self.config = config
        self.transcriptor = transcriptor
        self.sintetizador = sintetizador
        # Transcribir y sintetizar ocupan la CPU entera: como mucho `concurrencia` a la vez.
        self.turno = threading.BoundedSemaphore(config.concurrencia)


class Manejador(BaseHTTPRequestHandler):
    server: ServidorVoz
    server_version = "ltech-voz"
    sys_version = ""
    # Segundos sin recibir nada antes de cerrar la conexión (un cliente lento no retiene un hilo).
    timeout = 30

    # ---- Enrutado ----

    def do_GET(self) -> None:  # noqa: N802 - nombre impuesto por http.server
        self._atender({"/salud": self._salud}, ("/transcribir", "/sintetizar"))

    def do_POST(self) -> None:  # noqa: N802
        self._atender({"/transcribir": self._transcribir, "/sintetizar": self._sintetizar}, ("/salud",))

    def do_PUT(self) -> None:  # noqa: N802
        self._atender({}, ("/salud", "/transcribir", "/sintetizar"))

    do_DELETE = do_PATCH = do_HEAD = do_OPTIONS = do_PUT  # noqa: N815

    def _atender(self, rutas: dict, otras: tuple[str, ...]) -> None:
        inicio = time.perf_counter()
        self._datos: dict[str, object] = {}
        self._estado = 500
        self._pendiente: bytes | None = None
        self._cuerpo_leido = False
        ruta = urlsplit(self.path).path
        try:
            if ruta in rutas:
                rutas[ruta]()
            elif ruta in otras:
                raise ErrorVoz(405, "metodo_no_permitido", f"{self.command} no está permitido en {ruta}.")
            else:
                raise ErrorVoz(404, "no_encontrado", "Esa ruta no existe en el servicio de voz.")
        except ErrorVoz as e:
            self._json(e.estado, e.cuerpo())
        except Exception as e:  # noqa: BLE001 - cualquier fallo inesperado es un 500 sin detalles
            # Solo el tipo: el mensaje de una excepción podría llevar parte del texto o del audio.
            registro.error("Error interno en %s %s: %s", self.command, ruta, type(e).__name__)
            interno = ErrorVoz(500, "error_interno", "Ha fallado el servicio de voz. Inténtalo otra vez.")
            self._json(500, interno.cuerpo())
        finally:
            if not self._cuerpo_leido:
                self._descartar_cuerpo()
            # El registro se escribe antes de enviar la respuesta: cuando el cliente la recibe, la línea ya está
            # escrita (las pruebas lo dan por hecho). La duración, por tanto, no incluye el envío por la red.
            extra = " ".join(f"{k}={v}" for k, v in self._datos.items())
            registro.info(
                "%s %s %d %.0fms %s", self.command, ruta, self._estado, (time.perf_counter() - inicio) * 1000, extra
            )
            self._enviar()

    # ---- Rutas ----

    def _salud(self) -> None:
        config = self.server.config
        self._json(
            200,
            {
                "estado": "ok",
                "modeloWhisper": self.server.transcriptor.nombre_modelo,
                "voces": self.server.sintetizador.voces(),
                "vocesPorDefecto": config.voces,
                "limites": {
                    "maxBytesAudio": config.max_bytes_audio,
                    "maxSegundosAudio": config.max_segundos_audio,
                    "maxCaracteresTexto": config.max_caracteres_texto,
                },
            },
        )

    def _transcribir(self) -> None:
        config = self.server.config
        consulta = parse_qs(urlsplit(self.path).query)
        idioma = _idioma((consulta.get("idioma") or [None])[0])
        self._datos["idioma"] = idioma
        if _tipo(self.headers.get("Content-Type")) not in TIPOS_AUDIO:
            raise ErrorVoz(
                415, "tipo_no_admitido", "Envía el audio en el cuerpo con un Content-Type de audio (p. ej. audio/webm)."
            )
        datos = self._leer_cuerpo(config.max_bytes_audio, "audio_demasiado_grande", "El audio")
        self._datos["bytes"] = len(datos)
        with self._turno():
            audio = decodificar(datos, config.max_segundos_audio)
            del datos
            self._datos.update(formato=audio.contenedor, codec=audio.codec, duracion=f"{audio.duracion_segundos:.1f}s")
            inicio = time.perf_counter()
            resultado = self.server.transcriptor.transcribir(audio.muestras, idioma)
            self._datos["transcripcion"] = f"{(time.perf_counter() - inicio) * 1000:.0f}ms"
        self._datos["segmentos"] = len(resultado.segmentos)
        self._json(200, resultado.a_json(idioma, audio.duracion_segundos))

    def _sintetizar(self) -> None:
        config = self.server.config
        if _tipo(self.headers.get("Content-Type")) != "application/json":
            raise ErrorVoz(415, "tipo_no_admitido", "Envía un JSON con Content-Type: application/json.")
        cuerpo = self._leer_cuerpo(MAX_BYTES_JSON, "texto_demasiado_largo", "El JSON")
        try:
            peticion = json.loads(cuerpo)
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ErrorVoz(400, "json_no_valido", "El cuerpo no es un JSON válido.") from None
        if not isinstance(peticion, dict):
            raise ErrorVoz(400, "json_no_valido", "El cuerpo debe ser un objeto JSON.")
        sobrantes = sorted(set(peticion) - CAMPOS_SINTESIS)
        if sobrantes:
            raise ErrorVoz(400, "json_no_valido", f"Campos no admitidos: {', '.join(sobrantes)}.")
        idioma = _idioma(peticion.get("idioma"))
        texto = limpiar_texto(peticion.get("texto"), config.max_caracteres_texto)
        voz = peticion.get("voz")
        disponibles = self.server.sintetizador.voces().get(idioma, [])
        if voz is None:
            voz = config.voces[idioma]
        elif not isinstance(voz, str) or voz not in disponibles:
            raise ErrorVoz(400, "voz_no_valida", f"Esa voz no existe para «{idioma}». Voces: {', '.join(disponibles)}.")
        formato = peticion.get("formato", "wav")
        if formato not in FORMATOS_SALIDA:
            raise ErrorVoz(400, "formato_no_valido", "El formato debe ser «wav» u «ogg».")
        self._datos.update(idioma=idioma, voz=voz, caracteres=len(texto), formato=formato)
        with self._turno():
            inicio = time.perf_counter()
            audio = self.server.sintetizador.sintetizar(texto, voz)
            salida = a_wav(audio.pcm, audio.frecuencia) if formato == "wav" else a_ogg_opus(audio.pcm, audio.frecuencia)
            self._datos["sintesis"] = f"{(time.perf_counter() - inicio) * 1000:.0f}ms"
        self._datos.update(duracion=f"{audio.duracion_segundos:.1f}s", bytes=len(salida))
        self._responder(
            200,
            salida,
            FORMATOS_SALIDA[formato],
            {
                "X-Duracion-Segundos": f"{audio.duracion_segundos:.2f}",
                "X-Voz": voz,
            },
        )

    # ---- Utilidades ----

    def _leer_cuerpo(self, maximo: int, codigo_grande: str, que: str) -> bytes:
        if self.headers.get("Transfer-Encoding"):
            raise ErrorVoz(411, "falta_longitud", "Envía el cuerpo entero con Content-Length (sin chunked).")
        cabecera = self.headers.get("Content-Length")
        if cabecera is None:
            raise ErrorVoz(411, "falta_longitud", "Falta la cabecera Content-Length.")
        if not cabecera.isdigit():
            raise ErrorVoz(400, "longitud_no_valida", "La cabecera Content-Length no es válida.")
        longitud = int(cabecera)
        if longitud > maximo:
            # El 413 sale tras _descartar_cuerpo (al final de _atender): si no pasa mucho del límite, se lee y se tira.
            raise ErrorVoz(413, codigo_grande, f"{que} pasa de {maximo // 1024} KB. Envía algo más corto.")
        self._cuerpo_leido = True
        datos = self.rfile.read(longitud)
        if len(datos) != longitud:
            raise ErrorVoz(400, "cuerpo_incompleto", "El cuerpo ha llegado incompleto. Inténtalo otra vez.")
        return datos

    def _descartar_cuerpo(self) -> None:
        """Lee y tira (en bloques, sin guardarlo) el cuerpo de una petición que se responde sin usarlo.

        Si el servidor cierra la conexión con datos sin leer, el sistema manda un RST en vez de un cierre normal, y
        el cliente puede perder la respuesta (un 400 o un 415) y ver una conexión cortada; en Windows pasa a menudo.
        Un cuerpo sin Content-Length válido o demasiado grande no se lee: se responde y se corta.
        """
        self._cuerpo_leido = True
        cabecera = self.headers.get("Content-Length")
        if cabecera is None and not self.headers.get("Transfer-Encoding"):
            return  # no hay cuerpo
        if cabecera is None or not cabecera.isdigit() or int(cabecera) > MAX_BYTES_DESCARTE:
            self.close_connection = True
            return
        pendiente = int(cabecera)
        try:
            while pendiente > 0 and (bloque := self.rfile.read(min(pendiente, 64 * 1024))):
                pendiente -= len(bloque)
        except OSError:
            self.close_connection = True

    def _turno(self) -> _Turno:
        return _Turno(self.server.turno, self.server.config.espera_turno_segundos)

    def _json(self, estado: int, cuerpo: dict) -> None:
        datos = json.dumps(cuerpo, ensure_ascii=False).encode("utf-8")
        self._responder(estado, datos, "application/json; charset=utf-8")

    def _responder(self, estado: int, datos: bytes, tipo: str, cabeceras: dict[str, str] | None = None) -> None:
        """Prepara la respuesta: las cabeceras quedan en el búfer de http.server y nada sale hasta ``_enviar``."""
        self._estado = estado
        self.send_response(estado)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(datos)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for nombre, valor in (cabeceras or {}).items():
            self.send_header(nombre, valor)
        self._pendiente = b"" if self.command == "HEAD" else datos

    def _enviar(self) -> None:
        """Envía la respuesta preparada por ``_responder`` (si la hay)."""
        if self._pendiente is None:
            return
        datos, self._pendiente = self._pendiente, None
        self.end_headers()
        if datos:
            self.wfile.write(datos)

    def send_error(self, code: int, message: str | None = None, explain: str | None = None) -> None:
        """Errores del propio http.server (línea de petición mal formada, cabeceras enormes…) también en JSON."""
        self.close_connection = True
        mensaje = HTTPStatus(code).phrase if code in HTTPStatus._value2member_map_ else "Error"
        try:
            self._json(code, ErrorVoz(code, "peticion_no_valida", f"Petición HTTP no válida ({mensaje}).").cuerpo())
            self._enviar()
        except OSError:
            pass

    def log_message(self, format: str, *args: object) -> None:
        """El registro de cada petición lo escribe ``_atender``; aquí no se repite (ni la ruta con su consulta)."""


class _Turno:
    """Espera un hueco libre para un trabajo pesado; si no llega a tiempo, 503."""

    def __init__(self, semaforo: threading.BoundedSemaphore, espera: float) -> None:
        self._semaforo = semaforo
        self._espera = espera

    def __enter__(self) -> None:
        if not self._semaforo.acquire(timeout=self._espera):
            raise ErrorVoz(503, "voz_ocupada", "El servicio de voz está ocupado. Inténtalo dentro de un momento.")

    def __exit__(self, *_: object) -> None:
        self._semaforo.release()


def crear_servidor(
    config: Configuracion,
    transcriptor: Transcriptor,
    sintetizador: Sintetizador,
    # Todas las interfaces del contenedor, que solo está en la red interna y no publica puertos.
    host: str = "0.0.0.0",  # noqa: S104
) -> ServidorVoz:
    return ServidorVoz((host, config.puerto), config, transcriptor, sintetizador)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    # faster-whisper apunta en INFO la duración de cada audio: ya lo hace la línea de cada petición.
    logging.getLogger("faster_whisper").setLevel(logging.WARNING)
    config = Configuracion.desde_entorno()

    from .sintesis import SintetizadorPiper
    from .transcripcion import TranscriptorWhisper

    inicio = time.perf_counter()
    transcriptor = TranscriptorWhisper(config.carpeta_whisper, hilos=config.hilos, haz=config.haz)
    sintetizador = SintetizadorPiper(config.carpeta_piper, config.voces)
    registro.info("Modelos cargados en %.1f s (Whisper %s)", time.perf_counter() - inicio, config.modelo_whisper)
    servidor = crear_servidor(config, transcriptor, sintetizador)

    def parar(*_: object) -> None:
        # shutdown() se bloquea si se llama desde el hilo que atiende: va en otro hilo.
        threading.Thread(target=servidor.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, parar)
    signal.signal(signal.SIGINT, parar)
    registro.info("Voz escuchando en el puerto %d", servidor.server_address[1])
    servidor.serve_forever()
    servidor.server_close()


if __name__ == "__main__":
    main()
