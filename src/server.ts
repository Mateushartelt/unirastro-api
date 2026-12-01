/** Ponto de entrada da API. */

import { createBackend } from './composition/container';

// API_PORT, e nao PORT: o Vite e outras ferramentas ja usam PORT para o frontend.
const PORT = Number(process.env.API_PORT ?? 3333);

// Banco: PostgreSQL por padrao (suba com `npm run db:up`). DATABASE=sqlite volta ao arquivo
// SQLite so das encomendas; DATABASE=memoria deixa tudo em memoria.
const DEFAULT_DATABASE_URL = 'postgres://unirastro:unirastro@localhost:5432/unirastro';
const database = process.env.DATABASE ?? 'postgres';

const { app } = await createBackend({
  // Segredo fixo so serve para desenvolvimento. Em producao vem do ambiente.
  tokenSecret: process.env.TOKEN_SECRET ?? 'unirastro-dev-secret',
  databaseUrl: database === 'postgres' ? (process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL) : undefined,
  databaseFile: database === 'sqlite' ? (process.env.DATABASE_FILE ?? 'data/unirastro.db') : undefined,
  // Rastreio real; CARRIER_GATEWAY=simulado volta a transportadora simulada.
  carriers: process.env.CARRIER_GATEWAY === 'simulado' ? 'simulado' : 'real',
}).catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});

app.listen(PORT, () => {
  const banco = { postgres: 'PostgreSQL', sqlite: 'SQLite (so encomendas)', memoria: 'em memoria' }[database] ?? database;
  console.log(`UNIRASTRO API em http://localhost:${PORT}/api`);
  console.log(`Banco: ${banco}`);
  console.log(`Transportadoras: ${process.env.CARRIER_GATEWAY === 'simulado' ? 'simuladas' : 'rastreio real (Shopee Xpress)'}`);
});
