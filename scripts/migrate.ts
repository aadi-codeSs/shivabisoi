import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { db, lockImports } from '../lib/db';

export async function migrateDatabase() {
  const directory = path.resolve('migrations');
  const files = (await readdir(directory)).filter((name) => /^\d+_[a-z0-9_]+\.sql$/.test(name)).sort();
  await db.transaction(async (tx) => {
    await lockImports(tx);
    await tx.exec(`
      CREATE TABLE IF NOT EXISTS app_migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    const { rows } = await tx.query<{ name: string }>('SELECT name FROM app_migrations');
    const applied = new Set(rows.map(({ name }) => name));
    for (const file of files) {
      if (applied.has(file)) continue;
      await tx.exec(await readFile(path.join(directory, file), 'utf8'));
      await tx.query('INSERT INTO app_migrations (name) VALUES ($1)', [file]);
    }
  });
}
