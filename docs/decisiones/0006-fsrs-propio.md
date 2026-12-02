# 0006. FSRS implementado en el núcleo

- **Fecha:** 2026-12-02
- **Estado:** aceptada

## Decisión

- FSRS-6 con los parámetros por defecto publicados, en `web/src/lib/fsrs.ts`, sin dependencias (el núcleo no
  puede tenerlas).
- `ts-fsrs` solo como dependencia de desarrollo de `web/`, como referencia en las pruebas: las dos
  implementaciones deben dar los mismos intervalos para las mismas secuencias de notas.
- Cada repaso se guarda en `repasos_tarjeta` para poder ajustar los parámetros con mis datos más adelante.
