import assert from 'node:assert/strict';
import test, { after, beforeEach } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Pool } from 'pg';
import { Job } from '../src/job.ts';
import { JobRegistry } from '../src/registry.ts';
import { Store } from '../src/store.ts';
import type { JobContext, JsonValue } from '../src/types.ts';
import { Worker } from '../src/worker.ts';

const QUEUE = 'test-worker';
const UNKNOWN_JOB = 'test-worker-unknown';

type Received = { payload: { to: string }; context: JobContext };

const received: Received[] = [];

class RecordEmail extends Job<{ to: string }> {
    static jobName = 'test-worker-record-email';

    async handle(payload: { to: string }, context: JobContext) {
        received.push({ payload, context });
    }
}

class Explode extends Job<{ to: string }> {
    static jobName = 'test-worker-explode';

    async handle() {
        throw new Error('boom');
    }
}

const slow = { started: false, finished: false };

class Slow extends Job<{ to: string }> {
    static jobName = 'test-worker-slow';

    async handle() {
        slow.started = true;
        await sleep(100);
        slow.finished = true;
    }
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const store = new Store(pool);
const registry = new JobRegistry();

registry.register(RecordEmail);
registry.register(Explode);
registry.register(Slow);

function createWorker(pollIntervalMs = 20): Worker {
    return new Worker(store, registry, { queues: [QUEUE], leaseMs: 30_000, pollIntervalMs });
}

const worker = createWorker();

async function deleteTestJobs(): Promise<void> {
    await pool.query('DELETE FROM jobs WHERE name = ANY($1)', [
        [RecordEmail.jobName, Explode.jobName, Slow.jobName, UNKNOWN_JOB],
    ]);
}

async function waitFor(condition: () => boolean | Promise<boolean>): Promise<void> {
    const deadline = Date.now() + 2_000;

    while (!(await condition())) {
        if (Date.now() > deadline) {
            assert.fail('condition was not met in time');
        }

        await sleep(10);
    }
}

async function insert(name: string, payload: JsonValue = { to: 'a@b.com' }): Promise<string> {
    const id = await store.insertJob({
        name,
        queue: QUEUE,
        priority: 5,
        maxAttempts: 3,
        timeoutMs: 120_000,
        payload,
        runAt: null,
        delayMs: 0,
        uniqueKey: null,
        uniqueUntil: null,
    });

    if (id === null) {
        assert.fail('expected the job to be inserted');
    }

    return id;
}

async function stateOf(id: string): Promise<string> {
    const result = await pool.query<{ state: string }>('SELECT state FROM jobs WHERE id = $1', [
        id,
    ]);

    return result.rows[0].state;
}

beforeEach(async () => {
    received.length = 0;
    slow.started = false;
    slow.finished = false;
    await deleteTestJobs();
});

after(async () => {
    await deleteTestJobs();
    await pool.end();
});

test('processNext returns false when the queue is empty', async () => {
    assert.equal(await worker.processNext(), false);
    assert.equal(received.length, 0);
});

test('processNext runs the job with its payload and context', async () => {
    const id = await insert(RecordEmail.jobName, { to: 'a@b.com' });

    assert.equal(await worker.processNext(), true);
    assert.equal(received.length, 1);

    const { payload, context } = received[0];

    assert.deepEqual(payload, { to: 'a@b.com' });
    assert.equal(context.jobId, id);
    assert.equal(context.attempt, 1);
    assert.ok(context.signal instanceof AbortSignal);
    assert.equal(context.signal.aborted, false);
});

test('processNext completes a job whose handle resolves', async () => {
    const id = await insert(RecordEmail.jobName);

    await worker.processNext();

    assert.equal(await stateOf(id), 'completed');
});

test('processNext fails a job whose handle throws', async () => {
    const id = await insert(Explode.jobName);

    assert.equal(await worker.processNext(), true);
    assert.equal(await stateOf(id), 'failed');
});

test('processNext fails a job whose name is not registered', async () => {
    const id = await insert(UNKNOWN_JOB);

    assert.equal(await worker.processNext(), true);
    assert.equal(await stateOf(id), 'failed');
});

test('processNext handles one job per call, in order', async () => {
    const first = await insert(RecordEmail.jobName, { to: 'first@b.com' });
    const second = await insert(RecordEmail.jobName, { to: 'second@b.com' });

    await worker.processNext();

    assert.equal(await stateOf(first), 'completed');
    assert.equal(await stateOf(second), 'available');

    await worker.processNext();

    assert.equal(await stateOf(second), 'completed');
    assert.deepEqual(
        received.map((entry) => entry.payload.to),
        ['first@b.com', 'second@b.com'],
    );
    assert.equal(await worker.processNext(), false);
});

test('start processes the jobs already waiting in the queue', async (t) => {
    const looping = createWorker();
    t.after(() => looping.stop());

    const ids = [
        await insert(RecordEmail.jobName),
        await insert(RecordEmail.jobName),
        await insert(RecordEmail.jobName),
    ];

    await looping.start();
    await waitFor(() => received.length === 3);
    await looping.stop();

    for (const id of ids) {
        assert.equal(await stateOf(id), 'completed');
    }
});

test('start picks up a job added while the queue was empty', async (t) => {
    const looping = createWorker();
    t.after(() => looping.stop());

    await looping.start();
    await sleep(50);

    const id = await insert(RecordEmail.jobName);

    await waitFor(async () => (await stateOf(id)) === 'completed');
});

test('stop waits for the running job to finish', async (t) => {
    const looping = createWorker();
    t.after(() => looping.stop());

    const id = await insert(Slow.jobName);

    await looping.start();
    await waitFor(() => slow.started);
    await looping.stop();

    assert.equal(slow.finished, true);
    assert.equal(await stateOf(id), 'completed');
});

test('stop interrupts the poll sleep instead of waiting for it', async (t) => {
    const looping = createWorker(60_000);
    t.after(() => looping.stop());

    await looping.start();
    await sleep(50);

    const startedAt = Date.now();
    await looping.stop();

    assert.ok(Date.now() - startedAt < 1_000);
});

test('a stopped worker does not process new jobs', async (t) => {
    const looping = createWorker();
    t.after(() => looping.stop());

    await looping.start();
    await looping.stop();

    const id = await insert(RecordEmail.jobName);

    await sleep(100);

    assert.equal(await stateOf(id), 'available');
});

test('a worker can be started again after being stopped', async (t) => {
    const looping = createWorker();
    t.after(() => looping.stop());

    await looping.start();
    await looping.stop();
    await looping.start();

    const id = await insert(RecordEmail.jobName);

    await waitFor(async () => (await stateOf(id)) === 'completed');
});
