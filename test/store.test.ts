import assert from 'node:assert/strict';
import test, { after, beforeEach } from 'node:test';
import { Pool } from 'pg';
import { type NewJob, Store } from '../src/store.ts';

const JOB_NAME = 'test-claim';
const QUEUE = 'test-claim-a';
const OTHER_QUEUE = 'test-claim-b';
const LEASE_MS = 30_000;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const store = new Store(pool);

async function deleteTestJobs(): Promise<void> {
    await pool.query('DELETE FROM jobs WHERE name = $1', [JOB_NAME]);
}

async function insert(overrides: Partial<NewJob> = {}): Promise<string> {
    const id = await store.insertJob({
        name: JOB_NAME,
        queue: QUEUE,
        priority: 5,
        maxAttempts: 3,
        timeoutMs: 120_000,
        payload: {},
        runAt: null,
        delayMs: 0,
        uniqueKey: null,
        uniqueUntil: null,
        ...overrides,
    });

    if (id === null) {
        assert.fail('expected the job to be inserted');
    }

    return id;
}

function minutesAgo(minutes: number): Date {
    return new Date(Date.now() - minutes * 60_000);
}

type Outcome = { state: string; finished_at: Date | null; locked_until: Date | null };

async function outcomeOf(id: string): Promise<Outcome> {
    const result = await pool.query<Outcome>(
        'SELECT state, finished_at, locked_until FROM jobs WHERE id = $1',
        [id],
    );

    return result.rows[0];
}

beforeEach(deleteTestJobs);

after(async () => {
    await deleteTestJobs();
    await pool.end();
});

test('claimJob returns null when there is nothing to claim', async () => {
    assert.equal(await store.claimJob([QUEUE], LEASE_MS), null);
});

test('claimJob returns the job as the worker needs it', async () => {
    const id = await insert({ payload: { to: 'a@b.com' }, maxAttempts: 7, timeoutMs: 5_000 });

    assert.deepEqual(await store.claimJob([QUEUE], LEASE_MS), {
        id,
        name: JOB_NAME,
        payload: { to: 'a@b.com' },
        attempt: 1,
        maxAttempts: 7,
        timeoutMs: 5_000,
    });
});

test('claimJob marks the job as running with a lease', async () => {
    const id = await insert();

    await store.claimJob([QUEUE], LEASE_MS);

    const result = await pool.query<{ state: string; attempt: number; lease_seconds: number }>(
        `
        SELECT state, attempt, extract(epoch FROM locked_until - now())::float8 AS lease_seconds
        FROM jobs
        WHERE id = $1
        `,
        [id],
    );
    const row = result.rows[0];

    assert.equal(row.state, 'running');
    assert.equal(row.attempt, 1);
    assert.ok(row.lease_seconds > 29 && row.lease_seconds <= 30);
});

test('claimJob does not hand out the same job twice', async () => {
    await insert();

    const first = await store.claimJob([QUEUE], LEASE_MS);
    const second = await store.claimJob([QUEUE], LEASE_MS);

    assert.notEqual(first, null);
    assert.equal(second, null);
});

test('claimJob takes the highest priority first', async () => {
    await insert({ priority: 5 });
    const urgent = await insert({ priority: 0 });

    const claimed = await store.claimJob([QUEUE], LEASE_MS);

    assert.equal(claimed?.id, urgent);
});

test('claimJob takes the earliest run_at within the same priority', async () => {
    await insert({ runAt: minutesAgo(1) });
    const oldest = await insert({ runAt: minutesAgo(60) });

    const claimed = await store.claimJob([QUEUE], LEASE_MS);

    assert.equal(claimed?.id, oldest);
});

test('claimJob follows insertion order when priority and run_at are equal', async () => {
    const runAt = minutesAgo(1);
    const first = await insert({ runAt });
    await insert({ runAt });

    const claimed = await store.claimJob([QUEUE], LEASE_MS);

    assert.equal(claimed?.id, first);
});

test('claimJob skips jobs scheduled for the future', async () => {
    await insert({ delayMs: 60_000 });

    assert.equal(await store.claimJob([QUEUE], LEASE_MS), null);
});

test('claimJob only serves the requested queues', async () => {
    const id = await insert({ queue: OTHER_QUEUE });

    assert.equal(await store.claimJob([QUEUE], LEASE_MS), null);

    const claimed = await store.claimJob([QUEUE, OTHER_QUEUE], LEASE_MS);

    assert.equal(claimed?.id, id);
});

test('concurrent claims never return the same job', async () => {
    const total = 20;
    const inserted: string[] = [];

    for (let i = 0; i < total; i++) {
        inserted.push(await insert());
    }

    const claims = await Promise.all(
        Array.from({ length: total * 2 }, () => store.claimJob([QUEUE], LEASE_MS)),
    );
    const ids = claims.filter((job) => job !== null).map((job) => job.id);

    assert.equal(ids.length, total);
    assert.equal(new Set(ids).size, total);
    assert.deepEqual([...ids].sort(), [...inserted].sort());
});

test('completeJob finishes a running job and releases the lease', async () => {
    const id = await insert();
    await store.claimJob([QUEUE], LEASE_MS);

    await store.completeJob(id);

    const outcome = await outcomeOf(id);

    assert.equal(outcome.state, 'completed');
    assert.notEqual(outcome.finished_at, null);
    assert.equal(outcome.locked_until, null);
});

test('failJob finishes a running job as failed and releases the lease', async () => {
    const id = await insert();
    await store.claimJob([QUEUE], LEASE_MS);

    await store.failJob(id);

    const outcome = await outcomeOf(id);

    assert.equal(outcome.state, 'failed');
    assert.notEqual(outcome.finished_at, null);
    assert.equal(outcome.locked_until, null);
});

test('completeJob and failJob ignore a job that is not running', async () => {
    const id = await insert();

    await store.completeJob(id);
    await store.failJob(id);

    const outcome = await outcomeOf(id);

    assert.equal(outcome.state, 'available');
    assert.equal(outcome.finished_at, null);
});

test('failJob does not overwrite a job that already completed', async () => {
    const id = await insert();
    await store.claimJob([QUEUE], LEASE_MS);
    await store.completeJob(id);

    await store.failJob(id);

    assert.equal((await outcomeOf(id)).state, 'completed');
});

test('a finished job is never claimed again', async () => {
    const id = await insert();
    await store.claimJob([QUEUE], LEASE_MS);
    await store.completeJob(id);

    assert.equal(await store.claimJob([QUEUE], LEASE_MS), null);
});
