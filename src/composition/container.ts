/**
 * Composition root da API: o unico lugar que conhece as classes concretas.
 *
 * Aqui se decide quais regras de anomalia existem, de onde vem cada dado e qual implementacao
 * atende cada porta. Controllers recebem servicos; servicos recebem portas. Trocar memoria por
 * SQLite/PostgreSQL, ou a transportadora simulada pela API dos Correios, acontece neste arquivo.
 *
 * Para criar uma regra de anomalia nova: escrever a classe em src/domain/anomalies/rules e
 * acrescenta-la em ANOMALY_RULES abaixo. So isso.
 */

import { AnomalyDetector } from '../domain/anomalies/AnomalyDetector';
import type { AnomalyRule } from '../domain/anomalies/AnomalyRule';
import { PredictiveDelayRiskRule } from '../domain/anomalies/rules/PredictiveDelayRiskRule';
import { RepeatedFailedAttemptsRule } from '../domain/anomalies/rules/RepeatedFailedAttemptsRule';
import { RouteDeviationRule } from '../domain/anomalies/rules/RouteDeviationRule';
import { StalledInTransitRule } from '../domain/anomalies/rules/StalledInTransitRule';
import { CarrierDetector } from '../domain/carriers/CarrierDetector';
import { CARRIER_PATTERNS } from '../domain/carriers/carrierPatterns';
import { NotificationPolicy } from '../domain/incidents/NotificationPolicy';
import { MOCK_SYSTEM_INCIDENTS } from '../seed/incidents';
import { MOCK_ORDERS } from '../seed/orders';
import { MOCK_TRIGGERS } from '../seed/triggers';
import { MOCK_TENANTS, MOCK_USERS } from '../seed/users';
import { AuthService } from '../application/AuthService';
import { IncidentsService } from '../application/IncidentsService';
import { OrdersService } from '../application/OrdersService';
import { TriggersService } from '../application/TriggersService';
import { WorkerStatusService } from '../application/WorkerStatusService';
import { AuthController } from '../controllers/AuthController';
import { IncidentsController } from '../controllers/IncidentsController';
import { OrdersController } from '../controllers/OrdersController';
import { TriggersController } from '../controllers/TriggersController';
import { WorkersController } from '../controllers/WorkersController';
import { createApp } from '../http/app';
import { TokenSigner } from '../http/TokenSigner';
import { ConsoleAlertPublisher } from '../integrations/ConsoleAlertPublisher';
import { CarrierRouterGateway } from '../integrations/CarrierRouterGateway';
import { DemoAwareCarrierGateway } from '../integrations/DemoAwareCarrierGateway';
import { LoggingCarrierGateway } from '../integrations/LoggingCarrierGateway';
import { ShopeeXpressGateway } from '../integrations/ShopeeXpressGateway';
import { SimulatedCarrierGateway } from '../integrations/SimulatedCarrierGateway';
import { UntrackedCarrierGateway } from '../integrations/UntrackedCarrierGateway';
import { InMemoryIncidentResolutionRepository } from '../repositories/InMemoryIncidentResolutionRepository';
import { InMemoryOrderRepository } from '../repositories/InMemoryOrderRepository';
import { InMemorySystemIncidentRepository } from '../repositories/InMemorySystemIncidentRepository';
import { InMemoryTriggerRepository } from '../repositories/InMemoryTriggerRepository';
import { InMemoryUserDirectory } from '../repositories/InMemoryUserDirectory';
import { InMemoryWorkerMonitor } from '../repositories/InMemoryWorkerMonitor';
import type {
  IAlertPublisher,
  ICarrierTrackingGateway,
  IIncidentResolutionRepository,
  IOrderRepository,
  ISystemIncidentRepository,
  ITriggerRepository,
  IUserDirectory,
} from '../repositories/ports';
import { openPostgres, seedPostgres } from '../repositories/postgres/database';
import { PostgresOrderRepository } from '../repositories/postgres/PostgresOrderRepository';
import {
  PostgresIncidentResolutionRepository,
  PostgresSystemIncidentRepository,
  PostgresTriggerRepository,
  PostgresUserDirectory,
} from '../repositories/postgres/PostgresRepositories';
import { openDatabase } from '../repositories/sqlite/database';
import { SqliteOrderRepository } from '../repositories/sqlite/SqliteOrderRepository';

/** Regras de anomalia ativas (RF04): as estrategias que o AnomalyDetector executa. */
const ANOMALY_RULES: readonly AnomalyRule[] = [
  new StalledInTransitRule(),
  new RepeatedFailedAttemptsRule(),
  new RouteDeviationRule(),
  new PredictiveDelayRiskRule(),
];

export interface BackendOptions {
  tokenSecret: string;
  /** Permite aos testes observar os alertas publicados. */
  alerts?: IAlertPublisher;
  /**
   * PostgreSQL (C2: "Banco de Dados"): todos os dados no banco. E o modo do `npm run dev`.
   * Tem prioridade sobre `databaseFile`.
   */
  databaseUrl?: string;
  /** Arquivo SQLite so das encomendas (modo antigo). Sem banco nenhum, tudo fica em memoria. */
  databaseFile?: string;
  /**
   * 'real' rastreia na transportadora de verdade os codigos cadastrados (os de demonstracao
   * seguem simulados). O padrao e 'simulado', para os testes nao dependerem de rede.
   */
  carriers?: 'real' | 'simulado';
}

function createDomain() {
  return {
    anomalies: new AnomalyDetector(ANOMALY_RULES),
    notifications: new NotificationPolicy(ANOMALY_RULES),
    carriers: new CarrierDetector(CARRIER_PATTERNS),
  };
}

