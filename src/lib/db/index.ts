import { existsSync, mkdirSync, readdirSync, renameSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { databaseFile, stagedAssetKey, uploadsDirectory } from "./paths";
import * as schema from "./schema";

export function openDatabase(filename = databaseFile()) {
  mkdirSync(dirname(filename), { recursive: true });
  const client = new Database(filename);

  try {
    client.pragma("busy_timeout = 5000");
    client.pragma("journal_mode = WAL");
    client.pragma("foreign_keys = ON");
    const db = drizzle(client, { schema });
    migrate(db, { migrationsFolder: resolve("drizzle") });
    const uploadPath = uploadsDirectory(dirname(filename));
    // Recover a file staged for deletion if the process stopped before its DB transaction committed.
    if (existsSync(uploadPath)) {
      db.transaction((tx) => {
        for (const file of readdirSync(uploadPath, { withFileTypes: true })) {
          const storageKey = stagedAssetKey(file.name);
          if (!file.isFile() || !storageKey) continue;
          const staged = join(uploadPath, file.name);
          const original = join(uploadPath, storageKey);
          const retained = tx.select({ id: schema.assets.id }).from(schema.assets)
            .where(eq(schema.assets.storageKey, storageKey)).get();
          if (!existsSync(staged)) continue;

          if (retained && !existsSync(original)) {
            renameSync(staged, original);
          } else {
            unlinkSync(staged);
          }
        }
      }, { behavior: "immediate" });
    }
    return { client, db };
  } catch (error) {
    client.close();
    throw error;
  }
}

type Connection = ReturnType<typeof openDatabase>;
const databaseGlobal = globalThis as typeof globalThis & {
  salesCopilotDatabases?: Map<string, Connection>;
};

export function getDatabase() {
  const filename = databaseFile();
  const databaseConnections = databaseGlobal.salesCopilotDatabases ??= new Map<string, Connection>();
  let connection = databaseConnections.get(filename);

  if (!connection) {
    connection = openDatabase(filename);
    databaseConnections.set(filename, connection);
  }

  return connection.db;
}

export type Transaction = Parameters<Parameters<ReturnType<typeof getDatabase>["transaction"]>[0]>[0];
