# 0020. Verificación del proveedor de IA real

- **Fecha:** 2026-12-03
- **Estado:** aceptada (PR `ia-verificacion`). Completa el [ADR 0001](0001-proveedor-de-ia-intercambiable.md).

## Contexto

La app solo había funcionado con el proveedor `falso`: nadie había hecho una llamada real a Anthropic ni a Ollama. Un
error de forma (un parámetro, una cabecera, un JSON Schema que la API no admite) aparecería en la primera sesión de
verdad, como un `502 ia_no_disponible` sin más pistas, y cada intento cuesta dinero.

## Decisión

- Cada parámetro de los adaptadores se ha comprobado contra la documentación oficial actual y los tipos del SDK
  instalado (lista en la PR). `api/src/ia/proveedores-contrato.test.ts` lo fija: el SDK oficial y `fetch` hablan con un
  servidor HTTP local, y se comprueban la petición exacta (ruta, cabeceras, cuerpo), la lectura de respuestas con la
  forma documentada (SSE con `thinking`, *fallback* a mitad, rechazo, `max_tokens`, errores 4xx/529 y reintentos del
  SDK; NDJSON de Ollama) y que los cinco esquemas de salida estructurada cumplen las limitaciones de JSON Schema.
- **Degradar en vez de fallar** donde la API puede no admitir algo: si un 400 nombra los *fallbacks* (beta), se repite
  sin ellos y el proceso no los vuelve a pedir; si un modelo de Ollama rechaza `think`, igual.
- Las restricciones que no admite la salida estructurada (longitudes, `minItems` > 1, máximos) se quitan del esquema y
  se anotan en su `description`, como hacen los ayudantes del SDK; zod las sigue imponiendo.
- Tokens: con *fallback*, se suman todos los intentos de `usage.iterations` (cada uno se factura).
- Ollama: `options.num_ctx` configurable (`OLLAMA_CONTEXTO`, 16384 por defecto), porque el contexto por defecto recorta
  el prompt sin avisar; `keep_alive` de 30 minutos; `think: false` en la conversación; el esquema también en el prompt
  y `temperature: 0` en las salidas estructuradas, como recomienda su documentación.
- Errores de facturación (402, límite de gasto, sin saldo) con su propio mensaje. En los registros, además, el tipo, el
  código y el `request-id` de Anthropic; nunca el mensaje del proveedor.
- `node scripts/probar-ia.mjs` hace una llamada de conversación y una estructurada con el adaptador de la API y
  escribe el modelo, la latencia y los tokens; si falla, enseña la respuesta del proveedor en la consola de quien lo
  ejecuta. `--docker` lo ejecuta dentro del contenedor `api`, con su configuración.

## Consecuencias

- La primera prueba real cuesta céntimos y un minuto, y su fallo dice qué arreglar.
- Si la documentación cambia (una beta nueva, otra versión de la API), las pruebas de contrato son el sitio que hay
  que actualizar a la vez que el adaptador.
