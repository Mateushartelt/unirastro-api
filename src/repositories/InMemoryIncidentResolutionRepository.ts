/** Decisoes "resolvido" do operador, em memoria. A chave inclui o tenant. */

import type { IIncidentResolutionRepository } from './ports';

export class InMemoryIncidentResolutionRepository implements IIncidentResolutionRepository {
  private readonly resolved = new Set<string>();

  constructor(seed: readonly { tenantId: string; id: string }[] = []) {
    seed.forEach(({ tenantId, id }) => this.resolved.add(key(tenantId, id)));
  }

  async listResolved(tenantId: string): Promise<string[]> {
    const prefix = `${tenantId}|`;
    return [...this.resolved].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
  }

  async markResolved(tenantId: string, id: string): Promise<void> {
    this.resolved.add(key(tenantId, id));
  }

  async reopen(tenantId: string, id: string): Promise<void> {
    this.resolved.delete(key(tenantId, id));
  }
}

function key(tenantId: string, id: string): string {
  return `${tenantId}|${id}`;
}
