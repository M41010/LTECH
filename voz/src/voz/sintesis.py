"""Síntesis de voz con Piper (ONNX en CPU). Cada voz se carga una vez al arrancar."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Protocol


@dataclass(frozen=True)
class AudioSintetizado:
    """PCM de 16 bits mono."""

    pcm: bytes
    frecuencia: int

    @property
    def duracion_segundos(self) -> float:
        return len(self.pcm) / 2 / self.frecuencia


class Sintetizador(Protocol):
    def voces(self) -> dict[str, list[str]]:
        """Voces disponibles de cada idioma."""
        ...

    def sintetizar(self, texto: str, voz: str) -> AudioSintetizado: ...


def voces_en_carpeta(carpeta: Path, idiomas: tuple[str, ...]) -> dict[str, list[str]]:
    """Voces de Piper que hay en ``carpeta`` (``<voz>.onnx`` con su ``<voz>.onnx.json``), por idioma."""
    voces: dict[str, list[str]] = {idioma: [] for idioma in idiomas}
    for modelo in sorted(carpeta.glob("*.onnx")):
        nombre = modelo.stem
        idioma = nombre.split("_", 1)[0]
        if idioma in voces and modelo.with_name(f"{modelo.name}.json").is_file():
            voces[idioma].append(nombre)
    return voces


class SintetizadorPiper:
    def __init__(self, carpeta: Path, voces_por_defecto: dict[str, str]) -> None:
        from piper import PiperVoice

        disponibles = voces_en_carpeta(carpeta, tuple(voces_por_defecto))
        for idioma, voz in voces_por_defecto.items():
            if voz not in disponibles[idioma]:
                raise FileNotFoundError(
                    f"No está la voz {voz} ({idioma}) en {carpeta}. Añádela a voz/src/voz/modelos.json y "
                    "reconstruye la imagen, o elige otra con VOZ_PIPER_" + idioma.upper()
                )
        self._voces = disponibles
        self._modelos = {
            voz: PiperVoice.load(carpeta / f"{voz}.onnx") for lista in disponibles.values() for voz in lista
        }

    def voces(self) -> dict[str, list[str]]:
        return {idioma: list(lista) for idioma, lista in self._voces.items()}

    def sintetizar(self, texto: str, voz: str) -> AudioSintetizado:
        modelo = self._modelos[voz]
        pcm = b"".join(trozo.audio_int16_bytes for trozo in modelo.synthesize(texto))
        return AudioSintetizado(pcm=pcm, frecuencia=modelo.config.sample_rate)
