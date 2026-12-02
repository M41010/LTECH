import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Pruebas del núcleo y del cliente: lógica sin interfaz, así que basta el entorno de Node (fetch,
// Response, ReadableStream y TextDecoder vienen de serie).
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
