# Imagen de la API. Se construye con la raíz del repositorio como contexto (compose.yaml), porque empaqueta el
# núcleo compartido de web/src/lib (ADR 0002). Solo se copian api/ y web/src/lib/ (ver .dockerignore).
#   docker build -f api/Dockerfile --target produccion .

# Imagen base fijada por su huella: un cambio en Docker Hub no entra sin pasar por aquí.
FROM node:24.23.0-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS base

FROM base AS deps
# Misma ruta relativa que en el repositorio: api/ junto a web/src/lib/, para que @nucleo/* resuelva igual.
WORKDIR /app/api
COPY api/package.json api/package-lock.json ./
# Sin scripts de instalación: ninguna dependencia ejecuta código al instalarse.
RUN npm ci --ignore-scripts

# Desarrollo y pruebas (compose.dev.yaml, compose.test.yaml): tsx con el código fuente.
FROM deps AS desarrollo
ENV NODE_ENV=development
COPY api/ ./
COPY web/src/lib/ /app/web/src/lib/
RUN chown -R node:node /app
USER node
EXPOSE 4000
CMD ["npm", "run", "dev"]

FROM deps AS build
COPY api/ ./
COPY web/src/lib/ /app/web/src/lib/
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM base AS produccion
ENV NODE_ENV=production
# Fuera npm, npx, yarn y corepack: en producción solo hace falta node, y son código que se puede atacar.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
WORKDIR /app/api
# El código es de root y el proceso, de node: no puede modificarse a sí mismo. El núcleo ya va dentro de dist/.
COPY --from=build /app/api/package.json ./
COPY --from=build /app/api/node_modules ./node_modules
COPY --from=build /app/api/dist ./dist
# Idiomas, categorías y la lista de contraseñas filtradas (con su licencia): el código los busca en ../datos.
COPY --from=build /app/api/datos ./datos
# Prompts versionados: se leen en tiempo de ejecución, y desde dist/server.js se buscan en ../src/ia/prompts.
COPY --from=build /app/api/src/ia/prompts ./src/ia/prompts
USER node
EXPOSE 4000
CMD ["node", "--enable-source-maps", "dist/server.js"]
