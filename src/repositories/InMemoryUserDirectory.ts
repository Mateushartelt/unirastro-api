/**
 * Contas e empresas em memoria (RF10).
 *
 * Implementa duas portas: IUserDirectory, usada pela autenticacao, e IDemoAccountDirectory,
 * usada pela rota que lista as contas de teste na tela de login.
 */

import type { Tenant, User } from '../types';
import type { IDemoAccountDirectory, IUserDirectory } from './ports';

export class InMemoryUserDirectory implements IUserDirectory, IDemoAccountDirectory {
  private readonly users: readonly User[];
  private readonly tenants: readonly Tenant[];

  constructor(users: readonly User[], tenants: readonly Tenant[]) {
    this.users = users;
    this.tenants = tenants;
  }

  async authenticate(email: string, password: string): Promise<User | null> {
    const normalized = email.trim().toLowerCase();
    const user = this.users.find((u) => u.email.toLowerCase() === normalized);
    return user && user.password === password ? user : null;
  }

  async findTenant(tenantId: string): Promise<Tenant | null> {
    return this.tenantById(tenantId);
  }

  listDemoAccounts() {
    return this.users.map((u) => ({
      email: u.email,
      password: u.password,
      role: u.role,
      tenant: this.tenantById(u.tenantId)?.name ?? 'Empresa',
    }));
  }

  private tenantById(tenantId: string): Tenant | null {
    return this.tenants.find((t) => t.id === tenantId) ?? null;
  }
}
