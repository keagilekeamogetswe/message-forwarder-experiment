FROM node:22-alpine
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --include=dev

COPY tsconfig.json ./
COPY server ./server

ENV NODE_ENV=production
EXPOSE 4000 50052
CMD ["npm", "run", "serve:websocket"]
