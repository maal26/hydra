import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { Pool } from 'pg';
import { Hydra } from '../src/hydra.ts';
import { Job } from '../src/job.ts';

type Charge = { orderId: number; amount: number };

class ChargeCard extends Job<Charge> {
    static jobName = 'test-add-charge-card';

    static queue() {
        return 'payments';
    }

    static attempts({ payload }: { payload: Charge }) {
        return payload.amount > 10_000 ? 10 : 5;
    }

    async handle() {}
}

class SendEmail extends Job<{ to: string }> {
    static jobName = 'test-add-send-email';

    async handle() {}
}

type JobRow = {
    name: string;
    queue: string;
    priority: number;
    max_attempts: number;
    timeout_ms: number;
    payload: unknown;
    state: string;
    run_at: Date;
    wait_seconds: number;
};

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const hydra = new Hydra({ pool });

async function deleteTestJobs(): Promise<void> {
    await pool.query('DELETE FROM jobs WHERE name = ANY($1)', [
        [ChargeCard.jobName, SendEmail.jobName],
    ]);
}

async function findJob(id: string): Promise<JobRow> {
    const result = await pool.query<JobRow>(
        `
        SELECT name, queue, priority, max_attempts, timeout_ms, payload, state, run_at,
               extract(epoch FROM run_at - created_at)::float8 AS wait_seconds
        FROM jobs
        WHERE id = $1
        `,
        [id],
    );

    return result.rows[0];
}

before(deleteTestJobs);

after(async () => {
    await deleteTestJobs();
    await pool.end();
});

test('add stores each value from the most specific level', async () => {
    const id = await hydra.add(ChargeCard, { orderId: 1, amount: 50_000 }, { priority: 0 });
    const row = await findJob(id);

    assert.equal(row.name, 'test-add-charge-card');
    assert.equal(row.priority, 0);
    assert.equal(row.queue, 'payments');
    assert.equal(row.max_attempts, 10);
    assert.equal(row.timeout_ms, 120_000);
    assert.deepEqual(row.payload, { orderId: 1, amount: 50_000 });
    assert.equal(row.state, 'available');
});

test('add falls back to the Hydra defaults', async () => {
    const id = await hydra.add(SendEmail, { to: 'a@b.com' });
    const row = await findJob(id);

    assert.equal(row.queue, 'default');
    assert.equal(row.priority, 5);
    assert.equal(row.max_attempts, 3);
    assert.equal(row.timeout_ms, 120_000);
});

test('add without a schedule makes the job ready immediately', async () => {
    const id = await hydra.add(SendEmail, { to: 'a@b.com' });
    const row = await findJob(id);

    assert.equal(row.wait_seconds, 0);
});

test('add with delay schedules the job relative to the database clock', async () => {
    const id = await hydra.add(SendEmail, { to: 'a@b.com' }, { delay: '30s' });
    const row = await findJob(id);

    assert.equal(row.wait_seconds, 30);
});

test('add with runAt stores the absolute date', async () => {
    const runAt = new Date('2030-01-01T15:00:00.000Z');
    const id = await hydra.add(SendEmail, { to: 'a@b.com' }, { runAt });
    const row = await findJob(id);

    assert.equal(row.run_at.getTime(), runAt.getTime());
});

test('add rejects an invalid duration before touching the database', async () => {
    await assert.rejects(hydra.add(SendEmail, { to: 'a@b.com' }, { delay: '30 s' }), TypeError);
});

test('add rejects a payload of the wrong type at compile time', () => {
    const typeOnly = () => {
        // @ts-expect-error
        hydra.add(SendEmail, { to: 123 });
    };
});