function createOrderRepository(databaseFile?: string): IOrderRepository {
  if (!databaseFile) return new InMemoryOrderRepository(MOCK_ORDERS);
  return new SqliteOrderRepository(openDatabase(databaseFile), MOCK_ORDERS);
}

/**
 * Rastreio real: Shopee Xpress pela API dela. As demais transportadoras aceitas nao tem
 * integracao real ainda e nunca trazem movimentacao.
 * Exportado para o script `npm run rastrear` usar exatamente as mesmas pecas da API.
 */
export function createRealCarrierGateway(): ICarrierTrackingGateway {
  return new CarrierRouterGateway(
    { 'Shopee Xpress': new LoggingCarrierGateway(new ShopeeXpressGateway(), 'Shopee Xpress') },
    new UntrackedCarrierGateway(),
  );
}

function createTrackingGateway(mode: BackendOptions['carriers']): ICarrierTrackingGateway {
  const simulated = new SimulatedCarrierGateway();
  if (mode !== 'real') return simulated;
  return new DemoAwareCarrierGateway(createRealCarrierGateway(), simulated, MOCK_ORDERS.map((o) => o.code));
}

/**
 * Dados de infraestrutura de demonstracao (incidentes de webhook, fila de 128 eventos) so no
 * modo simulado. No modo real nao existe webhook nem fila ainda, entao a central e a barra
 * lateral mostram so o que de fato aconteceu.
 */
function createInfrastructureSeed(mode: BackendOptions['carriers']) {
  if (mode === 'real') return { systemIncidents: [], queueSize: 0 };
  return { systemIncidents: MOCK_SYSTEM_INCIDENTS, queueSize: 128 };
}

/** O que os servicos recebem, venha da memoria, do SQLite ou do PostgreSQL. */
interface DataRepositories {
  orders: IOrderRepository;
  triggers: ITriggerRepository;
  systemIncidents: ISystemIncidentRepository;
  resolutions: IIncidentResolutionRepository;
  users: IUserDirectory;
  close: () => Promise<void>;
}

/** Todos os dados no PostgreSQL. Empresas, usuarios e gatilhos entram na primeira execucao. */
async function createPostgresRepositories(url: string, options: BackendOptions): Promise<DataRepositories> {
  const pool = await openPostgres(url);
  const { systemIncidents } = createInfrastructureSeed(options.carriers);
  await seedPostgres(pool, {
    tenants: MOCK_TENANTS,
    users: MOCK_USERS,
    triggers: MOCK_TRIGGERS,
    orders: options.carriers === 'real' ? [] : MOCK_ORDERS,
    systemIncidents,
  });

  return {
    orders: new PostgresOrderRepository(pool),
    triggers: new PostgresTriggerRepository(pool),
    systemIncidents: new PostgresSystemIncidentRepository(pool),
    resolutions: new PostgresIncidentResolutionRepository(pool),
    users: new PostgresUserDirectory(pool),
    close: () => pool.end(),
  };
}

/** Sem PostgreSQL: encomendas em SQLite (se houver arquivo) ou em memoria, o resto em memoria. */
function createLocalRepositories(options: BackendOptions): DataRepositories {
  const { systemIncidents } = createInfrastructureSeed(options.carriers);

  return {
    orders: createOrderRepository(options.databaseFile),
    triggers: new InMemoryTriggerRepository(MOCK_TRIGGERS),
    systemIncidents: new InMemorySystemIncidentRepository(systemIncidents),
    resolutions: new InMemoryIncidentResolutionRepository(systemIncidents.filter((i) => i.resolved)),
    users: new InMemoryUserDirectory(MOCK_USERS, MOCK_TENANTS),
    close: async () => {},
  };
}

async function createRepositories(options: BackendOptions) {
  const data = options.databaseUrl
    ? await createPostgresRepositories(options.databaseUrl, options)
    : createLocalRepositories(options);
  const { queueSize } = createInfrastructureSeed(options.carriers);

  return {
    ...data,
    workers: new InMemoryWorkerMonitor({ lastSyncAt: new Date(), queueSize }),
    // As contas de teste exibidas no login sao texto da tela, nao dado do banco.
    demoAccounts: new InMemoryUserDirectory(MOCK_USERS, MOCK_TENANTS),
  };
}

async function createServices(options: BackendOptions) {
  const domain = createDomain();
  const repos = await createRepositories(options);

  const orders = new OrdersService({
    ...domain,
    orders: repos.orders,
    triggers: repos.triggers,
    workers: repos.workers,
    tracking: createTrackingGateway(options.carriers),
    alerts: options.alerts ?? new ConsoleAlertPublisher(),
  });
  const incidents = new IncidentsService({
    orders: repos.orders,
    systemIncidents: repos.systemIncidents,
    resolutions: repos.resolutions,
    triggers: repos.triggers,
    anomalies: domain.anomalies,
    notifications: domain.notifications,
  });

  return { repos, orders, incidents };
}

/** Monta a API. Assincrono porque abrir o banco e criar as tabelas leva uma ida a rede. */
export async function createBackend(options: BackendOptions) {
  const { repos, orders, incidents } = await createServices(options);
  const signer = new TokenSigner(options.tokenSecret);

  const app = createApp(
    {
      auth: new AuthController(new AuthService(repos.users), signer, repos.demoAccounts),
      orders: new OrdersController(orders),
      incidents: new IncidentsController(incidents),
      triggers: new TriggersController(new TriggersService(repos.triggers)),
      workers: new WorkersController(new WorkerStatusService(repos.workers)),
    },
    signer,
  );

  return { app, close: repos.close };
}
