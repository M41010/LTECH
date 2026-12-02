# Seguridad

## Qué protege LTECH

- **Cuentas:** contraseñas con scrypt (parámetros de OWASP) y lista local de contraseñas filtradas; sesiones con
  token opaco en cookie `HttpOnly`/`SameSite=Lax` (y `Secure` con HTTPS), guardado solo como hash, con caducidad
  por inactividad y máxima; comprobación de `Origin` en las peticiones que cambian datos; límite de intentos al
  entrar. Ver [ADR 0004](docs/decisiones/0004-sesiones-de-usuario.md).
- **Transcripciones:** son datos personales. Se cifran con AES-256-GCM en la API antes de guardarse
  ([ADR 0003](docs/decisiones/0003-transcripciones-cifradas.md)), nunca se escriben en los registros y se pueden
  borrar sesión a sesión.
- **Infraestructura:** contenedores sin capacidades (`cap_drop: ALL`), `no-new-privileges`, sistema de archivos de
  solo lectura, base de datos en una red interna sin puertos publicados, la API entra con una cuenta de
  PostgreSQL sin privilegios de superusuario, y los puertos se publican solo en `127.0.0.1`.
- **Secretos:** solo en `.env` (nunca en el repositorio). `node scripts/preparar-env.mjs` los genera aleatorios.

## A dónde van tus datos

| `IA_PROVEEDOR` | Dónde se procesan las transcripciones |
|---|---|
| `anthropic` | Se envían a la API de Anthropic para generar las respuestas y el análisis. Revisa su política de retención de datos. |
| `ollama` | En tu equipo; no salen de él. |
| `falso` | En ningún sitio: respuestas fijas para pruebas. |

## Límite de intentos al entrar

Va por correo y por IP. Con `docker compose`, la API solo recibe peticiones de la web (Next.js), que no
garantiza un `X-Forwarded-For` fiable (lo conserva si el cliente lo manda). Por eso `PROXY_DE_CONFIANZA=0` es el
valor seguro: el límite por IP cuenta todas las peticiones juntas (más estricto) y el límite por correo sigue
protegiendo cada cuenta. Actívalo solo detrás de un proxy inverso que reescriba esa cabecera.

## Guarda `CLAVE_CIFRADO`

Sin ella no se pueden leer las transcripciones guardadas. Guárdala aparte de las copias de la base de datos
(si las dos van juntas, el cifrado no protege la copia).

## Informar de un fallo

Escribe al propietario del repositorio por un canal privado; no abras una *issue* pública con los detalles.
