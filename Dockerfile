FROM node:24-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.build.json ./
COPY scripts ./scripts
COPY public ./public
COPY src ./src
RUN npm run build

FROM node:24-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --from=build /app/dist ./dist
COPY htools.config.example.json ./

ENV NODE_ENV=production
ENV HTOOLS_HOST=0.0.0.0
ENV HTOOLS_PORT=3030
ENV HTOOLS_BLOB_DIR=/data/htools

RUN mkdir -p /data/htools && chown -R node:node /app /data/htools

USER node

EXPOSE 3030

CMD ["node", "dist/server/index.js"]
