-- Esquema do banco do UNIRASTRO (PostgreSQL).
--
-- A API roda este arquivo a cada inicializacao; todo comando e idempotente (IF NOT EXISTS),
-- entao rodar de novo nao apaga nem duplica nada.
--
-- Multi-tenant (RF10): toda tabela de negocio carrega tenant_id, e as consultas da API sempre
-- filtram pela empresa que veio do token.

CREATE TABLE IF NOT EXISTS tenants (
  id   TEXT PRIMARY KEY,
  name TEXT NOT NULL
);

-- A senha nunca e gravada: so o hash scrypt com sal ("scrypt$<sal>$<hash>", em hexadecimal).
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL REFERENCES tenants (id),
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  role          TEXT NOT NULL,
  password_hash TEXT NOT NULL
);

-- Encomendas (RF01). O codigo e unico por empresa, nao no sistema inteiro.
CREATE TABLE IF NOT EXISTS orders (
  id             BIGSERIAL PRIMARY KEY,
  tenant_id      TEXT NOT NULL REFERENCES tenants (id),
  code           TEXT NOT NULL,
  carrier        TEXT NOT NULL,
  recipient      TEXT NOT NULL,
  city           TEXT NOT NULL,
  region         TEXT NOT NULL,
  status         TEXT NOT NULL,
  due_at         TIMESTAMPTZ NOT NULL,
  origin         TEXT NOT NULL,
  planned_route  TEXT[] NOT NULL DEFAULT '{}',
  -- Regras que ja geraram alerta ao cliente final (para nao avisar de novo).
  alerted_rules  TEXT[] NOT NULL DEFAULT '{}',
  -- Anomalias reconstruidas do historico. Sao derivadas da linha do tempo e recalculadas a
  -- cada evento novo, por isso ficam como JSON em vez de tabela propria.
  past_anomalies JSONB NOT NULL DEFAULT '[]',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);

-- Linha do tempo (RF03): um evento da transportadora por linha. Apagar a encomenda apaga os eventos.
CREATE TABLE IF NOT EXISTS tracking_events (
  id       BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  at       TIMESTAMPTZ NOT NULL,
  title    TEXT NOT NULL,
  place    TEXT NOT NULL,
  -- Codigo original da transportadora (ex.: F510 na Shopee Xpress), guardado para auditoria.
  raw_code TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS tracking_events_by_order ON tracking_events (order_id, at DESC, id DESC);

-- Gatilhos de notificacao ao cliente final (RF05).
CREATE TABLE IF NOT EXISTS notification_triggers (
  id       TEXT PRIMARY KEY,
  label    TEXT NOT NULL,
  hint     TEXT NOT NULL,
  enabled  BOOLEAN NOT NULL,
  -- Ordem em que o painel lista os gatilhos.
  position INTEGER NOT NULL
);

-- Incidentes de infraestrutura (webhook fora do ar etc.). Os de encomenda sao derivados, nao gravados.
CREATE TABLE IF NOT EXISTS system_incidents (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL REFERENCES tenants (id),
  rule        TEXT NOT NULL,
  severity    TEXT NOT NULL,
  title       TEXT NOT NULL,
  description TEXT NOT NULL,
  carrier     TEXT NOT NULL,
  detected_at TIMESTAMPTZ NOT NULL
);

-- A decisao humana sobre incidentes (RF06): quais o operador marcou como resolvidos.
CREATE TABLE IF NOT EXISTS incident_resolutions (
  tenant_id   TEXT NOT NULL REFERENCES tenants (id),
  incident_id TEXT NOT NULL,
  resolved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, incident_id)
);
