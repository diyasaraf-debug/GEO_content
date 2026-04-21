FROM node:25-slim

WORKDIR /app

COPY package.json ./
COPY src ./src
COPY python ./python
COPY README.md BUILD_PLAN.md ./

RUN mkdir -p /app/storage

ENV PORT=3000
ENV HOST=0.0.0.0
ENV SQLITE_PATH=/app/storage/webops.db

EXPOSE 3000

CMD ["node", "src/server.ts"]
