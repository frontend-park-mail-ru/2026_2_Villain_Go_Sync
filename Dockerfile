FROM node:24-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
# npm ci запускает prepare, который собирает локальные пакеты.
COPY packages/ ./packages/
RUN npm ci

COPY babel.config.json tsconfig*.json webpack.config.js ./
COPY src/ ./src/
COPY public/ ./public/
ARG API_URL=/api
RUN npm run build

FROM nginx:stable-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/ /srv/hirenoon/
EXPOSE 8000
