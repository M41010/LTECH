# 0005. Cuándo un error es el mismo y cuándo está superado

- **Fecha:** 2026-12-02
- **Estado:** aceptada

## Decisión

- Cada error tiene una `clave_patron` estable (`en.present-perfect-vs-past-simple`), única por perfil.
- Al análisis se le pasan los errores activos con su clave: el modelo reutiliza la clave si es el mismo patrón o
  propone una nueva. Las claves nuevas se normalizan (minúsculas, `[a-z0-9.-]`, prefijo del idioma).
- `registrarErrores` (pura, en `api/src/dominio/errores.ts`):
  - error existente → `veces_visto += apariciones`, `ultima_vez = ahora`; si estaba `superado`, vuelve a `activo`;
  - error nuevo → se crea `activo`;
  - error `activo` que no aparece en las últimas **K = 5 sesiones analizadas** del perfil → `superado`
    (`ERRORES_SESIONES_PARA_SUPERAR`).
- Cada aparición se guarda en `apariciones_error` con su sesión.

## Consecuencias

- Una sesión muy corta cuenta igual que una larga. Si da problemas, se contarán solo sesiones con un mínimo de turnos.
