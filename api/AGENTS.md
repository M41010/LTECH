# api/

Express 5 + PostgreSQL (`pg`), TypeScript, ESM. Resolución `bundler` (la ejecuta tsx y la empaqueta esbuild;
ADR 0002), pero los imports relativos siguen llevando `.js`.

```powershell
npm ci
npm run dev        # tsx watch src/server.ts (necesita DATABASE_URL y CLAVE_CIFRADO; IA_PROVEEDOR=falso sin clave)
npm test           # tsx --test; las pruebas con base de datos solo si TEST_DATABASE_URL está definida
npm run tipos      # declaraciones del núcleo en .nucleo-tipos/ + tsc -p tsconfig.tipos.json
npm run lint
npm run build      # esbuild → dist/server.js (empaqueta el núcleo @nucleo/…)
```

## Estructura

- `src/server.ts` arranca: migraciones, semillas de idiomas y `app.listen`. `src/app.ts` crea la app (las pruebas
  la usan sin abrir puerto).
- `src/db.ts`: pool y array `MIGRATIONS` (`{ id: "NNN_nombre", sql }`), aplicadas en orden al arrancar dentro de
  una transacción y apuntadas en `migraciones`. **Nunca se modifica una migración fusionada.**
- `src/rutas/`: un router por recurso (`auth`, `cuenta`: la cuenta propia, `admin`: invitaciones y cuentas, solo `admin`
  (ADR 0016), `idiomas`, `perfiles`, `sesiones`, `tarjetas`; `voz`: capacidades,
  transcripción y lectura en voz alta, ADR 0013). Validación de cuerpo y
  parámetros con zod; errores con la forma de `docs/API.md`.
- `src/servicios/`: consultas y orquestación de `perfiles` (también el currículo: listar, elegir unidad y avanzar tras
  una lección, y la reevaluación periódica: cuándo toca y posponerla, ADR 0015), `sesiones` (abrir, turnos, finalizar; conversación, lección y evaluación) y `tarjetas`
  (pendientes, lista, repaso y borrado), `invitaciones` (ADR 0016), `exportacion` («descargar mis datos», por partes) y `progreso` (racha y panel de progreso, solo SQL sobre columnas en claro).
  Las llamadas
  a la IA nunca van dentro de una transacción.
- `src/dominio/`: lógica pura y probada sin base de datos (`contexto.ts`: variables de los prompts y
  transcripción; `errores.ts`: `registrarErrores`, normalización de claves de error; `tarjetas.ts`: filas de tarjetas ↔ FSRS del
  núcleo y lo que se guarda de cada repaso; `leccion.ts`: la lección generada → primer mensaje del tutor, ADR 0012;
  `zona.ts`: validación de la zona horaria IANA del usuario).
- `src/ia/`: `proveedor.ts` (interfaz y errores), `anthropic.ts`, `ollama.ts`, `falso.ts`, `index.ts` (elige por
  `IA_PROVEEDOR`), `esquemas.ts` (zod de las salidas estructuradas y su JSON Schema), `prompts.ts` (cargador) y
  `prompts/<uso>/vN.md`. Ver ADR 0001. La versión activa de cada prompt está en `PROMPTS` (`prompts.ts`).
- `src/voz/servicio.ts`: cliente HTTP del servicio `voz` (`VOZ_URL`; sin ella, desactivado) que traduce sus errores a
  los de la API. `src/dominio/voz.ts`: palabras dudosas y lo que se cuenta a los prompts. Los límites de voz van con
  `LimitesIA` y `RECURSO_VOZ` (`uso_voz`). Las pruebas usan un servicio falso (`src/pruebas/voz.ts`), nunca el real.
- `src/cifrado.ts`: AES-256-GCM con AAD `tabla:columna:id` (formato `v2`; `v1` solo se lee) y la lista
  `CIFRADAS` de columnas cifradas (ADR 0003). `src/recifrado.ts` pasa a `v2` al arrancar lo que quede. Usan la clave que
  `server.ts` fija al arrancar.
- `src/config.ts`: variables de entorno validadas con zod. `src/errores.ts`: `ErrorApi` y `validar()`.
  `src/registro.ts`: registros de peticiones y de seguridad (sin datos personales).
- `src/cli/crear-invitacion.ts`: invitación desde la consola (esbuild lo empaqueta como `dist/crear-invitacion.js`; desde la
  raíz, `node scripts/crear-invitacion.mjs`). `src/cli/probar-ia.ts`: una llamada de conversación y una estructurada al
  proveedor real (`dist/probar-ia.js`; desde la raíz, `node scripts/probar-ia.mjs`, ADR 0020).
- `src/auth.ts`: scrypt, sesiones (cookie `ltech_sesion` de la web o `Authorization: Bearer` de la app, con su tipo y
  sus plazos), límite de intentos (`LimitadorIntentos`, en la tabla `limites`), `requiereSesion`, `requiereAdmin` (roles, ADR 0016) y comprobación de `Origin` (ADR 0004 y 0014). `src/contrasenas.ts`: política de contraseñas nuevas con la lista de `datos/`.
- `src/limites.ts`: la tabla `limites` (ADR 0019): huellas HMAC de las claves (`huellaLimite`), plazo con fallo cerrado
  (`conPlazo`, 503), huecos de concurrencia con concesión renovable (`reservarHueco`: IA, voz y turno de cada sesión) y
  `purgarLimites`. Todo con el reloj de PostgreSQL (`now()`); las pruebas mueven el tiempo con `adelantarLimites`. Ningún
  límite que mande vive en memoria: quien reserva un hueco espera a liberarlo antes de responder. `src/escudo.ts`: solo una
  barrera previa en memoria (30 `POST` por minuto e IP a `/api/auth`, `429 demasiadas_peticiones`).
- `src/semillas.ts` carga `datos/idiomas/<codigo>.json` (idiomas, categorías de error y currículo) y
  `datos/categorias-generales.json` (ADR 0007). Ver `datos/LEEME.md`.
- Pruebas junto al código (`*.test.ts`). Las de integración (`integracion.test.ts`, `integracion-tutor.test.ts`,
  `integracion-tarjetas.test.ts`, `integracion-leccion.test.ts`, `integracion-limites-ia.test.ts`, `integracion-voz.test.ts`,
  `integracion-progreso.test.ts`, `integracion-movil.test.ts`, `integracion-reevaluacion.test.ts`,
  `integracion-cuentas.test.ts`, `ia/proveedores-contrato.test.ts` (los adaptadores de IA contra un servidor HTTP local, sin red), `integracion-aislamiento.test.ts` (ningún endpoint da lo de otra cuenta),
  `integracion-limites.test.ts` (límites en PostgreSQL: a la vez, tras un reinicio, fallo cerrado; `limitadorDePrueba` da
  un limitador con su propio espacio),
  utilidades en `src/pruebas/`) vacían el esquema de `TEST_DATABASE_URL`: nunca la apuntes a una base con datos.
- El núcleo compartido (`../web/src/lib`) se importa como `@nucleo/…` (ADR 0002).

## Reglas

- SQL siempre parametrizado. Nada de concatenar entrada del usuario.
- Los registros nunca llevan cuerpos de petición, cookies, tokens ni texto de una sesión. Solo método, ruta,
  estado, duración y códigos de error.
- Toda llamada a la IA pasa por `ProveedorIA`. Las pruebas usan `IA_PROVEEDOR=falso` y no salen a la red.
- Toda salida estructurada de la IA se valida con zod; si no valida, `502 ia_respuesta_invalida` y la sesión
  queda en `fallida` (se puede reintentar `finalizar`).
