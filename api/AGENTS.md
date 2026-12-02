# api/

Express 5 + PostgreSQL (`pg`), TypeScript, ESM (`"module": "NodeNext"`: los imports relativos llevan `.js`).

```powershell
npm ci
npm run dev        # tsx watch src/server.ts (necesita DATABASE_URL y CLAVE_CIFRADO)
npm test           # tsx --test; las pruebas con base de datos solo si TEST_DATABASE_URL está definida
npm run tipos      # tsc --noEmit
npm run lint
npm run build      # esbuild → dist/server.js (empaqueta el núcleo @nucleo/…)
```

## Estructura

- `src/server.ts` arranca: migraciones, semillas de idiomas y `app.listen`. `src/app.ts` crea la app (las pruebas
  la usan sin abrir puerto).
- `src/db.ts`: pool y array `MIGRATIONS` (`{ id: "NNN_nombre", sql }`), aplicadas en orden al arrancar dentro de
  una transacción y apuntadas en `migraciones`. **Nunca se modifica una migración fusionada.**
- `src/rutas/`: un router por recurso (`auth`, `idiomas`, `perfiles`, `sesiones`). Validación de cuerpo y
  parámetros con zod; errores con la forma de `docs/API.md`.
- `src/dominio/`: lógica pura y probada sin base de datos (contexto del tutor, `registrarErrores`, normalización
  de claves de error).
- `src/ia/`: `proveedor.ts` (interfaz), `anthropic.ts`, `ollama.ts`, `falso.ts`, `esquemas.ts` (zod de las salidas
  estructuradas) y `prompts/<uso>/vN.md`. Ver ADR 0001.
- `src/cifrado.ts`: AES-256-GCM de las transcripciones (ADR 0003). `cifrar()`/`descifrar()` usan la clave que
  `server.ts` fija al arrancar.
- `src/config.ts`: variables de entorno validadas con zod. `src/errores.ts`: `ErrorApi` y `validar()`.
  `src/registro.ts`: registros de peticiones y de seguridad (sin datos personales).
- `src/auth.ts`: scrypt, sesiones (`ltech_sesion`), límite de intentos, `requiereSesion` y comprobación de
  `Origin` (ADR 0004). `src/contrasenas.ts`: política de contraseñas nuevas con la lista de `datos/`.
- `src/semillas.ts` carga `datos/idiomas/<codigo>.json` (idiomas, categorías de error y currículo) y
  `datos/categorias-generales.json` (ADR 0007). Ver `datos/LEEME.md`.
- Pruebas junto al código (`*.test.ts`). Las de integración (`integracion.test.ts`, utilidades en
  `src/pruebas/`) vacían el esquema de `TEST_DATABASE_URL`: nunca la apuntes a una base con datos.
- El núcleo compartido (`../web/src/lib`) se importa como `@nucleo/…` (ADR 0002).

## Reglas

- SQL siempre parametrizado. Nada de concatenar entrada del usuario.
- Los registros nunca llevan cuerpos de petición, cookies, tokens ni texto de una sesión. Solo método, ruta,
  estado, duración y códigos de error.
- Toda llamada a la IA pasa por `ProveedorIA`. Las pruebas usan `IA_PROVEEDOR=falso` y no salen a la red.
- Toda salida estructurada de la IA se valida con zod; si no valida, `502 ia_respuesta_invalida` y la sesión
  queda en `fallida` (se puede reintentar `finalizar`).
