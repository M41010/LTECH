/**
 * La lógica pura es la misma que la de la web y la API: se importa del núcleo (web/src/lib, ADR 0002) como
 * `@nucleo/…`, en lugar de copiarla. Metro no sigue los `paths` del tsconfig fuera del proyecto, así que el alias se
 * resuelve aquí (igual que en ATIAS).
 */
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
const nucleo = path.resolve(__dirname, "../web/src/lib");
config.watchFolders = [...(config.watchFolders ?? []), nucleo];

const resolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const destino = moduleName.startsWith("@nucleo/") ? path.join(nucleo, moduleName.slice("@nucleo/".length)) : moduleName;
  return (resolveRequest ?? context.resolveRequest)(context, destino, platform);
};

module.exports = config;
