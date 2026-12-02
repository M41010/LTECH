# 0008. Versión de TypeScript por carpeta

- **Fecha:** 2026-12-02
- **Estado:** aceptada

## Decisión

Igual que en ATIAS: `web/` usa la versión que admita typescript-eslint (vía `eslint-config-next`; hoy `~6.0`),
`movil/` el que fije Expo, y `api/` puede usar el más reciente. Antes de fusionar una subida de herramientas hay
que pasar lint y tipos en cada carpeta.
