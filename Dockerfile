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
ENV PORT=4000
ENV WEB_PORT=3000
ENV DATA_DIR=/app/data
ENV API_URL=http://127.0.0.1:4000

EXPOSE 3000 4000
CMD ["npm", "run", "start"]
