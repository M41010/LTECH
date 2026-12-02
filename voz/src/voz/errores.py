"""Errores que llegan al cliente como ``{ "error": { "codigo", "mensaje" } }``, igual que en la API."""

from __future__ import annotations


class ErrorVoz(Exception):
    """Error previsto: lleva el estado HTTP, un código estable y un mensaje en español para el usuario.

    El mensaje nunca incluye el audio ni el texto recibidos (son datos personales).
    """

    def __init__(self, estado: int, codigo: str, mensaje: str) -> None:
        super().__init__(codigo)
        self.estado = estado
        self.codigo = codigo
        self.mensaje = mensaje

    def cuerpo(self) -> dict:
        return {"error": {"codigo": self.codigo, "mensaje": self.mensaje}}
