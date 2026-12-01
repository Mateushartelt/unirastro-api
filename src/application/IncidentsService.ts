/**
 * Central de incidentes (RF04, RF06).
 *
 * Incidentes sao derivados das encomendas a cada consulta (funcoes puras de
 * src/domain/incidents). O que persiste e so a decisao humana de resolver.
 */

import type { AnomalyDetector } from '../domain/anomalies/AnomalyDetector';
import {
  compareIncidents,
  incidentsFromOrder,
  pastIncidentsFromOrder,
} from '../domain/incidents/incidents';
import type { NotificationPolicy } from '../domain/incidents/NotificationPolicy';
import type { Incident } from '../types';
import type {
  IIncidentResolutionRepository,
  IOrderRepository,
  ISystemIncidentRepository,
  ITriggerRepository,
} from '../repositories/ports';
import { success, type Result } from './result';

export interface IncidentsServiceDeps {
  orders: IOrderRepository;
  systemIncidents: ISystemIncidentRepository;
  resolutions: IIncidentResolutionRepository;
  triggers: ITriggerRepository;
  anomalies: AnomalyDetector;
  notifications: NotificationPolicy;
}

export class IncidentsService {
  private readonly deps: IncidentsServiceDeps;

  constructor(deps: IncidentsServiceDeps) {
    this.deps = deps;
  }

  async list(tenantId: string): Promise<Result<Incident[]>> {
    const { orders, systemIncidents, resolutions, triggers, anomalies, notifications } = this.deps;

    const now = new Date();
    const [activeTriggers, resolved, tenantOrders, systemList] = await Promise.all([
      triggers.list(),
      resolutions.listResolved(tenantId),
      orders.listByTenant(tenantId),
      systemIncidents.listByTenant(tenantId),
    ]);
    const resolvedIds = new Set(resolved);
    const context = {
      now,
      isResolved: (id: string) => resolvedIds.has(id),
      wasNotified: (rule: string) => notifications.wasNotified(rule, activeTriggers),
    };

    const derived = tenantOrders.flatMap((order) => [
        ...incidentsFromOrder(order, anomalies.detect(order, now), context),
        ...pastIncidentsFromOrder(order, context),
      ]);

    const system = systemList.map((i) => ({ ...i, resolved: context.isResolved(i.id) }));

    return success([...derived, ...system].sort(compareIncidents));
  }

  async resolve(tenantId: string, id: string): Promise<Result<null>> {
    await this.deps.resolutions.markResolved(tenantId, id);
    return success(null, 'Incidente marcado como resolvido');
  }

  async reopen(tenantId: string, id: string): Promise<Result<null>> {
    await this.deps.resolutions.reopen(tenantId, id);
    return success(null, 'Incidente reaberto');
  }
}
