/**
 * Copia as encomendas do banco SQLite antigo (data/unirastro.db) para o PostgreSQL.
 *
 *   npm run db:up
 *   npm run db:migrar-sqlite
 *
 * Roda uma vez so. Encomenda que ja existe no PostgreSQL (mesma empresa e codigo) e pulada,
 * entao rodar de novo nao duplica nada. O arquivo SQLite nao e alterado.
 */

import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { openPostgres, seedPostgres } from '../src/repositories/postgres/database';
import { PostgresOrderRepository } from '../src/repositories/postgres/PostgresOrderRepository';
import { MOCK_TRIGGERS } from '../src/seed/triggers';
import { MOCK_TENANTS, MOCK_USERS } from '../src/seed/users';
import type { Order } from '../src/types';

const SQLITE_FILE = process.env.DATABASE_FILE ?? 'data/unirastro.db';
const POSTGRES_URL = process.env.DATABASE_URL ?? 'postgres://unirastro:unirastro@localhost:5432/unirastro';

if (!existsSync(SQLITE_FILE)) {
  console.error(`Arquivo SQLite nao encontrado: ${SQLITE_FILE}`);
  process.exit(1);
}

const sqlite = new DatabaseSync(SQLITE_FILE, { readOnly: true });
// Do mais antigo para o mais novo, para a lista do painel manter a mesma ordem.
const rows = sqlite.prepare('SELECT data FROM orders ORDER BY position ASC').all() as unknown as { data: string }[];
sqlite.close();

const pool = await openPostgres(POSTGRES_URL);
await seedPostgres(pool, { tenants: MOCK_TENANTS, users: MOCK_USERS, triggers: MOCK_TRIGGERS });
const repo = new PostgresOrderRepository(pool);

let copied = 0;
for (const { data } of rows) {
  const order = JSON.parse(data) as Order;
  if (await repo.findByCode(order.tenantId, order.code)) {
    console.log(`  ja existe, pulada: ${order.code}`);
    continue;
  }
  await repo.add(order);
  copied += 1;
  console.log(`  copiada: ${order.code} (${order.carrier}, ${order.timeline.length} eventos)`);
}

await pool.end();
console.log(`${copied} de ${rows.length} encomendas copiadas para o PostgreSQL.`);
