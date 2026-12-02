"""Validación y decodificación del audio (con FFmpeg de verdad, sin modelos)."""

from __future__ import annotations

import io
import wave

import av
import numpy as np
import pytest

from voz.audio import FRECUENCIA_WHISPER, a_ogg_opus, a_wav, decodificar, detectar_contenedor
from voz.errores import ErrorVoz

from conftest import wav_tono


def codificar(formato: str, codec: str, segundos: float = 1.0, frecuencia: int = 48000, video: bool = False) -> bytes:
    """Audio de prueba en cualquier contenedor, como lo mandaría un navegador o un móvil."""
    n = int(segundos * frecuencia)
    muestras = (0.3 * np.sin(2 * np.pi * 440 * np.arange(n) / frecuencia) * 32767).astype(np.int16).reshape(1, -1)
    salida = io.BytesIO()
    with av.open(salida, mode="w", format=formato) as contenedor:
        if video:
            imagen = contenedor.add_stream("mpeg4", rate=1)
            imagen.width, imagen.height, imagen.pix_fmt = 16, 16, "yuv420p"
        pista = contenedor.add_stream(codec, rate=frecuencia, layout="mono")
        cuadro = av.AudioFrame.from_ndarray(muestras, format="s16", layout="mono")
        cuadro.sample_rate = frecuencia
        remuestreador = av.AudioResampler(format=pista.format.name, layout="mono", rate=frecuencia)
        for r in [*remuestreador.resample(cuadro), *remuestreador.resample(None)]:
            for paquete in pista.encode(r):
                contenedor.mux(paquete)
        for paquete in pista.encode(None):
            contenedor.mux(paquete)
        if video:
            fotograma = av.VideoFrame.from_ndarray(np.zeros((16, 16, 3), np.uint8), format="rgb24")
            for paquete in [*imagen.encode(fotograma), *imagen.encode(None)]:
                contenedor.mux(paquete)
    return salida.getvalue()


@pytest.mark.parametrize(
    ("formato", "codec", "contenedor"),
    [("webm", "libopus", "webm"), ("ogg", "libopus", "ogg"), ("ipod", "aac", "m4a")],
)
def test_decodifica_los_formatos_admitidos(formato: str, codec: str, contenedor: str) -> None:
    audio = decodificar(codificar(formato, codec, segundos=1.5), max_segundos=10)
    assert audio.contenedor == contenedor
    assert audio.muestras.dtype == np.float32
    assert audio.duracion_segundos == pytest.approx(1.5, abs=0.1)


def test_decodifica_wav_y_lo_pasa_a_16_khz_mono() -> None:
    audio = decodificar(wav_tono(2.0, frecuencia=44100), max_segundos=10)
    assert (audio.contenedor, audio.codec) == ("wav", "pcm_s16le")
    assert len(audio.muestras) == pytest.approx(2 * FRECUENCIA_WHISPER, abs=50)
    assert float(np.abs(audio.muestras).max()) == pytest.approx(0.3, abs=0.02)


@pytest.mark.parametrize(
    "datos",
    [
        b"esto no es audio, aunque se llame nota.wav",
        b"ID3\x03\x00\x00\x00" + b"\x00" * 64,  # MP3: no está en la lista
        b"\x89PNG\r\n\x1a\n" + b"\x00" * 64,
        b"RIFF\x00\x00\x00\x00WAVEbasura",  # firma de WAV y nada más
        b"OggS" + b"\xff" * 200,
    ],
)
def test_rechaza_lo_que_no_es_audio_valido(datos: bytes) -> None:
    with pytest.raises(ErrorVoz) as e:
        decodificar(datos, max_segundos=10)
    assert (e.value.estado, e.value.codigo) == (415, "audio_no_valido")


def test_el_tipo_lo_decide_el_contenido_y_no_el_nombre() -> None:
    assert detectar_contenedor(wav_tono(0.2)) == "wav"
    assert detectar_contenedor(codificar("webm", "libopus")) == "webm"
    with pytest.raises(ErrorVoz):
        detectar_contenedor(b"<html>audio/webm</html>")


def test_rechaza_un_contenedor_con_video() -> None:
    with pytest.raises(ErrorVoz) as e:
        decodificar(codificar("matroska", "libopus", video=True), max_segundos=10)
    assert e.value.codigo == "audio_no_valido"
    assert "vídeo" in e.value.mensaje


def test_rechaza_un_codec_que_no_esta_en_la_lista() -> None:
    salida = io.BytesIO()
    with wave.open(salida, "wb") as archivo:
        archivo.setnchannels(1)
        archivo.setsampwidth(2)
        archivo.setframerate(8000)
        archivo.writeframes(b"\x00\x00" * 8000)
    # El mismo WAV, pero diciendo que es A-law (formato 6).
    datos = bytearray(salida.getvalue())
    datos[20:22] = (6).to_bytes(2, "little")
    datos[34:36] = (8).to_bytes(2, "little")
    with pytest.raises(ErrorVoz) as e:
        decodificar(bytes(datos), max_segundos=10)
    assert e.value.codigo == "audio_no_valido"


def test_corta_al_pasar_de_la_duracion_maxima() -> None:
    with pytest.raises(ErrorVoz) as e:
        decodificar(codificar("ogg", "libopus", segundos=4), max_segundos=2)
    assert (e.value.estado, e.value.codigo) == (413, "audio_demasiado_largo")


@pytest.mark.parametrize("datos", [b"", wav_tono(0.02)])
def test_audio_vacio_o_demasiado_corto(datos: bytes) -> None:
    with pytest.raises(ErrorVoz) as e:
        decodificar(datos, max_segundos=10)
    assert (e.value.estado, e.value.codigo) == (400, "audio_vacio")


def test_codifica_wav_y_ogg_opus_que_luego_se_pueden_leer() -> None:
    pcm = (np.sin(np.arange(22050) / 10) * 8000).astype("<i2").tobytes()
    wav = a_wav(pcm, 22050)
    ogg = a_ogg_opus(pcm, 22050)
    assert decodificar(wav, 10).duracion_segundos == pytest.approx(1.0, abs=0.01)
    assert decodificar(ogg, 10).duracion_segundos == pytest.approx(1.0, abs=0.05)
    assert decodificar(ogg, 10).codec == "opus"
    assert len(ogg) < len(wav) / 4
