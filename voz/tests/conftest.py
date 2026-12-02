"""Servidor de pruebas con motores falsos: la CI no descarga ningún modelo."""

from __future__ import annotations

import http.client
import io
import json
import math
import threading
import wave
from collections.abc import Iterator
from dataclasses import dataclass, field

import numpy as np
import pytest

from voz.config import Configuracion
from voz.servidor import crear_servidor
from voz.sintesis import AudioSintetizado
from voz.transcripcion import Palabra, Segmento, Transcripcion

# Lo que «dice» el transcriptor falso: si aparece en los registros, se ha filtrado un dato personal.
TEXTO_SECRETO = "mi contraseña es pepino"


def wav_tono(segundos: float, frecuencia: int = 16000, tono: float = 440.0) -> bytes:
    """WAV PCM de 16 bits mono con un tono (la prueba no necesita voz de verdad)."""
    n = int(segundos * frecuencia)
    t = np.arange(n) / frecuencia
    muestras = (0.3 * np.sin(2 * math.pi * tono * t) * 32767).astype("<i2")
    salida = io.BytesIO()
    with wave.open(salida, "wb") as archivo:
        archivo.setnchannels(1)
        archivo.setsampwidth(2)
        archivo.setframerate(frecuencia)
        archivo.writeframes(muestras.tobytes())
    return salida.getvalue()


@dataclass
class TranscriptorFalso:
    nombre_modelo: str = "falso"
    llamadas: list[tuple[int, str]] = field(default_factory=list)
    # Se marca al empezar a transcribir (con el turno ya cogido); con `espera`, no termina hasta que la marquen.
    dentro: threading.Event = field(default_factory=threading.Event)
    espera: threading.Event | None = None
    fallar: bool = False

    def transcribir(self, muestras: np.ndarray, idioma: str) -> Transcripcion:
        self.llamadas.append((len(muestras), idioma))
        self.dentro.set()
        if self.espera is not None:
            self.espera.wait()
        if self.fallar:
            raise RuntimeError(TEXTO_SECRETO)
        palabras = (Palabra(0.0, 0.5, "mi", 0.91), Palabra(0.5, 1.0, "contraseña", 0.42))
        return Transcripcion(
            texto=TEXTO_SECRETO,
            segmentos=(Segmento(0.0, 1.234, TEXTO_SECRETO, 0.6654, palabras),),
        )


@dataclass
class SintetizadorFalso:
    textos: list[tuple[str, str]] = field(default_factory=list)

    def voces(self) -> dict[str, list[str]]:
        return {
            "en": ["en_GB-alba-medium", "en_US-otra-medium"],
            "it": ["it_IT-paola-medium"],
            "fr": ["fr_FR-siwis-medium"],
            "de": ["de_DE-thorsten-medium"],
        }

    def sintetizar(self, texto: str, voz: str) -> AudioSintetizado:
        self.textos.append((texto, voz))
        # Medio segundo de un tono a 22 050 Hz, como Piper.
        t = np.arange(11025) / 22050
        pcm = (0.3 * np.sin(2 * math.pi * 330 * t) * 32767).astype("<i2").tobytes()
        return AudioSintetizado(pcm=pcm, frecuencia=22050)


@dataclass
class Respuesta:
    estado: int
    cabeceras: dict[str, str]
    cuerpo: bytes

    def json(self) -> dict:
        assert self.cabeceras["content-type"].startswith("application/json")
        return json.loads(self.cuerpo)


@dataclass
class Cliente:
    puerto: int
    transcriptor: TranscriptorFalso
    sintetizador: SintetizadorFalso

    def pedir(self, metodo: str, ruta: str, cuerpo: bytes | None = None, cabeceras: dict | None = None) -> Respuesta:
        conexion = http.client.HTTPConnection("127.0.0.1", self.puerto, timeout=10)
        try:
            conexion.request(metodo, ruta, body=cuerpo, headers=cabeceras or {})
            r = conexion.getresponse()
            return Respuesta(r.status, {k.lower(): v for k, v in r.getheaders()}, r.read())
        finally:
            conexion.close()

    def transcribir(self, audio: bytes, idioma: str = "en", tipo: str = "audio/wav") -> Respuesta:
        return self.pedir("POST", f"/transcribir?idioma={idioma}", audio, {"Content-Type": tipo})

    def sintetizar(self, cuerpo: object) -> Respuesta:
        datos = cuerpo if isinstance(cuerpo, bytes) else json.dumps(cuerpo).encode()
        return self.pedir("POST", "/sintetizar", datos, {"Content-Type": "application/json"})


def config_pruebas(**cambios: object) -> Configuracion:
    base = {
        "puerto": 0,
        "max_bytes_audio": 1024 * 1024,
        "max_segundos_audio": 5,
        "max_caracteres_texto": 200,
        "espera_turno_segundos": 1,
    }
    return Configuracion(**{**base, **cambios})


@pytest.fixture
def arrancar() -> Iterator:
    servidores = []

    def _arrancar(**cambios: object) -> Cliente:
        transcriptor, sintetizador = TranscriptorFalso(), SintetizadorFalso()
        servidor = crear_servidor(config_pruebas(**cambios), transcriptor, sintetizador, host="127.0.0.1")
        # Con el intervalo por defecto (0,5 s), cada shutdown() del final esperaría medio segundo.
        threading.Thread(target=servidor.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
        servidores.append(servidor)
        return Cliente(servidor.server_address[1], transcriptor, sintetizador)

    yield _arrancar
    for servidor in servidores:
        servidor.shutdown()
        servidor.server_close()


@pytest.fixture
def cliente(arrancar) -> Cliente:
    return arrancar()
