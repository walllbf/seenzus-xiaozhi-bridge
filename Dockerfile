FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build
RUN npm prune --omit=dev

FROM node:22-alpine
RUN addgroup -S bridge && adduser -S -G bridge bridge
WORKDIR /app
COPY --from=build --chown=bridge:bridge /app/node_modules ./node_modules
COPY --from=build --chown=bridge:bridge /app/dist ./dist
COPY --chown=bridge:bridge package.json ./
RUN mkdir /data && chown bridge:bridge /data
USER bridge
VOLUME ["/data"]
ENTRYPOINT ["node", "dist/src/index.js"]
