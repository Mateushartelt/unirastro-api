/** Gatilhos de notificacao em memoria. */

import type { NotificationTrigger } from '../types';
import type { ITriggerRepository } from './ports';

export class InMemoryTriggerRepository implements ITriggerRepository {
  private triggers: NotificationTrigger[];

  constructor(seed: readonly NotificationTrigger[]) {
    this.triggers = structuredClone([...seed]);
  }

  async list(): Promise<NotificationTrigger[]> {
    return this.triggers;
  }

  async findById(id: string): Promise<NotificationTrigger | null> {
    return this.triggers.find((t) => t.id === id) ?? null;
  }

  async update(trigger: NotificationTrigger): Promise<void> {
    this.triggers = this.triggers.map((t) => (t.id === trigger.id ? trigger : t));
  }
}
