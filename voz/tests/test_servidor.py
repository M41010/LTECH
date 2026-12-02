"""Rutas, validación, límites, errores y formato de las respuestas, con los motores falsos."""

from __future__ import annotations

import logging
import socket
import threading

import pytest

from voz.audio import decodificar

from conftest import TEXTO_SECRETO, wav_tono


def _error(r, estado: int, codigo: str) -> str:
    assert r.estado == estado, r.cuerpo
    cuerpo = r.json()
    assert set(cuerpo) == {"error"}
    assert cuerpo["error"]["codigo"] == codigo
    assert cuerpo["error"]["mensaje"]
    return cuerpo["error"]["mensaje"]


# ---- Salud y rutas ----


def test_salud(cliente) -> None:
    r = cliente.pedir("GET", "/salud")
    assert r.estado == 200
    cuerpo = r.json()
    assert cuerpo["estado"] == "ok"
    assert cuerpo["modeloWhisper"] == "falso"
    assert cuerpo["vocesPorDefecto"]["it"] == "it_IT-paola-medium"
    assert cuerpo["limites"] == {"maxBytesAudio": 1024 * 1024, "maxSegundosAudio": 5, "maxCaracteresTexto": 200}
    assert r.cabeceras["cache-control"] == "no-store"


def test_ruta_desconocida(cliente) -> None:
    _error(cliente.pedir("GET", "/nada"), 404, "no_encontrado")


@pytest.mark.parametrize(("metodo", "ruta"), [("GET", "/transcribir"), ("POST", "/salud"), ("DELETE", "/sintetizar")])
def test_metodo_no_permitido(cliente, metodo: str, ruta: str) -> None:
    _error(cliente.pedir(metodo, ruta), 405, "metodo_no_permitido")


def _crudo(puerto: int, datos: bytes, cerrar_envio: bool = False) -> str:
    """Manda bytes tal cual (para lo que http.client no deja hacer) y lee la respuesta entera."""
    with socket.create_connection(("127.0.0.1", puerto), timeout=5) as s:
        s.sendall(datos)
        if cerrar_envio:
            s.shutdown(socket.SHUT_WR)
        partes = []
        while parte := s.recv(4096):
            partes.append(parte)
    return b"".join(partes).decode()


def test_peticion_http_mal_formada_tambien_responde_json(cliente) -> None:
    cabeceras = b"".join(b"X-%d: 1\r\n" % i for i in range(150))
    respuesta = _crudo(cliente.puerto, b"GET /salud HTTP/1.1\r\n" + cabeceras + b"\r\n")
    assert respuesta.startswith("HTTP/1.0 431")
    assert '"codigo": "peticion_no_valida"' in respuesta


# ---- Transcribir ----


def test_transcribir_devuelve_texto_segmentos_y_confianzas(cliente) -> None:
    r = cliente.transcribir(wav_tono(1.5), idioma="it", tipo="audio/wav")
    assert r.estado == 200
    assert r.json() == {
        "texto": TEXTO_SECRETO,
        "idioma": "it",
        "duracionSegundos": 1.5,
        "segmentos": [
            {
                "inicio": 0.0,
                "fin": 1.23,
                "texto": TEXTO_SECRETO,
                "confianza": 0.665,
                "palabras": [
                    {"inicio": 0.0, "fin": 0.5, "texto": "mi", "confianza": 0.91},
                    {"inicio": 0.5, "fin": 1.0, "texto": "contraseña", "confianza": 0.42},
                ],
            }
        ],
    }
    # El motor recibe 16 kHz mono y el idioma pedido.
    assert cliente.transcriptor.llamadas == [(24000, "it")]


def test_transcribir_acepta_content_type_con_parametros(cliente) -> None:
    assert cliente.transcribir(wav_tono(1), tipo="audio/webm;codecs=opus").estado == 200


@pytest.mark.parametrize("consulta", ["", "?idioma=es", "?idioma=EN", "?idioma="])
def test_transcribir_exige_un_idioma_valido(cliente, consulta: str) -> None:
    r = cliente.pedir("POST", f"/transcribir{consulta}", wav_tono(1), {"Content-Type": "audio/wav"})
    _error(r, 400, "idioma_no_valido")
    assert cliente.transcriptor.llamadas == []


def test_transcribir_rechaza_un_content_type_que_no_es_audio(cliente) -> None:
    _error(cliente.transcribir(wav_tono(1), tipo="text/plain"), 415, "tipo_no_admitido")


def test_transcribir_comprueba_el_contenido_y_no_la_cabecera(cliente) -> None:
    r = cliente.transcribir(b"<script>esto no es audio</script>", tipo="audio/webm")
    _error(r, 415, "audio_no_valido")
    assert cliente.transcriptor.llamadas == []


def test_transcribir_rechaza_un_audio_demasiado_grande_sin_leerlo(arrancar) -> None:
    cliente = arrancar(max_bytes_audio=1000)
    _error(cliente.transcribir(wav_tono(1)), 413, "audio_demasiado_grande")


def test_transcribir_rechaza_un_audio_demasiado_largo(arrancar) -> None:
    cliente = arrancar(max_segundos_audio=1)
    mensaje = _error(cliente.transcribir(wav_tono(2)), 413, "audio_demasiado_largo")
    assert "1 segundos" in mensaje


def test_transcribir_audio_vacio(cliente) -> None:
    _error(cliente.transcribir(b""), 400, "audio_vacio")


def test_sin_content_length(cliente) -> None:
    respuesta = _crudo(
        cliente.puerto,
        b"POST /transcribir?idioma=en HTTP/1.1\r\nHost: x\r\nContent-Type: audio/wav\r\n"
        b"Transfer-Encoding: chunked\r\n\r\n0\r\n\r\n",
    )
    assert " 411 " in respuesta.split("\r\n", 1)[0]
    assert "falta_longitud" in respuesta


