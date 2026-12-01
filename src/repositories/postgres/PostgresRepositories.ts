/**
 * As demais portas de dados no PostgreSQL: usuarios e empresas, gatilhos, incidentes de
 * infraestrutura e a resolucao de incidentes. Cada classe implementa uma porta so (ISP).
 */

import type pg from 'pg';
import type { Incident, NotificationTrigger, Tenant, User } from '../../types';
import type {
  IIncidentResolutionRepository,
  ISystemIncidentRepository,
  ITriggerRepository,
  IUserDirectory,
} from '../ports';
import { verifyPassword } from './passwords';

export class PostgresUserDirectory implements IUserDirectory {
  private readonly pool: pg.Pool;

  constructor(pool: pg.Pool) {
    this.pool = pool;
  }

  async authenticate(email: string, password: string): Promise<User | null> {
    const { rows } = await this.pool.query<{
      id: string;
      tenant_id: string;
      name: string;
      email: string;
      role: User['role'];
      password_hash: string;
    }>('SELECT id, tenant_id, name, email, role, password_hash FROM users WHERE email = $1', [
      email.trim().toLowerCase(),
    ]);

    const row = rows.at(0);
    if (!row || !(await verifyPassword(password, row.password_hash))) return null;

    // A senha nao sai do banco: o objeto devolvido nao carrega nem o hash.
    return { id: row.id, tenantId: row.tenant_id, name: row.name, email: row.email, role: row.role, password: '' };
  }

  async findTenant(tenantId: string): Promise<Tenant | null> {
    const { rows } = await this.pool.query<Tenant>('SELECT id, name FROM tenants WHERE id = $1', [tenantId]);
    return rows.at(0) ?? null;
  }
}

export class PostgresTriggerRepository implements ITriggerRepository {
  private readonly pool: pg.Pool;

  constructor(pool: pg.Pool) {
    this.pool = pool;
  }

  async list(): Promise<NotificationTrigger[]> {
    const { rows } = await this.pool.query<NotificationTrigger>(
      'SELECT id, label, hint, enabled FROM notification_triggers ORDER BY position',
    );
    return rows;
  }

  async findById(id: string): Promise<NotificationTrigger | null> {
    const { rows } = await this.pool.query<NotificationTrigger>(
      'SELECT id, label, hint, enabled FROM notification_triggers WHERE id = $1',
      [id],
    );
    return rows.at(0) ?? null;
  }

  async update(trigger: NotificationTrigger): Promise<void> {
    await this.pool.query('UPDATE notification_triggers SET label = $2, hint = $3, enabled = $4 WHERE id = $1', [
      trigger.id,
      trigger.label,
      trigger.hint,
      trigger.enabled,
    ]);
  }
}

export class PostgresSystemIncidentRepository implements ISystemIncidentRepository {
  private readonly pool: pg.Pool;

  constructor(pool: pg.Pool) {
    this.pool = pool;
  }

  async listByTenant(tenantId: string): Promise<Incident[]> {
    const { rows } = await this.pool.query<{
      id: string;
      tenant_id: string;
      rule: string;
      severity: Incident['severity'];
      title: string;
      description: string;
      carrier: Incident['carrier'];
      detected_at: Date;
    }>(
      `SELECT id, tenant_id, rule, severity, title, description, carrier, detected_at
       FROM system_incidents WHERE tenant_id = $1 ORDER BY detected_at DESC`,
      [tenantId],
    );

    // "resolved" nao mora aqui: o IncidentsService completa com incident_resolutions.
    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      rule: r.rule,
      severity: r.severity,
      title: r.title,
      description: r.description,
      code: null,
      carrier: r.carrier,
      detectedAt: r.detected_at.toISOString(),
      notified: false,
      resolved: false,
    }));
  }
}

export class PostgresIncidentResolutionRepository implements IIncidentResolutionRepository {
  private readonly pool: pg.Pool;

  constructor(pool: pg.Pool) {
    this.pool = pool;
  }

  async listResolved(tenantId: string): Promise<string[]> {
    const { rows } = await this.pool.query<{ incident_id: string }>(
      'SELECT incident_id FROM incident_resolutions WHERE tenant_id = $1',
      [tenantId],
    );
    return rows.map((r) => r.incident_id);
  }

  async markResolved(tenantId: string, id: string): Promise<void> {
    await this.pool.query(
      'INSERT INTO incident_resolutions (tenant_id, incident_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [tenantId, id],
    );
  }

  async reopen(tenantId: string, id: string): Promise<void> {
    await this.pool.query('DELETE FROM incident_resolutions WHERE tenant_id = $1 AND incident_id = $2', [
      tenantId,
      id,
    ]);
  }
}
