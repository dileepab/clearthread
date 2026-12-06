import type { Connection } from "@relate/relate";
import type { RelateDb } from "@relate/relate-wasm";
import { SCHEMA_STATEMENTS, SEED_STATEMENTS } from "./queries.js";
import type { SeedPayload } from "./types.js";

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Seeds a Node @relate/relate connection (e.g. .rl store or :memory:) from SeedPayload.
 */
export function seedNodeConnection(conn: Connection, payload: SeedPayload): number {
  const start = performance.now();

  for (const stmt of SCHEMA_STATEMENTS) {
    conn.query(stmt);
  }

  conn.begin();
  try {
    conn.query(SEED_STATEMENTS.insertMeta, {
      rows: [payload.meta as unknown as Record<string, string | number>],
    });
    conn.query(SEED_STATEMENTS.insertLists, {
      rows: payload.lists as unknown as Array<Record<string, string>>,
    });

    for (const batch of chunkArray(payload.entities, 1500)) {
      conn.query(SEED_STATEMENTS.insertEntities, {
        rows: batch as unknown as Array<Record<string, string | boolean>>,
      });
    }

    for (const batch of chunkArray(payload.ownershipEdges, 1500)) {
      conn.query(SEED_STATEMENTS.insertOwnershipEdges, {
        rows: batch as unknown as Array<Record<string, string | number | boolean | null>>,
      });
    }

    conn.query(SEED_STATEMENTS.insertOrganBridges, {
      rows: payload.organBridges as unknown as Array<Record<string, string>>,
    });

    for (const batch of chunkArray(payload.listedOnEdges, 1500)) {
      conn.query(SEED_STATEMENTS.insertListedOnEdges, {
        rows: batch as unknown as Array<Record<string, string>>,
      });
    }

    conn.commit();
  } catch (err) {
    conn.rollback();
    throw err;
  }

  return performance.now() - start;
}

function execWasm(db: RelateDb, query: string, params: Record<string, unknown> | null): void {
  const raw = db.execute(query, params ? JSON.stringify(params) : null);
  const parsed = JSON.parse(raw) as { error: string | null };
  if (parsed.error) {
    throw new Error(`WASM Cypher error: ${parsed.error}\nQuery: ${query}`);
  }
}

/**
 * Seeds a browser/WASM :memory: RelateDb instance from SeedPayload in < 1s.
 */
export function seedWasmDb(db: RelateDb, payload: SeedPayload): number {
  const start = performance.now();

  for (const stmt of SCHEMA_STATEMENTS) {
    execWasm(db, stmt, null);
  }

  execWasm(db, SEED_STATEMENTS.insertMeta, { rows: [payload.meta] });
  execWasm(db, SEED_STATEMENTS.insertLists, { rows: payload.lists });

  for (const batch of chunkArray(payload.entities, 1500)) {
    execWasm(db, SEED_STATEMENTS.insertEntities, { rows: batch });
  }

  for (const batch of chunkArray(payload.ownershipEdges, 1500)) {
    execWasm(db, SEED_STATEMENTS.insertOwnershipEdges, { rows: batch });
  }

  execWasm(db, SEED_STATEMENTS.insertOrganBridges, { rows: payload.organBridges });

  for (const batch of chunkArray(payload.listedOnEdges, 1500)) {
    execWasm(db, SEED_STATEMENTS.insertListedOnEdges, { rows: batch });
  }

  return performance.now() - start;
}
