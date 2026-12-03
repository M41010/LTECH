# 0010. IP real del cliente y límite de intentos que no deja fuera al dueño

- **Fecha:** 2026-12-02
- **Estado:** aceptada (revisión de seguridad 1, hallazgo M1). Completa el límite de intentos del ADR 0004. Desde el
  [ADR 0019](0019-limites-en-la-base-de-datos.md), los contadores y los pares conocidos van en PostgreSQL, no en memoria.

## Contexto

La API está detrás de la web: Next.js reenvía `/api/*` con un *rewrite*. Con `PROXY_DE_CONFIANZA=0`, `req.ip`
era siempre la IP del contenedor web, así que la clave «por IP» del limitador era una sola para todo el mundo:
20 intentos fallidos con correos inventados bloqueaban 15 minutos cualquier login, también el del dueño, y el
atacante podía repetirlo sin fin. Y activar `PROXY_DE_CONFIANZA=1` tampoco servía: Next copia las cabeceras del
cliente tal cual, así que un `X-Forwarded-For` inventado habría llegado a la API.

Comprobado con Next 16.4 (servidor autónomo, un servidor de eco detrás del *rewrite*):

- Sin `proxy.ts`, el *rewrite* externo **no añade** `X-Forwarded-For` y reenvía el del cliente si lo trae.
- Con `proxy.ts`, la función ve `X-Forwarded-For` con la IP del socket solo si el cliente no mandó uno (Next lo
  rellena con `??=`); si lo mandó, ve el del cliente. Así que desde `proxy.ts` no se puede distinguir uno de
  otro, y borrar la cabecera allí hace que la API no reciba ninguna.

## Decisión

1. **La web pone la IP.** `web/ip-real.cjs` se carga con `node --require` antes que Next (imagen de producción;
   en la de desarrollo, con `NODE_OPTIONS`). Envuelve `http.createServer` para que, antes que cualquier manejador
   de Next, cada petición pierda `X-Forwarded-For`, `X-Real-IP` y `Forwarded` y reciba
   `X-Forwarded-For: <IP del socket>`. El *rewrite* la reenvía tal cual. No se usa `proxy.ts`: no sirve (arriba)
   y añadiría una ejecución de middleware a cada petición.
2. **La API solo cree esa cabecera desde la web.** `PROXIES_DE_CONFIANZA` (sustituye a `PROXY_DE_CONFIANZA`) es la
   lista de direcciones para `trust proxy` de Express: IP, subredes y los rangos `loopback`, `linklocal`,
   `uniquelocal`. Por defecto, `loopback,uniquelocal`: en Docker, la web llega desde la red privada del proyecto
   (la API no publica puerto en producción). Nunca `true` ni `0.0.0.0/0`: la configuración los rechaza. `0`
   desactiva la confianza.
3. **Límite de intentos que no deja fuera al dueño** (`LimitadorIntentos`; en memoria hasta el ADR 0019, ahora en la tabla `limites`):
   - Par (IP, correo): 5 fallos → 15 minutos. Siempre.
   - IP: 20 fallos contra cualquier correo → 15 minutos (frena a quien prueba muchas cuentas y el gasto de scrypt).
   - Correo: 50 fallos desde cualquier IP → 15 minutos (frena el ataque repartido). Es el límite «global» y es
     más laxo que el del par.
   - **Par conocido:** si ese correo entró bien (o creó la cuenta) desde esa IP en los últimos 30 días, los límites por IP y por correo
     no le bloquean; solo el del propio par. Así, ni un atacante en tu misma IP (NAT, la pasarela de Docker
     Desktop) ni uno con muchas IP pueden dejarte fuera de forma indefinida desde tu IP habitual.

## Consecuencias

- El dueño, desde una IP desde la que ya ha entrado, solo depende de sus propios fallos. Desde una IP nueva, un
  ataque repartido contra su correo puede retrasarle hasta 15 minutos cada vez: es el precio de frenar ese ataque.
- ~~Los pares conocidos viven en memoria (como los contadores): al reiniciar la API se olvidan y el primer login
  vuelve a quedar sujeto a los tres límites. Con varias copias de la API habría que llevarlo a la base de datos.~~
  Resuelto en el [ADR 0019](0019-limites-en-la-base-de-datos.md): van en PostgreSQL, sobreviven a un reinicio y se
  comparten entre copias.
- Si delante de la web hay otro proxy inverso, la web ve su IP y todos los clientes la comparten. Quedan los
  límites por par y por correo, y los pares conocidos evitan el bloqueo del dueño. Si algún día hace falta la IP
  real tras ese proxy, `ip-real.cjs` tendría que aprender a confiar en él.
- Un `.env` antiguo con `PROXY_DE_CONFIANZA` no hace nada: la variable se ignora y se aplica el valor por defecto.
