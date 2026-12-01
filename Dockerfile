# Imagem da API do UNIRASTRO (C2: "API Backend — Node.js / Express").
#
# A versao do Node fica fixada aqui: a API roda igual em qualquer maquina, sem depender do Node
# instalado nela. O banco nao entra na imagem; ele e o servico "postgres" do docker-compose.yml.

FROM node:22.23.2-alpine

WORKDIR /app

# Dependencias primeiro: enquanto package*.json nao mudar, o Docker reaproveita esta camada.
COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
COPY db ./db

ENV NODE_ENV=production \
    API_PORT=3333

EXPOSE 3333

# Sem privilegio de root dentro do container.
USER node

CMD ["npm", "start"]
