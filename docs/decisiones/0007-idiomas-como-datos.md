# 0007. Los idiomas son datos

- **Fecha:** 2026-12-02
- **Estado:** aceptada

## Decisión

- Cada idioma es un JSON en `api/datos/idiomas/<codigo>.json`: nombre, modo por defecto, categorías de error
  propias y unidades del currículo.
- Al arrancar, después de las migraciones, la API hace un upsert idempotente de esos archivos (validados con zod).
  Una migración ya fusionada no se toca; un cambio en los datos solo cambia el JSON.
- Añadir un idioma = añadir su JSON. Desactivarlo = `"activo": false`.
