# LTECH

Tutor de idiomas con IA: sesión diaria por texto (y voz en la fase 2), evaluación de nivel MCER, registro de
errores recurrentes y vocabulario con repaso espaciado (FSRS). Usuario principal: hispanohablante nativo;
inglés en modo `perfeccionamiento`, italiano, francés y alemán en modo `desde_cero`.

Monorepo **sin workspaces**: cada carpeta tiene sus dependencias y su propio `AGENTS.md` (`api/`, `web/`,
`movil/`, `voz/`); `e2e/` (pruebas de Playwright) también tiene su `package.json`. Mapa: `docs/ARQUITECTURA.md`. Contrato entre API y web: `docs/API.md`. Decisiones:
`docs/decisiones/NNNN-titulo.md`.

## Convenciones

- **Todo en español**: código (nombres de variables, funciones y archivos), textos, comentarios, commits y PR.
  Excepción: `README.md` (inglés, para el portfolio); `README.es.md` es su versión en español.
- Una rama por tarea y a `main` por PR. Mensajes de commit en español, en imperativo o descriptivos.
- Antes de abrir una PR: `node scripts/ci.mjs` y que pase. Si tocas consultas de la API, añade `--api-db`.
- Si cambias pantallas o flujos de la web, corre también `node scripts/e2e.mjs` (Playwright en `e2e/`, con Docker):
  levanta un stack desechable `ltech-e2e` en el puerto 3303 y lo borra al acabar. No va en `ci.mjs` (tarda), pero
  en la CI es el trabajo `e2e`. Los textos y roles que buscan las pruebas son los de la interfaz: si cambias uno,
  cambia la prueba.
- Las capturas del README (`docs/capturas/*.png`) salen de `node scripts/capturas.mjs`: el mismo stack desechable
  (`scripts/stack-desechable.mjs`) en el proyecto `ltech-capturas`, puerto 3304, con datos de demostración de una
  cuenta ficticia (`example.test`) sembrados por la API, y `e2e/capturas/`. Si cambias el aspecto de esas pantallas,
  vuelve a generarlas y míralas antes de subirlas. Nunca con datos reales.
- Mensajes de error al usuario concretos y en español: qué ha pasado y qué hacer.
- Si cambia un endpoint, se cambia `docs/API.md` en la misma PR. Si se toma una decisión de diseño, ADR nuevo.

## Seguridad

- Ningún secreto en el repositorio ni en los registros. `.env` no se sube; `.env.example` documenta cada variable.
- Las transcripciones, los resúmenes y lo que dice el usuario son datos personales: van cifrados (ADR 0003) y
  nunca se escriben en los registros.
- Validar toda entrada en la API (zod). SQL siempre parametrizado.

## No tocar

- `.env`, `.claude/` ni ninguna configuración de hooks o permisos.
- Una migración ya fusionada en `main` (`api/src/db.ts`): los cambios van en una migración nueva.
- En `movil/`, las dependencias se instalan siempre con `npx expo install`.
