# Rutas

Un router por recurso, montado en `src/app.ts` bajo `/api/<recurso>`:

| Archivo | Ruta | Estado |
|---|---|---|
| `auth.ts` | `/api/auth` | hecho |
| `idiomas.ts` | `/api/idiomas` | hecho |
| `perfiles.ts` | `/api/perfiles` | siguiente PR |
| `sesiones.ts` | `/api/sesiones` | siguiente PR |

Pautas para un router nuevo:

- Exporta `crearRutas<Recurso>(…)` que recibe lo que necesita (`pool`, proveedor de IA…) y devuelve un `Router`.
- `router.use(requiereSesion(pool))` si todo el recurso exige sesión; el usuario está en `usuarioDe(req)`.
- Valida cuerpo, parámetros y query con `validar(esquemaZod, …)` (lanza `400 datos_invalidos` con `campos`).
- Para otros errores, `throw new ErrorApi(estado, codigo, mensaje)`: Express 5 recoge las promesas rechazadas
  y el manejador de `app.ts` responde con la forma de `docs/API.md`.
- El texto personal se guarda con `cifrar()` y se lee con `descifrar()` (`src/cifrado.ts`, ADR 0003).
