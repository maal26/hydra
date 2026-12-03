import test from "node:test";
import { Pool } from "pg";
import { Hydra } from "../src/hydra.ts";

test('Hydra accepts a connection string or a pool, never both', async () => {
    const pool = new Pool();

    // @ts-expect-error
    new Hydra({ connectionString: 'postgres://localhost/hydra', pool });

    // @ts-expect-error
    new Hydra({});

    await pool.end();
});