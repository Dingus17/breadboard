import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

// In order. To change the database later, add a file here; never edit an old
// one, because real games have already been through it.
const MIGRATIONS = ["schema.sql", "002_golden.sql"];

export class Db {
  readonly #sqlite: DatabaseSync;

  constructor(path = ":memory:") {
    this.#sqlite = new DatabaseSync(path);
    this.#sqlite.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    const { user_version: done } = this.get<{ user_version: number }>("PRAGMA user_version")!;
    MIGRATIONS.slice(done).forEach((file, i) =>
      this.atomic(() => {
        this.#sqlite.exec(readFileSync(new URL(file, import.meta.url), "utf8"));
        this.#sqlite.exec(`PRAGMA user_version = ${done + i + 1}`);
      }),
    );
  }

  get<T>(sql: string, ...values: SQLInputValue[]): T | undefined {
    return this.#sqlite.prepare(sql).get(...values) as T | undefined;
  }

  all<T>(sql: string, ...values: SQLInputValue[]): T[] {
    return this.#sqlite.prepare(sql).all(...values) as T[];
  }

  /** Runs a change and returns the id of the row it added, if it added one. */
  run(sql: string, ...values: SQLInputValue[]): number {
    return Number(this.#sqlite.prepare(sql).run(...values).lastInsertRowid);
  }

  /** All of `work` happens, or none of it. */
  atomic<T>(work: () => T): T {
    this.#sqlite.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.#sqlite.exec("COMMIT");
      return result;
    } catch (error) {
      this.#sqlite.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    this.#sqlite.close();
  }
}

/** What every rule needs: the database, the time, and who the admins are. */
export interface Game {
  db: Db;
  now: () => number;
  admins: string[];
}
