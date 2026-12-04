import { db } from './db';
import { useSettings } from './settings';

interface Backup {
  app: 'fretomize';
  version: 1;
  exportedAt: number;
  settings: Record<string, unknown>;
  attempts: unknown[];
  cards: unknown[];
  cells?: unknown[];
}

export async function exportBackup(): Promise<void> {
  const {
    set: _s,
    recordLevel: _r,
    createUser: _cu,
    switchUser: _su,
    deleteUser: _du,
    resetActiveProgress: _rp,
    ...settings
  } = useSettings.getState();
  void _s; void _r; void _cu; void _su; void _du; void _rp;
  const activeUser = settings.users.find((u) => u.id === settings.activeUserId);
  const slug = (activeUser?.name ?? 'player').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const data: Backup = {
    app: 'fretomize', version: 1, exportedAt: Date.now(),
    settings, attempts: await db.attempts.toArray(), cards: await db.cards.toArray(), cells: await db.cells.toArray(),
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `fretomize-${slug}-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function importBackup(file: File): Promise<void> {
  const data = JSON.parse(await file.text()) as Backup;
  if (data.app !== 'fretomize' || data.version !== 1) throw new Error('Not a Fretomize backup file');
  useSettings.setState(data.settings);
  await db.transaction('rw', db.attempts, db.cards, db.cells, async () => {
    await db.attempts.clear();
    await db.cards.clear();
    await db.cells.clear();
    await db.attempts.bulkAdd(data.attempts as never[]);
    await db.cards.bulkAdd(data.cards as never[]);
    if (data.cells) await db.cells.bulkAdd(data.cells as never[]);
  });
}
