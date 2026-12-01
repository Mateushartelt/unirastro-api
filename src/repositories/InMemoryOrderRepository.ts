/**
 * Encomendas em memoria, no lugar do banco de dados (PostgreSQL no C2).
 *
 * Recebe os dados iniciais pelo construtor: quem decide com o que semear e o composition root.
 */

import type { Order } from '../types';
import type { IOrderRepository } from './ports';

export class InMemoryOrderRepository implements IOrderRepository {
  private orders: Order[];

  constructor(seed: readonly Order[]) {
    this.orders = structuredClone([...seed]);
  }

  async listByTenant(tenantId: string): Promise<Order[]> {
    return this.orders.filter((o) => o.tenantId === tenantId);
  }

  async findByCode(tenantId: string, code: string): Promise<Order | null> {
    return this.orders.find((o) => o.tenantId === tenantId && o.code === code) ?? null;
  }

  /** Cadastros novos entram no topo, como a lista exibe. */
  async add(order: Order): Promise<void> {
    this.orders = [order, ...this.orders];
  }

  async update(order: Order): Promise<void> {
    this.orders = this.orders.map((o) =>
      o.tenantId === order.tenantId && o.code === order.code ? order : o,
    );
  }

  async remove(tenantId: string, code: string): Promise<boolean> {
    const before = this.orders.length;
    this.orders = this.orders.filter((o) => !(o.tenantId === tenantId && o.code === code));
    return this.orders.length < before;
  }
}
