/**
 * Arranque de la API: configuración, cifrado, lista de contraseñas, migraciones, semillas de idiomas y escucha.
 * Cualquier fallo aquí detiene el proceso con un mensaje claro: mejor no arrancar que arrancar a medias.
 */
import { createServer } from "node:http";
import { crearApp, mantenerConexiones, mensajeErrorPuerto } from "./app.js";
import { obtenerHashFicticio, purgarSesionesCaducadas } from "./auth.js";
import { iniciarCifrado } from "./cifrado.js";
import { purgarLimites } from "./limites.js";
import { cargarConfig } from "./config.js";
import { cargarListaContrasenas } from "./contrasenas.js";
import { crearPool, migrar } from "./db.js";
import { crearProveedorIA, describirIA } from "./ia/index.js";
import { cargarPromptsActivos } from "./ia/prompts.js";
import { migrarCifrado } from "./recifrado.js";
import { purgarInvitaciones } from "./servicios/invitaciones.js";
import { crearServicioVoz } from "./voz/servicio.js";
import { cargarSemillas, leerSemillas } from "./semillas.js";

const MS_ENTRE_PURGAS = 60 * 60 * 1000;

async function arrancar(): Promise<void> {
  const config = cargarConfig();
  iniciarCifrado(config.claveCifrado);
  // Ya: si falta en la imagen, mejor no arrancar que fallar al crear una cuenta.
  cargarListaContrasenas();
  // El hash contra el que se compara un correo que no existe, ya calculado: si no, el primer intento con un correo
  // inexistente tardaría el doble (dos scrypt) y diría que el correo no existe.
  await obtenerHashFicticio();
  // Las semillas se validan antes de tocar la base de datos.
  const semillas = leerSemillas();
  // Los prompts también: si falta uno o tiene una variable mal escrita, no se arranca.
  cargarPromptsActivos();
  const ia = crearProveedorIA(config.ia);

  const pool = crearPool(config.urlBaseDatos);
  const aplicadas = await migrar(pool);
  if (aplicadas.length) console.log(`Migraciones aplicadas: ${aplicadas.join(", ")}`);
  // Lo cifrado en v1 o guardado en claro antes de cifrarse pasa a v2 (ADR 0003). Sin nada pendiente, no hace nada.
  const recifrados = await migrarCifrado(pool);
  if (Object.keys(recifrados).length) console.log(`Valores pasados a cifrado v2: ${JSON.stringify(recifrados)}`);
  await cargarSemillas(pool, semillas);
  console.log(`Idiomas cargados: ${semillas.idiomas.map((i) => i.codigo).join(", ")}`);

  const purgar = () =>
    Promise.all([purgarSesionesCaducadas(pool), purgarInvitaciones(pool), purgarLimites(pool)]).catch((error: unknown) =>
      console.error("Fallo al purgar sesiones, invitaciones o límites caducados", error),
    );
  void purgar();
  const temporizador = setInterval(() => void purgar(), MS_ENTRE_PURGAS);

  const app = crearApp({
    pool,
    origenesPermitidos: config.origenesPermitidos,
    registroAbierto: config.registroAbierto,
    tokenPrimeraCuenta: config.tokenPrimeraCuenta,
    cookieSegura: config.cookieSegura,
    proxiesDeConfianza: config.proxiesDeConfianza,
    ia,
    erroresSesionesParaSuperar: config.erroresSesionesParaSuperar,
    diasReevaluacion: config.diasReevaluacion,
    limitesIA: config.limitesIA,
    voz: crearServicioVoz(config.voz?.url),
    ...(config.voz ? { limitesVoz: { llamadasDiarias: config.voz.peticionesDiarias }, maxBytesAudio: config.voz.maxBytesAudio } : {}),
  });
  console.log(`Proveedor de IA: ${describirIA(config.ia)}`);
  console.log(config.voz ? `Voz: activada (${config.voz.url})` : "Voz: desactivada (sin VOZ_URL)");
  // Sin app.listen: su callback también se llama si no puede abrir el puerto, y diría «escuchando» sin estarlo.
  const servidor = mantenerConexiones(createServer(app));
  await new Promise<void>((resolve, reject) => {
    servidor.once("error", reject);
    servidor.listen(config.puerto, () => {
      servidor.off("error", reject);
      resolve();
    });
  }).catch((error: unknown) => {
    throw new Error(mensajeErrorPuerto(error, config.puerto), { cause: error });
  });
  console.log(`API de LTECH escuchando en el puerto ${config.puerto}`);

  for (const senal of ["SIGTERM", "SIGINT"] as const) {
    process.once(senal, () => {
      clearInterval(temporizador);
      servidor.close(() => void pool.end().finally(() => process.exit(0)));
    });
  }
}

arrancar().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
