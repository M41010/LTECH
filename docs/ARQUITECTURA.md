# Arquitectura

## Mapa

```
navegador ──► web (Next.js, :3000; publicado en 127.0.0.1:3300) ──/api/* (rewrite)──► api (Express, :4000) ──► db (PostgreSQL, red interna)
                                                              │
                                                              ├──► Anthropic (Claude)  si IA_PROVEEDOR=anthropic
                                                              ├──► ollama (:11434)     si IA_PROVEEDOR=ollama
                                                              └──► voz (fase 2, red interna)
movil (Expo, fase 2) ──────────────────────────────────────► api
```

| Carpeta | Qué es | Pruebas |
|---|---|---|
| `api/` | Express 5 + `pg`, TypeScript ESM (NodeNext). Migraciones, autenticación, IA, sesiones, análisis. | `tsx --test` |
| `web/` | Next.js 16 + React 19 + Tailwind 4 + TanStack Query. | Vitest |
| `web/src/lib/` | **Núcleo**: tipos, MCER, FSRS, currículo. Sin DOM, Node ni red (`tsconfig.nucleo.json`). | Vitest |
| `movil/` | Expo (fase 2). Importa el núcleo como `@nucleo/…`. | — |
| `voz/` | Python 3.12 + uv, faster-whisper y Piper (fase 2). Solo lo llama la API. | — |
| `scripts/` | `ci.mjs` (lint, tipos y pruebas de todo) y `db/permisos.sql`. | — |

## El núcleo compartido

`web/src/lib/` contiene lógica pura que usan la web, la API y (en la fase 2) la app:

| Archivo | Contenido |
|---|---|
| `tipos.ts` | Tipos del contrato (`docs/API.md`) y constantes con los valores de cada enumerado |
| `mcer.ts` | Niveles MCER: orden, comparación, nivel global (mediana de las destrezas evaluadas, hacia abajo), cuánto explicar en español según el nivel |
| `fsrs.ts` | Algoritmo FSRS-6 (repaso espaciado de las tarjetas; planificación en [ADR 0009](decisiones/0009-planificacion-fsrs.md)) |
| `curriculo.ts` | Qué unidad del currículo toca según el progreso |

En el navegador, `web/src/cliente/` tiene el cliente HTTP (`api.ts`, errores tipados `ErrorApi`) y el lector del
streaming del tutor (`sse.ts`).

Reglas: sin dependencias de npm, sin DOM, sin Node, sin red. `npm run nucleo` en `web/` lo comprueba.

- La web lo importa con `@/lib/…`.
- La API lo importa con `@nucleo/…`: `tsx` lo resuelve con los `paths` de `api/tsconfig.json` y la build de
  producción lo empaqueta con esbuild. Por eso la imagen de la API se construye con la raíz del repositorio como
  contexto ([ADR 0002](decisiones/0002-nucleo-compartido-con-la-api.md)).
- La app lo importará con `@nucleo/…` vía `metro.config.js`.

## Una sesión con el tutor

1. **Antes** (`POST /api/sesiones`): la API arma el contexto con el nivel, los 5 errores activos más vistos,
   las tarjetas que vencen hoy y la unidad del currículo actual, y lo pasa al prompt versionado del tutor.
2. **Durante** (`POST /api/sesiones/:id/mensajes`): turnos en streaming (SSE). El tutor no corta la fluidez por
   fallos menores, pero corrige al momento los repetidos y los que cambian el sentido.
3. **Después** (`POST /api/sesiones/:id/finalizar`): una segunda llamada analiza la transcripción y devuelve JSON
   validado con un esquema (zod). Se guarda, y `registrarErrores` (función pura) decide qué errores suben el
   contador, cuáles son nuevos y cuáles pasan a `superado`
   ([ADR 0005](decisiones/0005-regla-de-error-superado.md)).
4. **Evaluación**: al crear el perfil se abre una sesión `evaluacion`; al finalizarla, otra llamada estructurada
   devuelve el nivel por destreza y se guarda en `evaluaciones`.

## IA

`api/src/ia/`: una interfaz `ProveedorIA` con dos operaciones (`conversar` en streaming y `generarEstructurado`
con esquema) y tres adaptadores: `anthropic`, `ollama` y `falso` (determinista, para pruebas y para desarrollar
sin clave). Se elige con `IA_PROVEEDOR`. Los prompts están en `api/src/ia/prompts/<uso>/vN.md` y cada sesión
guarda qué versión usó ([ADR 0001](decisiones/0001-proveedor-de-ia-intercambiable.md)).

## Datos

Esquema completo en `api/src/db.ts` (array `MIGRATIONS`). Los idiomas y su currículo son datos:
`api/datos/idiomas/<codigo>.json`, cargados con un upsert al arrancar
([ADR 0007](decisiones/0007-idiomas-como-datos.md)). Añadir un idioma = añadir un JSON.

Las transcripciones se cifran en la aplicación ([ADR 0003](decisiones/0003-transcripciones-cifradas.md)).
