# Rutas

Un router por recurso, montado en `src/app.ts` bajo `/api/<recurso>`:

| Archivo | Ruta | Estado |
|---|---|---|
| `auth.ts` | `/api/auth` | hecho |
| `idiomas.ts` | `/api/idiomas` | hecho |
| `perfiles.ts` | `/api/perfiles` | hecho |
| `sesiones.ts` | `/api/sesiones` (con el streaming SSE del tutor) | hecho |
| `tarjetas.ts` | `/api/tarjetas` (repasar y borrar; las listas de un perfil están en `perfiles.ts`) | hecho |
| `voz.ts` | `/api/capacidades` y, en `/api/sesiones`, `…/transcripcion` y `…/mensajes/:mensajeId/audio` (ADR 0013; cada ruta pide la sesión por su cuenta) | hecho |

`comun.ts` tiene `idDeRuta()`: un `:id` que no es un UUID es un 404 del recurso. Las consultas y la orquestación
con la IA están en `src/servicios/`; aquí solo se valida, se comprueba la sesión y se responde.

Pautas para un router nuevo:

- Exporta `crearRutas<Recurso>(…)` que recibe lo que necesita (`pool`, proveedor de IA…) y devuelve un `Router`.
- `router.use(requiereSesion(pool))` si todo el recurso exige sesión; el usuario está en `usuarioDe(req)`.
- Valida cuerpo, parámetros y query con `validar(esquemaZod, …)` (lanza `400 datos_invalidos` con `campos`).
- Para otros errores, `throw new ErrorApi(estado, codigo, mensaje)`: Express 5 recoge las promesas rechazadas
  y el manejador de `app.ts` responde con la forma de `docs/API.md`.
- El texto personal se guarda y se lee con su columna de `CIFRADAS` (`src/cifrado.ts`, ADR 0003):
  `CIFRADAS.mensaje.cifrar(id, texto)`. El id de la fila va en el cifrado (AAD), así que al insertar se genera
  antes con `randomUUID()`. Una columna cifrada nueva se añade a `CIFRADAS`.
