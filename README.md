# UNIRASTRO — API Backend

API do UNIRASTRO, SaaS multi-tenant de rastreamento proativo de encomendas. Atende a
[Aplicação Web](https://github.com/Mateushartelt/unirastro) (React/Vite), que fala com ela por
REST/JSON.

Node.js 22 + Express 5 + TypeScript + **PostgreSQL 16**, os dois em containers Docker. Empresas, usuários,
encomendas, linha do tempo, gatilhos e incidentes ficam no banco; fila, cache e worker são a
próxima etapa.

## Como rodar

**Tudo no Docker (só precisa do Docker):** banco e API sobem juntos, com a versão do Node
fixada na imagem.

```bash
npm run docker:up     # gera a imagem da API e sobe banco + API em http://localhost:3333/api
npm run docker:logs   # log da API: as chamadas à Shopee aparecem aqui
npm run docker:down   # para tudo (os dados ficam no volume)
```

**Para desenvolver (Node 22 + Docker):** só o banco no Docker e a API na máquina, recarregando
a cada mudança no código.

```bash
npm install
npm run db:up      # sobe só o PostgreSQL no Docker
npm run dev        # http://localhost:3333/api (porta em API_PORT)
```

Os dois jeitos usam a porta 3333: rode um ou outro. Para subir o container da API em outra
porta do computador, use `API_HOST_PORT=3334 npm run docker:up`.

Na primeira execução a API cria as tabelas (`db/schema.sql`) e grava as empresas, os usuários
(senha em hash) e os gatilhos. Se o PostgreSQL não estiver no ar, ela para com uma mensagem
dizendo para rodar `npm run db:up`.

Para usar com o painel, suba a Aplicação Web com `VITE_API_URL=/api` (o Vite encaminha `/api`
para a porta 3333). As contas de demonstração estão em `GET /api/demo-accounts`.

```bash
npm test                  # todos os testes (node:test)
npm run test:unit         # regras de negócio, sem HTTP nem banco
npm run test:integration  # SQLite real + requisições HTTP
npm run test:postgres     # PostgreSQL real (precisa de npm run db:up; usa o banco unirastro_test)
npm run typecheck
npm run arch       # falha se algum import furar as camadas do C3
```

| Variável | Padrão | Uso |
| --- | --- | --- |
| `API_PORT` | `3333` | porta da API |
| `TOKEN_SECRET` | `unirastro-dev-secret` | segredo HMAC dos tokens; obrigatório trocar fora do desenvolvimento |
| `DATABASE` | `postgres` | `postgres`, `sqlite` (só encomendas, em `data/unirastro.db`) ou `memoria` |
| `DATABASE_URL` | `postgres://unirastro:unirastro@localhost:5432/unirastro` | conexão com o PostgreSQL do `docker-compose.yml` |
| `CARRIER_GATEWAY` | `real` | `real` rastreia os códigos cadastrados na transportadora de verdade; `simulado` usa só a transportadora simulada |

## Docker

O `docker-compose.yml` tem dois serviços, os containers do C2:

| Serviço | Imagem | Porta | O que faz |
| --- | --- | --- | --- |
| `postgres` | `postgres:16.4-alpine` | 5432 | o banco, com os dados no volume `unirastro-pgdata` |
| `api` | gerada pelo [`Dockerfile`](Dockerfile) (`node:22.23.2-alpine`) | 3333 | a API; só sobe depois que o banco está saudável |

Dentro da rede do Docker a API acha o banco pelo nome do serviço (`postgres:5432`), não por
`localhost`. A imagem da API leva só o código e as dependências (`.dockerignore` deixa de fora
`node_modules`, `data/`, testes e `.git`) e roda sem usuário root.

## Banco de dados

PostgreSQL 16 no Docker (`docker-compose.yml`), com os dados num volume: parar o container não
apaga nada. O esquema está em [`db/schema.sql`](db/schema.sql) e é aplicado pela API a cada
inicialização (todo comando é `IF NOT EXISTS`).

| Tabela | O que guarda |
| --- | --- |
| `tenants` | as empresas clientes (multi-tenant, RF10) |
| `users` | contas, papel e **hash scrypt da senha** (a senha nunca é gravada) |
| `orders` | encomendas (RF01); o código é único por empresa |
| `tracking_events` | a linha do tempo (RF03), um evento da transportadora por linha; sai junto com a encomenda |
| `notification_triggers` | gatilhos de notificação (RF05) |
| `incident_resolutions` | incidentes marcados como resolvidos (RF06) |
| `system_incidents` | incidentes de infraestrutura (vazia no modo real) |

```bash
npm run db:psql            # abre o psql no container (ex.: \dt, SELECT * FROM orders;)
npm run db:down            # para só o container do banco
npm run db:migrar-sqlite   # copia as encomendas do SQLite antigo (data/unirastro.db) para o PostgreSQL
```

Os repositórios do PostgreSQL (`src/repositories/postgres/`) implementam as mesmas portas de
`ports.ts` que os de memória e SQLite. Trocar de banco foi uma mudança no composition root;
os serviços só passaram a esperar (`await`) as portas, que ficaram assíncronas.

## Rastreio real

Com `CARRIER_GATEWAY=real` (o padrão do `npm run dev`), cada código cadastrado no painel é
consultado de verdade na transportadora:

| Transportadora | Formato | Integração |
| --- | --- | --- |
| Shopee Xpress | `BR` + 12 dígitos + letra | API pública da Shopee Xpress (spx.com.br) — `ShopeeXpressGateway` |
| Total Express | `TE` + 12 dígitos | sem integração real — `UntrackedCarrierGateway` nunca traz movimentação |

**Correios, Jadlog e Loggi não são aceitos no cadastro.** O agregador gratuito Melhor Rastreio
não devolveu nenhum evento para um código real dos Correios (ele só mostra códigos que alguém já
cadastrou na plataforma dele), e os sites de rastreio dessas transportadoras exigem verificação
humana. A única fonte confiável é a API oficial de cada uma, que exige contrato.

O `CarrierRouterGateway` escolhe a integração pela transportadora. Ligar a API oficial de uma
transportadora é escrever outra classe que implemente `ICarrierTrackingGateway`, devolver o
formato dela a `CARRIER_PATTERNS` e acrescentar uma linha no composition root, sem tocar no
`OrdersService`.

- O cadastro importa todo o histórico que a transportadora já tem; "Atualizar status" traz só
  os eventos novos.
- Sempre que chegam eventos (no cadastro ou em "Atualizar status"), o histórico é reprocessado
  pelas regras de anomalia: as paradas longas que a encomenda teve no caminho aparecem na central
  como incidentes **históricos**, já encerrados.
- As encomendas de demonstração continuam na transportadora simulada
  (`DemoAwareCarrierGateway`), porque os códigos delas não existem de verdade.
- Transportadora fora do ar: o cadastro é aceito assim mesmo; a consulta devolve **502**.
- Cada consulta real aparece no terminal da API (`LoggingCarrierGateway`), por exemplo
  `[Shopee Xpress] Shopee Xpress BR262730058243Y -> 3 evento(s) novo(s), status "Em trânsito" (431 ms)`.
- Para consultar um código sem subir nada: `npm run rastrear -- BR262730058243Y`.

Testado com uma encomenda real da Shopee Xpress em 23/11/2026; a resposta gravada (sem
endereços) está em `test/fixtures/` e o print/log em `docs/evidencias/` do repositório do painel.

## Rotas

Todas devolvem o envelope `{ success, message, errors, data }`. A empresa (tenant) vem sempre
do token, nunca de parâmetro enviado pelo cliente.

| Método | Rota | Permissão |
| --- | --- | --- |
| POST | `/api/auth/login` · `/api/auth/logout` | pública |
| GET | `/api/demo-accounts` | pública |
| GET | `/api/encomendas` · `/api/encomendas/:code` | autenticado |
| POST | `/api/encomendas` | `createOrders` |
| POST | `/api/encomendas/:code/consultar` | autenticado |
| GET | `/api/incidentes` | autenticado |
| POST | `/api/incidentes/:id/resolver` · `/reabrir` | `resolveIncidents` |
| GET | `/api/gatilhos` | autenticado |
| PATCH | `/api/gatilhos/:id` | `editTriggers` |
| GET | `/api/workers/status` | autenticado |

Status: 200, 201 (cadastro), 400 (validação), 401 (sem token ou credencial inválida), 403
(papel sem permissão), 404, 502 (transportadora não respondeu).

## Arquitetura

As pastas são os componentes do C3 do container API Backend:

```
src/
  http/           app Express, envelope, token JWT (HS256), authenticate/authorize
  controllers/    traduzem HTTP <-> caso de uso; nenhuma regra de negócio
  application/    serviços de aplicação: só orquestram domínio + portas
  repositories/   ports.ts (interfaces) + repositórios PostgreSQL (postgres/), SQLite (sqlite/) e em memória
  integrations/   transportadora simulada, publicador de alertas
  composition/    composition root: o único lugar que instancia classes concretas
  domain/         regras puras: anomalias, transportadoras, cadastro, incidentes, permissões
  types/          modelo de domínio
  seed/           empresas, usuários e gatilhos iniciais + dados de demonstração
db/schema.sql     tabelas do PostgreSQL
```

O domínio é o mesmo conjunto de regras da Aplicação Web: o painel mostra e a API aplica as
mesmas anomalias, os mesmos formatos de código e a mesma matriz de permissões. Se uma regra
mudar, ela muda nos dois repositórios.

### SOLID

- **S** — `OrdersService` só orquestra; validação no domínio, persistência no repositório,
  HTTP no controller.
- **O** — regra de anomalia nova = classe nova + uma linha em `ANOMALY_RULES`; banco real =
  repositório novo que implementa `ports.ts`.
- **L** — toda implementação cumpre a porta inteira; falha é um `Result`, nunca exceção.
- **I** — portas pequenas por papel (`IWorkerActivityRecorder` × `IWorkerStatusReader`).
- **D** — serviços recebem interfaces pelo construtor; `test/ordersService.test.ts` troca a
  transportadora e o publicador por dublês sem tocar no serviço.

### Padrão de projeto: Strategy

`AnomalyRule` é a interface Strategy; `StalledInTransitRule`, `RepeatedFailedAttemptsRule`,
`RouteDeviationRule` e `PredictiveDelayRiskRule` são as estratégias concretas;
`AnomalyDetector` é o Context, que recebe as regras e aplica cada uma; o composition root
escolhe quais estão ativas.

O diagrama de sequência do cadastro de encomenda e o modelo C4 completo estão no README da
[Aplicação Web](https://github.com/Mateushartelt/unirastro).
