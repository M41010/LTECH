"""Descarga los modelos de ``modelos.json`` y comprueba la huella SHA-256 de cada archivo.

Se usa al construir la imagen (en funcionamiento el contenedor no tiene salida a internet) y, en local,
para la prueba de integración:

    uv run python -m voz.descargar --destino ./modelos [--whisper small]

Solo usa la biblioteca estándar: en el Dockerfile se ejecuta con el Python de la imagen base, sin
instalar nada. Deja ``<destino>/whisper/<modelo>/…`` y ``<destino>/piper/<voz>.onnx(.json)``. Un archivo
que ya está y cuya huella coincide no se vuelve a descargar.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import urllib.request
from pathlib import Path

MANIFIESTO = Path(__file__).with_name("modelos.json")
HUGGING_FACE = "https://huggingface.co"
BLOQUE = 1024 * 1024


def _huella(ruta: Path) -> str:
    resumen = hashlib.sha256()
    with ruta.open("rb") as archivo:
        while bloque := archivo.read(BLOQUE):
            resumen.update(bloque)
    return resumen.hexdigest()


def descargar(url: str, destino: Path, huella: str) -> None:
    if destino.is_file() and _huella(destino) == huella:
        print(f"  ya está: {destino}", flush=True)
        return
    destino.parent.mkdir(parents=True, exist_ok=True)
    parcial = destino.with_name(destino.name + ".parcial")
    resumen = hashlib.sha256()
    print(f"  descargando {url}", flush=True)
    with urllib.request.urlopen(url, timeout=60) as respuesta, parcial.open("wb") as archivo:  # noqa: S310
        while bloque := respuesta.read(BLOQUE):
            resumen.update(bloque)
            archivo.write(bloque)
    if resumen.hexdigest() != huella:
        parcial.unlink()
        raise SystemExit(f"La huella de {url} no coincide: esperada {huella}, recibida {resumen.hexdigest()}")
    parcial.replace(destino)


def main(argumentos: list[str] | None = None) -> None:
    analizador = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    analizador.add_argument("--destino", type=Path, required=True)
    analizador.add_argument("--whisper", default="small", help="modelo de Whisper de modelos.json")
    analizador.add_argument("--voces", default="", help="voces de Piper separadas por comas (todas si se omite)")
    opciones = analizador.parse_args(argumentos)

    manifiesto = json.loads(MANIFIESTO.read_text(encoding="utf-8"))
    whisper = manifiesto["whisper"].get(opciones.whisper)
    if whisper is None:
        raise SystemExit(f"Whisper «{opciones.whisper}» no está en modelos.json: {', '.join(manifiesto['whisper'])}")
    piper = manifiesto["piper"]
    voces = [v.strip() for v in opciones.voces.split(",") if v.strip()] or list(piper["voces"])
    desconocidas = [v for v in voces if v not in piper["voces"]]
    if desconocidas:
        raise SystemExit(f"Voces que no están en modelos.json: {', '.join(desconocidas)}")

    print(f"Whisper {opciones.whisper} ({whisper['repositorio']}@{whisper['revision'][:8]})", flush=True)
    for nombre, huella in whisper["archivos"].items():
        url = f"{HUGGING_FACE}/{whisper['repositorio']}/resolve/{whisper['revision']}/{nombre}"
        descargar(url, opciones.destino / "whisper" / opciones.whisper / nombre, huella)

    print(f"Piper ({piper['repositorio']}@{piper['revision'][:8]})", flush=True)
    for voz in voces:
        datos = piper["voces"][voz]
        for extension in ("onnx", "onnx.json"):
            url = f"{HUGGING_FACE}/{piper['repositorio']}/resolve/{piper['revision']}/{datos['ruta']}/{voz}.{extension}"
            descargar(url, opciones.destino / "piper" / f"{voz}.{extension}", datos[extension])


if __name__ == "__main__":
    main(sys.argv[1:])
