/**
 * Encomendas no PostgreSQL: a mesma porta IOrderRepository do repositorio em memoria e do
 * SQLite. O OrdersService nao sabe qual recebeu (DIP).
 *
 * A encomenda fica em `orders` e a linha do tempo em `tracking_events`, um evento por linha.
 * Gravar mexe nas duas tabelas, entao add e update rodam numa transacao: ou entra tudo, ou nada.
 */

import type pg from 'pg';
import type { Order, PastAnomaly, TrackingEvent } from '../../types';
import type { IOrderRepository } from '../ports';

interface OrderRow {
  id: string;
  tenant_id: string;
  code: string;
  carrier: Order['carrier'];
  recipient: string;
  city: string;
  region: Order['region'];
  status: Order['status'];
  due_at: Date;
  origin: string;
  planned_route: string[];
  alerted_rules: string[];
  past_anomalies: PastAnomaly[];
}

interface EventRow {
  order_id: string;
  at: Date;
  title: string;
  place: string;
  raw_code: string;
}

const ORDER_COLUMNS = `id, tenant_id, code, carrier, recipient, city, region, status, due_at, origin,
  planned_route, alerted_rules, past_anomalies`;

export class PostgresOrderRepository implements IOrderRepository {
  private readonly pool: pg.Pool;

  constructor(pool: pg.Pool) {
    this.pool = pool;
  }

  /** Cadastros novos primeiro, como a lista exibe. */
  async listByTenant(tenantId: string): Promise<Order[]> {
    const { rows } = await this.pool.query<OrderRow>(
      `SELECT ${ORDER_COLUMNS} FROM orders WHERE tenant_id = $1 ORDER BY id DESC`,
      [tenantId],
    );
    return this.withTimelines(rows);
  }

  async findByCode(tenantId: string, code: string): Promise<Order | null> {
    const { rows } = await this.pool.query<OrderRow>(
      `SELECT ${ORDER_COLUMNS} FROM orders WHERE tenant_id = $1 AND code = $2`,
      [tenantId, code],
    );
    const [order] = await this.withTimelines(rows);
    return order ?? null;
  }

  async add(order: Order): Promise<void> {
    await this.transaction(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO orders (tenant_id, code, carrier, recipient, city, region, status, due_at, origin,
           planned_route, alerted_rules, past_anomalies)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [
          order.tenantId, order.code, order.carrier, order.recipient, order.city, order.region,
          order.status, order.dueAt, order.origin, order.plannedRoute, order.alertedRules ?? [],
          JSON.stringify(order.pastAnomalies ?? []),
        ],
      );
      await insertEvents(client, rows[0].id, order.timeline);
    });
  }

  async update(order: Order): Promise<void> {
    await this.transaction(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `UPDATE orders SET carrier = $3, recipient = $4, city = $5, region = $6, status = $7, due_at = $8,
           origin = $9, planned_route = $10, alerted_rules = $11, past_anomalies = $12
         WHERE tenant_id = $1 AND code = $2 RETURNING id`,
        [
          order.tenantId, order.code, order.carrier, order.recipient, order.city, order.region,
          order.status, order.dueAt, order.origin, order.plannedRoute, order.alertedRules ?? [],
          JSON.stringify(order.pastAnomalies ?? []),
        ],
      );
      if (rows.length === 0) return;
      await client.query('DELETE FROM tracking_events WHERE order_id = $1', [rows[0].id]);
      await insertEvents(client, rows[0].id, order.timeline);
    });
  }

  /** Os eventos saem junto (ON DELETE CASCADE em tracking_events). */
  async remove(tenantId: string, code: string): Promise<boolean> {
    const { rowCount } = await this.pool.query('DELETE FROM orders WHERE tenant_id = $1 AND code = $2', [
      tenantId,
      code,
    ]);
    return (rowCount ?? 0) > 0;
  }

  /** Busca os eventos de todas as encomendas numa consulta so, em vez de uma por encomenda. */
  private async withTimelines(rows: OrderRow[]): Promise<Order[]> {
    if (rows.length === 0) return [];

    const { rows: events } = await this.pool.query<EventRow>(
      `SELECT order_id, at, title, place, raw_code FROM tracking_events
       WHERE order_id = ANY($1::bigint[]) ORDER BY at DESC, id DESC`,
      [rows.map((r) => r.id)],
    );

    const byOrder = new Map<string, TrackingEvent[]>();
    for (const e of events) {
      const list = byOrder.get(e.order_id) ?? [];
      list.push({ title: e.title, place: e.place, at: e.at.toISOString(), rawCode: e.raw_code });
      byOrder.set(e.order_id, list);
    }

    return rows.map((r) => toOrder(r, byOrder.get(r.id) ?? []));
  }

  private async transaction(work: (client: pg.PoolClient) => Promise<void>): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await work(client);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

/**
 * Insere do mais antigo para o mais recente. Assim, entre eventos com o mesmo horario, o id
 * maior e o mais novo, e a leitura (at DESC, id DESC) devolve a mesma ordem da linha do tempo.
 */
async function insertEvents(client: pg.PoolClient, orderId: string, timeline: readonly TrackingEvent[]) {
  const oldestFirst = [...timeline].reverse();
  if (oldestFirst.length === 0) return;

  await client.query(
    `INSERT INTO tracking_events (order_id, at, title, place, raw_code)
     SELECT $1, e.at, e.title, e.place, e.raw_code
     FROM unnest($2::timestamptz[], $3::text[], $4::text[], $5::text[]) WITH ORDINALITY
       AS e(at, title, place, raw_code, n)
     ORDER BY e.n`,
    [
      orderId,
      oldestFirst.map((e) => e.at),
      oldestFirst.map((e) => e.title),
      oldestFirst.map((e) => e.place),
      oldestFirst.map((e) => e.rawCode),
    ],
  );
}

function toOrder(r: OrderRow, timeline: TrackingEvent[]): Order {
  return {
    code: r.code,
    tenantId: r.tenant_id,
    carrier: r.carrier,
    recipient: r.recipient,
    city: r.city,
    region: r.region,
    status: r.status,
    dueAt: r.due_at.toISOString(),
    origin: r.origin,
    plannedRoute: r.planned_route,
    timeline,
    alertedRules: r.alerted_rules,
    pastAnomalies: r.past_anomalies,
  };
}
