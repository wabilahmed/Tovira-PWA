import type { NoteStoredTimes } from '../../ports/note-stored-times.js';

/** [P105] In-memory: read from the note and client stores the tests already hold. */
export class InMemoryNoteStoredTimes implements NoteStoredTimes {
  constructor(
    private readonly clients: { listByUser(userId: string): Promise<Array<{ id: string }>> },
    private readonly notes: { listByClient(userId: string, clientId: string): Promise<Array<{ createdAt: number }>> },
  ) {}
  async latestByClient(userId: string): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (const c of await this.clients.listByUser(userId)) {
      const notes = await this.notes.listByClient(userId, c.id);
      if (notes.length > 0) out.set(c.id, Math.max(...notes.map((n) => n.createdAt)));
    }
    return out;
  }
}
