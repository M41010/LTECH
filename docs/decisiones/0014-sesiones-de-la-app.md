# 0014. Sesiones de la app: token en el cuerpo, `Bearer` y sin `Origin`

- **Fecha:** 2026-12-02
- **Estado:** aceptada (PR `movil-app`, migración `007_tipo_de_sesion`). Completa el [ADR 0004](0004-sesiones-de-usuario.md).

## Contexto

La app (`movil/`, Expo) habla con la misma API que la web, a través de la web (que reenvía `/api/*`). La sesión de
la web es una cookie `HttpOnly` y las peticiones que cambian datos exigen un `Origin` permitido. En la app eso no
encaja:

- React Native no tiene un almacén de cookies fiable ni separado por aplicación (en iOS y Android el `fetch` usa el
  del sistema, con sus propias reglas), y la app no tiene origen: no manda `Origin`.
- La app tiene un sitio mejor para el token: el almacén cifrado del sistema (Keychain en iOS, Keystore en Android)
  a través de `expo-secure-store`, solo en ese dispositivo y sin pasar a las copias de seguridad.

ATIAS resolvió lo mismo con sesiones por tipo de usuario (su ADR 0011). Aquí no hay tipos de usuario, pero sí dos
clientes.

## Decisión

1. **Entrar desde la app.** `POST /api/auth/entrar` con `{ correo, contrasena, cliente: "movil" }` devuelve
   `{ usuario, token }` y **no** pone cookie. Sin `cliente` (o con `"web"`), todo sigue como antes.
2. **`Authorization: Bearer <token>`.** La app manda el token en esa cabecera. La API acepta la sesión por la cookie
   o por el `Bearer`, nunca las dos: con las dos, `400 autenticacion_ambigua` (no se adivina cuál quería usar).
3. **Tipo de sesión guardado** (`sesiones_auth.tipo`: `web` o `movil`). Una sesión solo vale por su vía: el token de
   la app en una cookie, o el de la web como `Bearer`, responde como un token inexistente (`401 caducada`). Así un
   token de la web (protegido por `HttpOnly`) no se puede usar fuera del navegador para saltarse el `Origin`, y uno
   de la app no se puede plantar como cookie.
4. **Sin comprobación de `Origin` para las peticiones de la app**: las que traen `Authorization: Bearer` y **ninguna
   cabecera `Cookie`**. Razonamiento:
   - El CSRF existe porque el navegador añade solo una credencial (la cookie) a una petición que fabrica otra web.
     Un `Bearer` no lo añade nadie solo: quien lo manda ya conoce el token.
   - Un navegador no puede mandar `Authorization` a otro origen sin una petición previa de CORS, y la API no
     responde a CORS: la petición nunca sale. Una web maliciosa no puede, por tanto, ni fabricar ni enviar una
     petición con `Bearer` en nombre de la víctima.
   - Si hay cualquier cookie, hay un navegador de por medio: se exige el `Origin` como siempre, aunque traiga
     `Bearer`.
5. **`POST /api/auth/entrar` sin cookies** decide el `Origin` en la ruta: la web lo sigue necesitando; la app no. Un
   inicio de sesión falsificado desde otra web no tendría efecto: el token vuelve en el cuerpo (que otra web no
   puede leer) y no se crea ninguna credencial que el navegador vaya a mandar solo. Además, un cuerpo JSON
   (`Content-Type: application/json`) desde otro origen también exige CORS.
6. **Plazos por tipo** (`PLAZOS_SESION` en `api/src/auth.ts`):

   | Tipo | Caduca |
   |---|---|
   | `web` | Tras 30 días sin uso y, siempre, a los 90 días de entrar (como hasta ahora) |
   | `movil` | Tras 30 días sin uso y, siempre, a los 90 días de entrar |

   Se valoró alargar la de la app (el token está en el almacén cifrado, y volver a escribir la contraseña en el
   móvil molesta más). No compensa: un teléfono se pierde o se presta más que un ordenador, y LTECH es de uso
   diario (hay un recordatorio), así que 30 días sin abrirla son una app abandonada. Tres meses entre contraseñas
   es asumible. Cada tipo tiene sus plazos en una tabla para poder separarlos sin tocar nada más, y el mensaje de
   `inactividad` ya sale de los del tipo.
7. **`salir` y `salir-de-todo` funcionan igual** con cookie o con `Bearer`: `salir` cierra la sesión de la petición;
   `salir-de-todo`, todas las del usuario, de los dos tipos.

## Consecuencias

- La app guarda el token en `expo-secure-store` (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`); en la versión web de la app
  (solo para desarrollo) va a `localStorage`, que no está protegido de un XSS: esa versión no es para usarla de
  verdad.
- Quien robe el token de la app puede usarlo desde cualquier sitio hasta que caduque o se cierre con «Salir en
  todos». Es el mismo riesgo que con la cookie robada, sin la barrera del `Origin`, que tampoco protege de eso.
- El límite de intentos (ADR 0010) es el mismo para los dos clientes: la app entra a través de la web, que pone la
  IP real.
- La API sigue sin CORS. Si algún día lo tuviera, habría que revisar el punto 4: un origen aprobado sí podría mandar
  `Authorization` desde el navegador.