def test_cuerpo_incompleto(cliente) -> None:
    respuesta = _crudo(
        cliente.puerto,
        b"POST /transcribir?idioma=en HTTP/1.1\r\nHost: x\r\nContent-Type: audio/wav\r\n"
        b"Content-Length: 5000\r\n\r\nRIFF",
        cerrar_envio=True,
    )
    assert "cuerpo_incompleto" in respuesta


def test_error_del_motor_es_500_sin_detalles_ni_datos_en_el_registro(cliente, caplog) -> None:
    cliente.transcriptor.fallar = True
    with caplog.at_level(logging.INFO, logger="voz"):
        r = cliente.transcribir(wav_tono(1))
    mensaje = _error(r, 500, "error_interno")
    assert TEXTO_SECRETO not in mensaje
    assert "RuntimeError" in caplog.text
    assert TEXTO_SECRETO not in caplog.text


def test_el_registro_no_lleva_ni_el_texto_ni_el_audio(cliente, caplog) -> None:
    with caplog.at_level(logging.INFO, logger="voz"):
        cliente.transcribir(wav_tono(1), idioma="de")
        cliente.sintetizar({"texto": "Guten Morgen, ich heiße Pepino", "idioma": "de"})
    assert "POST /transcribir 200" in caplog.text
    assert "idioma=de" in caplog.text
    assert "duracion=1.0s" in caplog.text
    assert "POST /sintetizar 200" in caplog.text
    assert TEXTO_SECRETO not in caplog.text
    assert "Pepino" not in caplog.text


def test_si_esta_ocupado_responde_503(arrancar) -> None:
    cliente = arrancar(espera_turno_segundos=0)
    cliente.transcriptor.espera = threading.Event()
    primera: list = []
    hilo = threading.Thread(target=lambda: primera.append(cliente.transcribir(wav_tono(1))))
    hilo.start()
    try:
        for _ in range(100):  # hasta que la primera petición ocupe el turno
            if cliente.transcriptor.llamadas:
                break
            threading.Event().wait(0.02)
        _error(cliente.sintetizar({"texto": "Hello", "idioma": "en"}), 503, "voz_ocupada")
    finally:
        cliente.transcriptor.espera.set()
        hilo.join()
    assert primera[0].estado == 200


# ---- Sintetizar ----


def test_sintetizar_wav_con_la_voz_por_defecto(cliente) -> None:
    r = cliente.sintetizar({"texto": "  Buongiorno,\n come stai? ", "idioma": "it"})
    assert r.estado == 200
    assert r.cabeceras["content-type"] == "audio/wav"
    assert r.cabeceras["x-voz"] == "it_IT-paola-medium"
    assert r.cabeceras["x-duracion-segundos"] == "0.50"
    assert r.cuerpo[:4] == b"RIFF"
    # Los saltos de línea y los espacios sobrantes no llegan al motor.
    assert cliente.sintetizador.textos == [("Buongiorno, come stai?", "it_IT-paola-medium")]


def test_sintetizar_ogg_opus_con_otra_voz(cliente) -> None:
    r = cliente.sintetizar({"texto": "Hello there", "idioma": "en", "voz": "en_US-otra-medium", "formato": "ogg"})
    assert r.estado == 200
    assert r.cabeceras["content-type"] == "audio/ogg"
    assert decodificar(r.cuerpo, 10).codec == "opus"
    assert cliente.sintetizador.textos[0][1] == "en_US-otra-medium"


@pytest.mark.parametrize(
    ("cuerpo", "estado", "codigo"),
    [
        (b"{no es json", 400, "json_no_valido"),
        (b"[1, 2]", 400, "json_no_valido"),
        ({"texto": "Hi", "idioma": "en", "velocidad": 2}, 400, "json_no_valido"),
        ({"texto": "Hola", "idioma": "es"}, 400, "idioma_no_valido"),
        ({"texto": "Hi"}, 400, "idioma_no_valido"),
        ({"idioma": "en"}, 400, "texto_no_valido"),
        ({"texto": 42, "idioma": "en"}, 400, "texto_no_valido"),
        ({"texto": " \n\t ", "idioma": "en"}, 400, "texto_vacio"),
        ({"texto": "Hi\x00there", "idioma": "en"}, 400, "texto_no_valido"),
        ({"texto": "x" * 201, "idioma": "en"}, 413, "texto_demasiado_largo"),
        ({"texto": "Hi", "idioma": "en", "voz": "it_IT-paola-medium"}, 400, "voz_no_valida"),
        ({"texto": "Hi", "idioma": "en", "voz": "../../etc/passwd"}, 400, "voz_no_valida"),
        ({"texto": "Hi", "idioma": "en", "formato": "mp3"}, 400, "formato_no_valido"),
    ],
)
def test_sintetizar_valida_la_entrada(cliente, cuerpo, estado: int, codigo: str) -> None:
    _error(cliente.sintetizar(cuerpo), estado, codigo)
    assert cliente.sintetizador.textos == []


def test_sintetizar_exige_json(cliente) -> None:
    r = cliente.pedir("POST", "/sintetizar", b'{"texto":"Hi","idioma":"en"}', {"Content-Type": "text/plain"})
    _error(r, 415, "tipo_no_admitido")


def test_sintetizar_limita_el_tamano_del_json(cliente) -> None:
    r = cliente.pedir("POST", "/sintetizar", b" " * (65 * 1024), {"Content-Type": "application/json"})
    _error(r, 413, "texto_demasiado_largo")
