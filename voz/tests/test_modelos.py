"""Ida y vuelta con los modelos de verdad: Piper lee una frase y Whisper la transcribe.

No corre en la CI (necesita ~750 MB de modelos). Dentro de la imagen, o en local tras descargarlos:

    docker run --rm --network none ltech-voz-pruebas            (ver voz/README.md)
    VOZ_MODELOS=./modelos uv run pytest -m modelos -s
"""

from __future__ import annotations

import re
import threading
import time
import unicodedata
from collections.abc import Iterator
from dataclasses import replace

import pytest

from voz.config import Configuracion
from voz.servidor import crear_servidor

from conftest import Cliente

pytestmark = pytest.mark.modelos

FRASES = {
    "en": "Good morning. I would like a cup of coffee, please.",
    "it": "Buongiorno. Vorrei un caffè, per favore.",
    "fr": "Bonjour. Je voudrais un café, s'il vous plaît.",
    "de": "Guten Morgen. Ich möchte einen Kaffee, bitte.",
}


def _palabras(texto: str) -> set[str]:
    sin_tildes = unicodedata.normalize("NFKD", texto.lower()).encode("ascii", "ignore").decode()
    return set(re.findall(r"[a-z]+", sin_tildes))


@pytest.fixture(scope="module")
def cliente_real() -> Iterator[Cliente]:
    from voz.sintesis import SintetizadorPiper
    from voz.transcripcion import TranscriptorWhisper

    config = replace(Configuracion.desde_entorno(), puerto=0)
    if not config.carpeta_whisper.is_dir():
        pytest.fail(f"No están los modelos en {config.carpeta_modelos}: define VOZ_MODELOS (ver voz/README.md)")
    inicio = time.perf_counter()
    transcriptor = TranscriptorWhisper(config.carpeta_whisper, hilos=config.hilos, haz=config.haz)
    sintetizador = SintetizadorPiper(config.carpeta_piper, config.voces)
    print(f"\nModelos cargados en {time.perf_counter() - inicio:.1f} s (Whisper {config.modelo_whisper})")
    servidor = crear_servidor(config, transcriptor, sintetizador, host="127.0.0.1")
    threading.Thread(target=servidor.serve_forever, daemon=True).start()
    yield Cliente(servidor.server_address[1], transcriptor, sintetizador)  # type: ignore[arg-type]
    servidor.shutdown()
    servidor.server_close()


@pytest.mark.parametrize("idioma", list(FRASES))
@pytest.mark.parametrize("formato", ["wav", "ogg"])
def test_ida_y_vuelta(cliente_real: Cliente, idioma: str, formato: str) -> None:
    frase = FRASES[idioma]
    inicio = time.perf_counter()
    sintesis = cliente_real.sintetizar({"texto": frase, "idioma": idioma, "formato": formato})
    t_sintesis = time.perf_counter() - inicio
    assert sintesis.estado == 200, sintesis.cuerpo

    tipo = "audio/wav" if formato == "wav" else "audio/ogg"
    inicio = time.perf_counter()
    r = cliente_real.transcribir(sintesis.cuerpo, idioma=idioma, tipo=tipo)
    t_transcripcion = time.perf_counter() - inicio
    assert r.estado == 200, r.cuerpo
    cuerpo = r.json()
    duracion = cuerpo["duracionSegundos"]
    print(
        f"\n{idioma}/{formato}: {duracion:.1f} s de audio ({len(sintesis.cuerpo) // 1024} KB); síntesis "
        f"{t_sintesis:.2f} s, transcripción {t_transcripcion:.2f} s (x{t_transcripcion / duracion:.2f} del tiempo "
        f"real) → «{cuerpo['texto']}»"
    )

    esperadas, oidas = _palabras(frase), _palabras(cuerpo["texto"])
    acierto = len(esperadas & oidas) / len(esperadas)
    assert acierto >= 0.7, (esperadas - oidas, cuerpo["texto"])
    assert cuerpo["idioma"] == idioma
    assert cuerpo["segmentos"]
    for segmento in cuerpo["segmentos"]:
        assert 0 <= segmento["inicio"] <= segmento["fin"] <= duracion + 0.5
        assert 0 <= segmento["confianza"] <= 1
        assert segmento["palabras"]
        assert all(0 <= p["confianza"] <= 1 for p in segmento["palabras"])
