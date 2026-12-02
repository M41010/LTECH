"""Reconocimiento de voz con faster-whisper (CTranslate2, en CPU y con pesos int8).

El servidor solo conoce la interfaz ``Transcriptor``: en las pruebas se sustituye por uno falso y la CI
no necesita descargar ningún modelo.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import numpy as np


@dataclass(frozen=True)
class Palabra:
    inicio: float
    fin: float
    texto: str
    # Probabilidad que da Whisper a la palabra (0–1). Baja = pronunciación dudosa o ruido.
    confianza: float


@dataclass(frozen=True)
class Segmento:
    inicio: float
    fin: float
    texto: str
    confianza: float
    palabras: tuple[Palabra, ...] = ()


@dataclass(frozen=True)
class Transcripcion:
    texto: str
    segmentos: tuple[Segmento, ...]

    def a_json(self, idioma: str, duracion_segundos: float) -> dict:
        """Cuerpo de la respuesta de ``POST /transcribir`` (ver voz/README.md)."""
        return {
            "texto": self.texto,
            "idioma": idioma,
            "duracionSegundos": round(duracion_segundos, 2),
            "segmentos": [
                {
                    "inicio": round(s.inicio, 2),
                    "fin": round(s.fin, 2),
                    "texto": s.texto,
                    "confianza": round(s.confianza, 3),
                    "palabras": [
                        {
                            "inicio": round(p.inicio, 2),
                            "fin": round(p.fin, 2),
                            "texto": p.texto,
                            "confianza": round(p.confianza, 3),
                        }
                        for p in s.palabras
                    ],
                }
                for s in self.segmentos
            ],
        }


class Transcriptor(Protocol):
    nombre_modelo: str

    def transcribir(self, muestras: np.ndarray, idioma: str) -> Transcripcion:
        """Muestras float32 mono a 16 kHz → texto con segmentos y palabras."""
        ...


def confianza_segmento(palabras: list[Palabra], media_logprob: float) -> float:
    """Media de la confianza de sus palabras; sin palabras, la probabilidad media por token."""
    if palabras:
        return sum(p.confianza for p in palabras) / len(palabras)
    return min(1.0, max(0.0, math.exp(media_logprob)))


class TranscriptorWhisper:
    """faster-whisper con el modelo de ``carpeta`` (descargado al construir la imagen)."""

    def __init__(self, carpeta: Path, hilos: int = 0, haz: int = 5) -> None:
        from faster_whisper import WhisperModel

        if not (carpeta / "model.bin").is_file():
            raise FileNotFoundError(
                f"No está el modelo de Whisper en {carpeta}. Construye la imagen con ese modelo "
                "(argumento VOZ_MODELO_WHISPER) o revisa VOZ_MODELOS."
            )
        self.nombre_modelo = carpeta.name
        self._haz = haz
        self._modelo = WhisperModel(
            str(carpeta), device="cpu", compute_type="int8", cpu_threads=hilos, local_files_only=True
        )

    def transcribir(self, muestras: np.ndarray, idioma: str) -> Transcripcion:
        segmentos_whisper, _info = self._modelo.transcribe(
            muestras,
            language=idioma,
            task="transcribe",
            beam_size=self._haz,
            # Temperatura 0 y sin arrastrar el texto anterior: menos «alucinaciones» en silencios.
            temperature=0.0,
            condition_on_previous_text=False,
            vad_filter=True,
            word_timestamps=True,
        )
        segmentos = []
        for s in segmentos_whisper:  # es un generador: aquí es donde se transcribe de verdad
            palabras = [
                Palabra(inicio=p.start, fin=p.end, texto=p.word.strip(), confianza=p.probability)
                for p in (s.words or [])
            ]
            segmentos.append(
                Segmento(
                    inicio=s.start,
                    fin=s.end,
                    texto=s.text.strip(),
                    confianza=confianza_segmento(palabras, s.avg_logprob),
                    palabras=tuple(palabras),
                )
            )
        texto = " ".join(s.texto for s in segmentos if s.texto)
        return Transcripcion(texto=texto, segmentos=tuple(segmentos))
