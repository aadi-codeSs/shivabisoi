import { mkdir } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { Pool, type PoolClient } from "pg";

type Result<T> = { rows: T[]; rowCount: number };
type Params = unknown[];

interface Executor {
  query<T = Record<string, unknown>>(sql: string, params?: Params): Promise<Result<T>>;
  exec(sql: string): Promise<void>;
}

interface Database extends Executor {
  transaction<T>(work: (tx: Executor) => Promise<T>): Promise<T>;
  lockImports(tx: Executor): Promise<void>;
  close(): Promise<void>;
}

const globalDb = globalThis as typeof globalThis & { eventDatabase?: Promise<Database> };

function pgExecutor(client: Pool | PoolClient): Executor {
  return {
    async query<T>(sql: string, params?: Params) {
      const result = await client.query(sql, params);
      return { rows: result.rows as T[], rowCount: result.rowCount ?? 0 };
    },
    async exec(sql) {
      await client.query(sql);
    },
  };
}

function openPostgres(connectionString: string): Database {
  const ca = process.env.DATABASE_SSL_CA?.trim();
  const pool = new Pool({
    connectionString,
    ssl: ca ? { ca, rejectUnauthorized: true } : undefined,
    max: 8,
  });
  return {
    ...pgExecutor(pool),
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await work(pgExecutor(client));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    async lockImports(tx) {
      await tx.query("SELECT pg_advisory_xact_lock(72610001)");
    },
    close: () => pool.end(),
  };
}

function embeddedExecutor(client: Pick<PGlite, "query" | "exec">): Executor {
  return {
    async query<T>(sql: string, params?: Params) {
      const result = await client.query<T>(sql, params);
      return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
    },
    async exec(sql) {
      await client.exec(sql);
    },
  };
}

async function openDatabase(): Promise<Database> {
  const connection = process.env.DATABASE_URL?.trim();
  if (connection) return openPostgres(connection);

  if (process.env.NODE_ENV === "production") {
    throw new Error("DATABASE_URL is required when running in production.");
  }

  // PGlite serializes transactions within one process. Use a real PostgreSQL
  // connection for concurrent app/worker/CLI processes (including production).
  const configuredLocation = process.env.PGLITE_DATA_DIR || ".local/postgres";
  const location = configuredLocation === "memory://"
    ? configuredLocation
    : path.resolve(/* turbopackIgnore: true */ configuredLocation);
  if (location !== "memory://") await mkdir(/* turbopackIgnore: true */ location, { recursive: true });
  const client = await PGlite.create(location);
  return {
    ...embeddedExecutor(client),
    transaction: (work) => client.transaction((tx) => work(embeddedExecutor(tx))),
    async lockImports() {},
    close: () => client.close(),
  };
}

function getDatabase(): Promise<Database> {
  return (globalDb.eventDatabase ??= openDatabase());
}

export async function query<T = Record<string, unknown>>(sql: string, params?: Params) {
  return (await getDatabase()).query<T>(sql, params);
}

export async function transaction<T>(work: (tx: Executor) => Promise<T>) {
  return (await getDatabase()).transaction(work);
}

export async function lockImports(tx: Executor) {
  await (await getDatabase()).lockImports(tx);
}

export const db = { query, transaction };

export async function closeDatabase() {
  if (!globalDb.eventDatabase) return;
  const database = await globalDb.eventDatabase;
  await database.close();
  delete globalDb.eventDatabase;
}
