import test from 'node:test';
import { Pool } from 'pg';
import { Hydra, type AddOptions } from '../src/hydra.ts';

test('Hydra accepts a connection string or a pool, never both', async () => {
    const pool = new Pool();

    // @ts-expect-error
    new Hydra({ connectionString: 'postgres://localhost/hydra', pool });

    // @ts-expect-error
    new Hydra({});

    await pool.end();
});

test('AddOptions accepts delay or runAt, never both', () => {
    const immediate: AddOptions = {};
    const delayed: AddOptions = { delay: '30s' };
    const scheduled: AddOptions = { runAt: new Date() };

    // @ts-expect-error
    const both: AddOptions = { delay: '30s', runAt: new Date() };
});
