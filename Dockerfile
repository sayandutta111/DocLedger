FROM node:24-slim AS base
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json

RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV API_PORT=4000
ENV DATA_DIR=/app/data
ENV API_URL=http://127.0.0.1:4000

EXPOSE 3000
CMD ["sh", "-c", "node apps/api/dist/index.js & node node_modules/next/dist/bin/next start apps/web -p ${PORT:-3000}"]
