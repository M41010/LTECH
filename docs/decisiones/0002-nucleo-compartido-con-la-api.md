# 0002. El núcleo compartido también lo usa la API

- **Fecha:** 2026-12-02
- **Estado:** aceptada

## Contexto

En ATIAS la API copia a mano lógica del núcleo (`web/src/lib`), y las copias se desincronizan. Aquí la API
necesita FSRS (tarjetas nuevas tras el análisis), los niveles MCER y los tipos del contrato.

## Decisión

- La API importa el núcleo como `@nucleo/…` (`paths` en `api/tsconfig.json` → `../web/src/lib/*`).
- En desarrollo y pruebas lo resuelve `tsx`. La build de producción empaqueta con esbuild, que resuelve el alias.
- La imagen de la API se construye con la raíz del repositorio como contexto (`.dockerignore` en la raíz) y solo
  copia `api/` y `web/src/lib/`.
- El núcleo no tiene dependencias de npm. zod y el resto se quedan en la API.

## Consecuencias

- Un cambio en el núcleo puede romper la API: `scripts/ci.mjs` pasa los tipos de `api/` cuando cambia
  `web/src/lib/`.
