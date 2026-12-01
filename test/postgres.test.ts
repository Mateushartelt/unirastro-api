/**
 * Integracao com PostgreSQL de verdade (o container do docker-compose).
 *
 * Roda com `npm run test:postgres` (precisa de `npm run db:up`). Usa um banco separado,
 * unirastro_test, criado aqui se nao existir, e limpa as tabelas antes de cada teste: os dados
 * de desenvolvimento nunca sao tocados. Sem TEST_DATABASE_URL, o `npm test` comum pula este arquivo.
 */

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import pg from 'pg';
import { openPostgres, seedPostgres, type Pool } from '../src/repositories/postgres/database';
import { PostgresOrderRepository } from '../src/repositories/postgres/PostgresOrderRepository';
import { PostgresUserDirectory } from '../src/repositories/postgres/PostgresRepositories';
import { MOCK_TENANTS, MOCK_USERS } from '../src/seed/users';
import { MOCK_TRIGGERS } from '../src/seed/triggers';
import { event, makeOrder } from './fixtures';
import { startApi } from './helpers';

const URL = process.env.TEST_DATABASE_URL;
const skip = URL ? false : 'defina TEST_DATABASE_URL (npm run test:postgres)';

let pool: Pool;

async function createTestDatabase(url: string) {
  const target = new globalThis.URL(url);
  const name = target.pathname.slice(1);
  const admin = new pg.Client({ connectionString: url.replace(/\/[^/]+$/, '/postgres') });
  await admin.connect();
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  if (!exists.rowCount) await admin.query(`CREATE DATABASE "${name.replace(/"/g, '')}"`);
  await admin.end();
}

describe('PostgreSQL (banco real no Docker)', { skip }, () => {
  before(async () => {
    await createTestDatabase(URL as string);
    pool = await openPostgres(URL as string);
  });

  beforeEach(async () => {
    await pool.query(
      'TRUNCATE incident_resolutions, system_incidents, tracking_events, orders, notification_triggers, users, tenants CASCADE',
    );
    await seedPostgres(pool, { tenants: MOCK_TENANTS, users: MOCK_USERS, triggers: MOCK_TRIGGERS });
    // Empresa usada pelas encomendas de teste (fixtures.makeOrder).
    await pool.query("INSERT INTO tenants (id, name) VALUES ('tenant-teste', 'Teste'), ('outra-empresa', 'Outra')");
  });

  after(async () => {
    await pool?.end();
  });

  test('a senha fica so em hash, e o login confere o hash', async () => {
    const { rows } = await pool.query("SELECT password_hash FROM users WHERE email = 'marina@aurora.com.br'");
    assert.match(rows[0].password_hash, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    assert.doesNotMatch(rows[0].password_hash, /operador/);

    const users = new PostgresUserDirectory(pool);
    assert.equal((await users.authenticate('MARINA@aurora.com.br', 'operador'))?.id, 'u-marina');
    assert.equal(await users.authenticate('marina@aurora.com.br', 'errada'), null);
  });

  test('encomenda e linha do tempo voltam iguais, eventos com o mesmo horario na mesma ordem', async () => {
    const repo = new PostgresOrderRepository(pool);
    const sameTime = '2026-11-18T10:57:00.000Z';
    const order = makeOrder({
      timeline: [
        { title: 'Chegou ao centro de Santana de Parnaíba', place: 'Santana de Parnaíba, SP', at: sameTime, rawCode: 'F510' },
        { title: 'Saiu do centro do Rio de Janeiro', place: 'Rio de Janeiro, RJ', at: sameTime, rawCode: 'F540' },
        event('Objeto postado', 'São Paulo, SP'),
      ],
      alertedRules: ['Parada prolongada'],
      pastAnomalies: [],
    });

    await repo.add(order);
    assert.deepEqual(await repo.findByCode(order.tenantId, order.code), order);
  });

  test('atualizar troca a linha do tempo; apagar leva os eventos junto', async () => {
    const repo = new PostgresOrderRepository(pool);
    const order = makeOrder({ alertedRules: [], pastAnomalies: [] });
    await repo.add(order);

    const updated = { ...order, status: 'Saiu p/ entrega' as const, timeline: [event('Saiu para entrega', 'Curitiba, PR'), ...order.timeline] };
    await repo.update(updated);
    assert.deepEqual(await repo.findByCode(order.tenantId, order.code), updated);

    assert.equal(await repo.remove(order.tenantId, order.code), true);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM tracking_events');
    assert.equal(rows[0].n, 0);
  });

  test('o mesmo codigo pode existir em empresas diferentes, mas nao duas vezes na mesma', async () => {
    const repo = new PostgresOrderRepository(pool);
    await repo.add(makeOrder());
    await repo.add(makeOrder({ tenantId: 'outra-empresa' }));
    await assert.rejects(repo.add(makeOrder()), /duplicate key/);

    assert.equal((await repo.listByTenant('tenant-teste')).length, 1);
  });

  test('ponta a ponta: login, cadastro, gatilho e resolucao sobrevivem ao reinicio da API', async () => {
    const first = await startApi({ publish: () => {} }, undefined, 'simulado', URL);
    const token = await first.login('marina@aurora.com.br', 'operador');
    const created = await first.call('POST', '/encomendas', { code: 'BR123456789012A', recipient: 'Ana', city: 'Curitiba, PR' }, token);
    assert.equal(created.status, 201);
    assert.equal((await first.call('PATCH', '/gatilhos/route', undefined, token)).status, 200);
    assert.equal((await first.call('POST', '/incidentes/qualquer/resolver', undefined, token)).status, 200);
    await first.close();

    const second = await startApi({ publish: () => {} }, undefined, 'simulado', URL);
    const token2 = await second.login('marina@aurora.com.br', 'operador');
    const loaded = await second.call('GET', '/encomendas/BR123456789012A', undefined, token2);
    const triggers = await second.call('GET', '/gatilhos', undefined, token2);
    await second.close();

    assert.equal(loaded.status, 200);
    assert.equal(loaded.json.data.recipient, 'Ana');
    assert.equal(triggers.json.data.find((t: { id: string }) => t.id === 'route').enabled, true);
    const { rows } = await pool.query("SELECT 1 FROM incident_resolutions WHERE incident_id = 'qualquer'");
    assert.equal(rows.length, 1);
  });
});
