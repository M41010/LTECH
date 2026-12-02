# 0008. Versión de TypeScript por carpeta

- **Fecha:** 2026-12-02
- **Estado:** aceptada

## Decisión

Igual que en ATIAS: `web/` usa la versión que admita typescript-eslint (vía `eslint-config-next`; hoy `~6.0`),
`movil/` el que fije Expo, y `api/` puede usar el más reciente. Antes de fusionar una subida de herramientas hay
que pasar lint y tipos en cada carpeta.

## Nota (2026-12-02, PR `api-base`)

`api/` también se queda en TypeScript `~6.0` por ahora: typescript-eslint 8.74 (el último) admite
`typescript >=4.8.4 <6.1.0`, así que con TypeScript 7 el lint con tipos no funciona. Se subirá a la 7 cuando
typescript-eslint la admita en una versión estable.
