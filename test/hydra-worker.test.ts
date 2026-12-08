import assert from 'node:assert/strict';
import test, { after, beforeEach } from 'node:test';
import { Pool } from 'pg';
import { Hydra } from '../src/hydra.ts';
import { Job } from '../src/job.ts';

const delivered: string[] = [];

class SendEmail extends Job<{ to: string }> {
    static jobName = 'test-hydra-worker-send-email';

    static queue() {
        return 'test-hydra-worker';
    }

    async handle(payload: { to: string }) {
        delivered.push(payload.to);
    }
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const hydra = new Hydra({ pool });

hydra.register(SendEmail);

async function deleteTestJobs(): Promise<void> {
    await pool.query('DELETE FROM jobs WHERE name = $1', [SendEmail.jobName]);
}

beforeEach(async () => {
    delivered.length = 0;
    await deleteTestJobs();
});

after(async () => {
    await deleteTestJobs();
    await pool.end();
});

test('a worker created by Hydra runs a job added through Hydra', async () => {
    const worker = hydra.worker({
        queues: ['test-hydra-worker'],
        leaseMs: 30_000,
        pollIntervalMs: 20,
    });

    const result = await hydra.add(SendEmail, { to: 'a@b.com' });

    assert.equal(result.created, true);
    assert.equal(await worker.processNext(), true);
    assert.deepEqual(delivered, ['a@b.com']);

    const { rows } = await pool.query<{ state: string }>('SELECT state FROM jobs WHERE name = $1', [
        SendEmail.jobName,
    ]);

    assert.deepEqual(rows, [{ state: 'completed' }]);
});

test('a worker created by Hydra ignores queues it does not serve', async () => {
    const worker = hydra.worker({
        queues: ['test-hydra-worker-other'],
        leaseMs: 30_000,
        pollIntervalMs: 20,
    });

    await hydra.add(SendEmail, { to: 'a@b.com' });

    assert.equal(await worker.processNext(), false);
    assert.deepEqual(delivered, []);
});
