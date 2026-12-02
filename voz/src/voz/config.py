"""Configuración del servicio, leída de las variables de entorno al arrancar.

Un valor mal escrito para el servicio al arrancar (``ValueError`` con el nombre de la variable), no en
la primera petición.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path

# Idiomas que enseña LTECH (los mismos códigos que la API). El español no hace falta: es la lengua del
# alumno, no la que practica.
IDIOMAS = ("en", "it", "fr", "de")

# Una voz de Piper por idioma, con licencia libre (ver voz/README.md). Se cambian con VOZ_PIPER_<IDIOMA>.
VOCES_POR_DEFECTO = {
    "en": "en_GB-alba-medium",
    "it": "it_IT-paola-medium",
    "fr": "fr_FR-siwis-medium",
    "de": "de_DE-thorsten-medium",
}


def _entero(entorno: Mapping[str, str], nombre: str, defecto: int, minimo: int, maximo: int) -> int:
    texto = entorno.get(nombre, "").strip()
    if not texto:
        return defecto
    try:
        valor = int(texto)
    except ValueError:
        raise ValueError(f"{nombre} debe ser un número entero (vale «{texto}»)") from None
    if not minimo <= valor <= maximo:
        raise ValueError(f"{nombre} debe estar entre {minimo} y {maximo} (vale {valor})")
    return valor


@dataclass(frozen=True)
class Configuracion:
    puerto: int = 8000
    # Carpeta con los modelos que descarga la imagen al construirse (voz/src/voz/descargar.py).
    carpeta_modelos: Path = Path("/modelos")
    modelo_whisper: str = "small"
    # Hilos de CPU de cada transcripción (0: los que decida CTranslate2).
    hilos: int = 0
    # Ancho de la búsqueda de Whisper: 1 es lo más rápido; 5 acierta algo más con acento extranjero.
    haz: int = 5
    max_bytes_audio: int = 10 * 1024 * 1024
    max_segundos_audio: int = 120
    max_caracteres_texto: int = 1000
    # Trabajos pesados (transcribir o sintetizar) a la vez; el resto espera su turno.
    concurrencia: int = 1
    # Lo que espera una petición su turno antes de responder 503.
    espera_turno_segundos: int = 30
    voces: dict[str, str] = field(default_factory=lambda: dict(VOCES_POR_DEFECTO))

    @property
    def carpeta_whisper(self) -> Path:
        return self.carpeta_modelos / "whisper" / self.modelo_whisper

    @property
    def carpeta_piper(self) -> Path:
        return self.carpeta_modelos / "piper"

    @classmethod
    def desde_entorno(cls, entorno: Mapping[str, str] | None = None) -> Configuracion:
        entorno = os.environ if entorno is None else entorno
        modelo = entorno.get("VOZ_MODELO_WHISPER", "").strip() or cls.modelo_whisper
        if not modelo.replace("-", "").replace(".", "").isalnum():
            raise ValueError(f"VOZ_MODELO_WHISPER no es un nombre de modelo válido («{modelo}»)")
        voces = {}
        for idioma in IDIOMAS:
            nombre = f"VOZ_PIPER_{idioma.upper()}"
            voz = entorno.get(nombre, "").strip() or VOCES_POR_DEFECTO[idioma]
            if not voz.startswith(f"{idioma}_") or not voz.replace("-", "").replace("_", "").isalnum():
                ejemplo = VOCES_POR_DEFECTO[idioma]
                raise ValueError(f"{nombre} debe ser una voz de Piper de ese idioma, como «{ejemplo}»")
            voces[idioma] = voz
        return cls(
            puerto=_entero(entorno, "VOZ_PUERTO", 8000, 1, 65535),
            carpeta_modelos=Path(entorno.get("VOZ_MODELOS", "").strip() or "/modelos"),
            modelo_whisper=modelo,
            hilos=_entero(entorno, "VOZ_HILOS", 0, 0, 64),
            haz=_entero(entorno, "VOZ_HAZ", 5, 1, 10),
            max_bytes_audio=_entero(entorno, "VOZ_MAX_MB_AUDIO", 10, 1, 100) * 1024 * 1024,
            max_segundos_audio=_entero(entorno, "VOZ_MAX_SEGUNDOS_AUDIO", 120, 1, 1800),
            max_caracteres_texto=_entero(entorno, "VOZ_MAX_CARACTERES", 1000, 1, 10000),
            concurrencia=_entero(entorno, "VOZ_CONCURRENCIA", 1, 1, 16),
            espera_turno_segundos=_entero(entorno, "VOZ_ESPERA_TURNO_SEGUNDOS", 30, 0, 600),
            voces=voces,
        )
