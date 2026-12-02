"""Validación, decodificación y codificación de audio, todo en memoria (nada se escribe en disco).

El tipo real del archivo se decide por su contenido, no por la extensión ni por ``Content-Type``:

1. Los primeros bytes (la «firma») dicen qué contenedor es. Solo se aceptan WAV, Ogg, WebM/Matroska y
   MP4/M4A; cualquier otra cosa se rechaza antes de llegar a FFmpeg.
2. FFmpeg (PyAV, que ya trae faster-whisper) abre el audio **forzando ese contenedor**, sin dejar que
   pruebe otros formatos: así no se expone el resto de sus decodificadores a una entrada maliciosa.
3. Debe haber exactamente una pista de audio, con un códec de la lista, y ninguna de vídeo.
4. Se decodifica a 16 kHz mono (lo que espera Whisper) y se corta en cuanto pasa de la duración máxima:
   un archivo pequeño muy comprimido no puede llenar la memoria.
"""

from __future__ import annotations

import io
import wave
from dataclasses import dataclass

import av
import av.logging
import numpy as np

from .errores import ErrorVoz

FRECUENCIA_WHISPER = 16000

# Firma → (nombre que se muestra, demuxer de FFmpeg que se fuerza).
CONTENEDORES = {
    "wav": "wav",
    "ogg": "ogg",
    "webm": "matroska",
    "m4a": "mp4",
}

CODECS_PERMITIDOS = frozenset(
    {
        "opus",
        "vorbis",
        "flac",
        "aac",
        "alac",
        "pcm_s16le",
        "pcm_s24le",
        "pcm_s32le",
        "pcm_f32le",
        "pcm_u8",
    }
)

# FFmpeg solo escribe errores graves en el registro, y nunca el contenido del audio.
av.logging.set_level(av.logging.ERROR)


def _no_valido(detalle: str = "") -> ErrorVoz:
    return ErrorVoz(
        415,
        "audio_no_valido",
        "El audio no se puede leer. Envíalo en WebM/Opus, Ogg, WAV o M4A" + (f" ({detalle})." if detalle else "."),
    )


def detectar_contenedor(datos: bytes) -> str:
    """Contenedor según la firma de los primeros bytes: ``wav``, ``ogg``, ``webm`` o ``m4a``."""
    if len(datos) >= 12 and datos[:4] == b"RIFF" and datos[8:12] == b"WAVE":
        return "wav"
    if datos[:4] == b"OggS":
        return "ogg"
    if datos[:4] == b"\x1a\x45\xdf\xa3":
        return "webm"
    if len(datos) >= 12 and datos[4:8] == b"ftyp":
        return "m4a"
    raise _no_valido()


@dataclass(frozen=True)
class AudioDecodificado:
    """Muestras float32 en [-1, 1], mono, a 16 kHz."""

    muestras: np.ndarray
    contenedor: str
    codec: str

    @property
    def duracion_segundos(self) -> float:
        return len(self.muestras) / FRECUENCIA_WHISPER


def decodificar(datos: bytes, max_segundos: float) -> AudioDecodificado:
    """Valida y decodifica el audio. Lanza ``ErrorVoz`` si no es válido, está vacío o es demasiado largo."""
    if not datos:
        raise ErrorVoz(400, "audio_vacio", "No ha llegado ningún audio. Graba algo e inténtalo otra vez.")
    contenedor = detectar_contenedor(datos)
    limite = int(max_segundos * FRECUENCIA_WHISPER)
    partes: list[np.ndarray] = []
    total = 0
    try:
        with av.open(io.BytesIO(datos), mode="r", format=CONTENEDORES[contenedor]) as entrada:
            if entrada.streams.video:
                raise _no_valido("trae vídeo")
            if len(entrada.streams.audio) != 1:
                raise _no_valido("debe tener una sola pista de audio")
            pista = entrada.streams.audio[0]
            codec = pista.codec_context.name
            if codec not in CODECS_PERMITIDOS:
                raise _no_valido(f"códec {codec} no admitido")
            remuestreador = av.AudioResampler(format="flt", layout="mono", rate=FRECUENCIA_WHISPER)
            for cuadro in entrada.decode(pista):
                for salida in remuestreador.resample(cuadro):
                    bloque = salida.to_ndarray().reshape(-1)
                    total += len(bloque)
                    if total > limite:
                        raise ErrorVoz(
                            413,
                            "audio_demasiado_largo",
                            f"El audio dura más de {max_segundos:g} segundos. Divídelo en partes más cortas.",
                        )
                    partes.append(bloque)
            for salida in remuestreador.resample(None):
                partes.append(salida.to_ndarray().reshape(-1))
    except ErrorVoz:
        raise
    except (av.FFmpegError, ValueError, IndexError, EOFError) as e:
        raise _no_valido() from e
    muestras = np.concatenate(partes).astype(np.float32, copy=False) if partes else np.zeros(0, np.float32)
    if len(muestras) > limite:
        muestras = muestras[:limite]
    if len(muestras) < FRECUENCIA_WHISPER // 10:
        raise ErrorVoz(400, "audio_vacio", "El audio está vacío o es demasiado corto. Graba algo e inténtalo otra vez.")
    return AudioDecodificado(muestras=muestras, contenedor=contenedor, codec=codec)


def a_wav(pcm: bytes, frecuencia: int) -> bytes:
    """PCM de 16 bits mono → WAV."""
    salida = io.BytesIO()
    with wave.open(salida, "wb") as archivo:
        archivo.setnchannels(1)
        archivo.setsampwidth(2)
        archivo.setframerate(frecuencia)
        archivo.writeframes(pcm)
    return salida.getvalue()


def a_ogg_opus(pcm: bytes, frecuencia: int) -> bytes:
    """PCM de 16 bits mono → Ogg/Opus a 48 kHz (unas diez veces más pequeño que el WAV)."""
    muestras = np.frombuffer(pcm, dtype=np.int16).reshape(1, -1)
    salida = io.BytesIO()
    with av.open(salida, mode="w", format="ogg") as contenedor:
        pista = contenedor.add_stream("libopus", rate=48000, layout="mono")
        pista.bit_rate = 32000
        remuestreador = av.AudioResampler(format="s16", layout="mono", rate=48000)
        cuadro = av.AudioFrame.from_ndarray(muestras, format="s16", layout="mono")
        cuadro.sample_rate = frecuencia
        for remuestreado in [*remuestreador.resample(cuadro), *remuestreador.resample(None)]:
            for paquete in pista.encode(remuestreado):
                contenedor.mux(paquete)
        for paquete in pista.encode(None):
            contenedor.mux(paquete)
    return salida.getvalue()
