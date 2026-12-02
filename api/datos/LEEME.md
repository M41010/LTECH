# Datos de la API

## Idiomas (ADR 0007)

- `idiomas/<codigo>.json`: un idioma, con su modo por defecto, si está activo, su configuración
  (`explicacionesEnEspanol`: qué parte de las explicaciones del tutor va en español según el nivel), sus
  categorías de error propias y las unidades del currículo, en orden.
- `categorias-generales.json`: categorías de error válidas para cualquier idioma (gramática, vocabulario…).

El formato está en `src/semillas.ts` (zod). La API los valida y los carga con un upsert al arrancar: cambiar un
idioma es cambiar su JSON. No se borra nada de la base de datos; para retirar un idioma, `"activo": false`.

## Lista de contraseñas filtradas

`contrasenas-filtradas.txt.gz` son las contraseñas de 12 caracteres o más (las únicas que la API no rechaza ya
por longitud) de `Passwords/Common-Credentials/Pwdb_top-1000000.txt`, el millón de contraseñas más repetidas en
filtraciones públicas según SecLists:

- Origen: <https://github.com/danielmiessler/SecLists>, archivo `Passwords/Common-Credentials/Pwdb_top-1000000.txt`,
  última modificación en el commit `12274c98fdebe98c7a7284914436a472ed469aed` (2025-03-22). SHA-256 del archivo
  descargado el 2026-11-16: `e9a88f67aafe65496682dc374559ee714e978bee50314767494c3e37a18c9fc8`.
- Licencia: MIT, © 2018 Daniel Miessler. El texto completo está en [LICENCIA-SecLists.txt](LICENCIA-SecLists.txt)
  y debe acompañar siempre a la lista.
- Contenido: 29.954 contraseñas, una por línea, normalizadas como al comprobar (sin acentos, en minúsculas),
  ordenadas y comprimidas con gzip (unos 160 KB).

La API la carga una sola vez al arrancar (`src/contrasenas.ts`). Para rehacerla con una versión nueva de la lista:

```powershell
cd api
npx tsx scripts/lista-contrasenas.ts <ruta>/Pwdb_top-1000000.txt
```

Las palabras obvias de LTECH y de los idiomas (contraseña, ltech, tutor, english, ingles, deutsch…) no están
aquí: las comprueba el código con cualquier número, año o signo alrededor.
