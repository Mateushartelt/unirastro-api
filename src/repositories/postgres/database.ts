/**
 * Conexao com o PostgreSQL (C2: "Banco de Dados") e carga inicial.
 *
 * openPostgres abre o pool e roda db/schema.sql, que e idempotente. seedPostgres preenche o que
 * estiver vazio: empresas, usuarios (com a senha em hash), gatilhos e, so no modo simulado,
 * os dados de demonstracao. Rodar de novo nao duplica nada nem sobrescreve o que ja foi gravado.
 */

import { readFile } from 'node:fs/promises';
import pg from 'pg';
import type { Incident, NotificationTrigger, Order, Tenant, User } from '../../types';
import { hashPassword } from './passwords';
import { PostgresOrderRepository } from './PostgresOrderRepository';

const SCHEMA_FILE = new URL('../../../db/schema.sql', import.meta.url);

export type Pool = pg.Pool;

export async function openPostgres(connectionString: string): Promise<pg.Pool> {
  const pool = new pg.Pool({ connectionString, max: 10 });
  try {
    await pool.query(await readFile(SCHEMA_FILE, 'utf8'));
  } catch (error) {
    await pool.end();
    throw new Error(
      `Nao foi possivel usar o PostgreSQL em ${hideSecret(connectionString)}: ${(error as Error).message}. ` +
        'Ele esta rodando? Use "npm run db:up".',
    );
  }
  return pool;
}

export interface PostgresSeed {
  tenants: readonly Tenant[];
  users: readonly User[];
  triggers: readonly NotificationTrigger[];
  /** Encomendas e incidentes de demonstracao: so no modo simulado. */
  orders?: readonly Order[];
  systemIncidents?: readonly Incident[];
}

export async function seedPostgres(pool: pg.Pool, seed: PostgresSeed): Promise<void> {
  for (const t of seed.tenants) {
    await pool.query('INSERT INTO tenants (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [t.id, t.name]);
  }

  for (const u of seed.users) {
    const exists = await pool.query('SELECT 1 FROM users WHERE id = $1', [u.id]);
    if (exists.rowCount) continue;
    await pool.query(
      'INSERT INTO users (id, tenant_id, name, email, role, password_hash) VALUES ($1, $2, $3, $4, $5, $6)',
      [u.id, u.tenantId, u.name, u.email.toLowerCase(), u.role, await hashPassword(u.password)],
    );
  }

  for (const [position, t] of seed.triggers.entries()) {
    await pool.query(
      `INSERT INTO notification_triggers (id, label, hint, enabled, position)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING`,
      [t.id, t.label, t.hint, t.enabled, position],
    );
  }

  await seedDemo(pool, seed);
}

/** Dados de demonstracao entram so num banco ainda vazio, para nunca misturar com dados reais. */
async function seedDemo(pool: pg.Pool, seed: PostgresSeed): Promise<void> {
  const orders = seed.orders ?? [];
  const { rows } = await pool.query<{ total: string }>('SELECT count(*) AS total FROM orders');
  if (orders.length > 0 && Number(rows[0].total) === 0) {
    const repo = new PostgresOrderRepository(pool);
    // De tras para frente: o primeiro item do seed fica no topo da lista, como cadastro mais novo.
    for (const order of [...orders].reverse()) await repo.add(order);
  }

  for (const i of seed.systemIncidents ?? []) {
    await pool.query(
      `INSERT INTO system_incidents (id, tenant_id, rule, severity, title, description, carrier, detected_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (id) DO NOTHING`,
      [i.id, i.tenantId, i.rule, i.severity, i.title, i.description, i.carrier, i.detectedAt],
    );
    if (i.resolved) {
      await pool.query(
        'INSERT INTO incident_resolutions (tenant_id, incident_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [i.tenantId, i.id],
      );
    }
  }
}

function hideSecret(connectionString: string): string {
  return connectionString.replace(/\/\/([^:/]+):[^@]*@/, '//$1:***@');
}
