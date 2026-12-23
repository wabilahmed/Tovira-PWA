/** [P105] When the newest item of each client was stored (ms), for one rep. A client with no note is absent. */
export interface NoteStoredTimes {
  latestByClient(userId: string): Promise<Map<string, number>>;
}
