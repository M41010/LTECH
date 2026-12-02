"""Configuración desde el entorno: valores por defecto y errores al arrancar."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from voz.config import IDIOMAS, VOCES_POR_DEFECTO, Configuracion
from voz.descargar import MANIFIESTO
from voz.sintesis import voces_en_carpeta
from voz.transcripcion import Palabra, confianza_segmento


def test_valores_por_defecto() -> None:
    config = Configuracion.desde_entorno({})
    assert config.puerto == 8000
    assert config.modelo_whisper == "small"
    assert config.carpeta_whisper == Path("/modelos/whisper/small")
    assert config.max_bytes_audio == 10 * 1024 * 1024
    assert config.max_segundos_audio == 120
    assert config.voces == VOCES_POR_DEFECTO


def test_lee_las_variables() -> None:
    config = Configuracion.desde_entorno(
        {
            "VOZ_MODELO_WHISPER": "base",
            "VOZ_MAX_MB_AUDIO": "5",
            "VOZ_MAX_SEGUNDOS_AUDIO": "60",
            "VOZ_PIPER_EN": "en_US-ryan-medium",
            "VOZ_MODELOS": "/otra",
        }
    )
    assert config.carpeta_whisper == Path("/otra/whisper/base")
    assert config.max_bytes_audio == 5 * 1024 * 1024
    assert config.max_segundos_audio == 60
    assert config.voces["en"] == "en_US-ryan-medium"


@pytest.mark.parametrize(
    ("variable", "valor"),
    [
        ("VOZ_MAX_SEGUNDOS_AUDIO", "mucho"),
        ("VOZ_MAX_SEGUNDOS_AUDIO", "0"),
        ("VOZ_CONCURRENCIA", "100"),
        ("VOZ_MODELO_WHISPER", "../../etc"),
        ("VOZ_PIPER_FR", "de_DE-thorsten-medium"),
        ("VOZ_PIPER_IT", "it_../../x"),
    ],
)
def test_un_valor_mal_escrito_para_el_arranque(variable: str, valor: str) -> None:
    with pytest.raises(ValueError, match=variable):
        Configuracion.desde_entorno({variable: valor})


def test_el_manifiesto_tiene_las_voces_por_defecto_y_huellas_sha256() -> None:
    manifiesto = json.loads(MANIFIESTO.read_text(encoding="utf-8"))
    assert set(VOCES_POR_DEFECTO.values()) <= set(manifiesto["piper"]["voces"])
    assert "small" in manifiesto["whisper"]
    huellas = [h for m in manifiesto["whisper"].values() for h in m["archivos"].values()]
    huellas += [v[e] for v in manifiesto["piper"]["voces"].values() for e in ("onnx", "onnx.json")]
    assert all(len(h) == 64 and int(h, 16) >= 0 for h in huellas)


def test_voces_en_carpeta(tmp_path: Path) -> None:
    for nombre in ("en_GB-alba-medium", "de_DE-thorsten-medium", "es_ES-sin-json"):
        (tmp_path / f"{nombre}.onnx").write_bytes(b"")
    for nombre in ("en_GB-alba-medium", "de_DE-thorsten-medium"):
        (tmp_path / f"{nombre}.onnx.json").write_text("{}")
    voces = voces_en_carpeta(tmp_path, IDIOMAS)
    assert voces == {"en": ["en_GB-alba-medium"], "it": [], "fr": [], "de": ["de_DE-thorsten-medium"]}


def test_confianza_del_segmento() -> None:
    palabras = [Palabra(0, 1, "a", 0.9), Palabra(1, 2, "b", 0.5)]
    assert confianza_segmento(palabras, -5.0) == pytest.approx(0.7)
    assert confianza_segmento([], 0.0) == 1.0
    assert confianza_segmento([], -0.6931) == pytest.approx(0.5, abs=1e-3)
