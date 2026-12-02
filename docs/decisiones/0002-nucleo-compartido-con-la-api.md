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

## Nota (2026-12-02, PR `api-ia`)

- `api/` pasa de `module: NodeNext` a `module: preserve` + `moduleResolution: bundler`. El núcleo usa imports sin
  extensión y `web/package.json` no tiene `"type": "module"`, así que con NodeNext TypeScript trata el núcleo
  como CommonJS y no compila. `bundler` describe lo que de verdad pasa: tsx ejecuta y esbuild empaqueta. Los
  imports relativos de la API siguen llevando `.js`.
- El núcleo se compila sin `noUncheckedIndexedAccess` (`web/tsconfig.nucleo.json`) y la API con él. En vez de
  rebajar la API, `npm run tipos` genera las declaraciones del núcleo (`api/.nucleo-tipos/`, ignorado en git) con
  el tsconfig del núcleo y comprueba la API contra ellas (`api/tsconfig.tipos.json`). Un cambio de tipos del
  núcleo que rompa la API se sigue detectando; los errores internos del núcleo los detecta `npm run nucleo`.
