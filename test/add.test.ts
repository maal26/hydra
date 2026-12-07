import assert from 'node:assert/strict';
import test, { after, beforeEach } from 'node:test';
import { Pool } from 'pg';
import { type AddResult, Hydra } from '../src/hydra.ts';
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

type Product = { productId: number };

class SyncProduct extends Job<Product> {
    static jobName = 'test-add-sync-product';

    static uniqueKey({ payload }: { payload: Product }) {
        return `product:${payload.productId}`;
    }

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
    unique_key: string | null;
    unique_until: string | null;
};

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const hydra = new Hydra({ pool });

async function deleteTestJobs(): Promise<void> {
    await pool.query('DELETE FROM jobs WHERE name = ANY($1)', [
        [ChargeCard.jobName, SendEmail.jobName, SyncProduct.jobName],
    ]);
}

function idOf(result: AddResult): string {
    if (!result.created) {
        assert.fail('expected the job to be created');
    }

    return result.id;
}

async function findJob(id: string): Promise<JobRow> {
    const result = await pool.query<JobRow>(
        `
        SELECT name, queue, priority, max_attempts, timeout_ms, payload, state, run_at,
               extract(epoch FROM run_at - created_at)::float8 AS wait_seconds,
               unique_key, unique_until
        FROM jobs
        WHERE id = $1
        `,
        [id],
    );

    return result.rows[0];
}

beforeEach(deleteTestJobs);

after(async () => {
    await deleteTestJobs();
    await pool.end();
});

test('add stores each value from the most specific level', async () => {
    const result = await hydra.add(ChargeCard, { orderId: 1, amount: 50_000 }, { priority: 0 });
    const row = await findJob(idOf(result));

    assert.equal(row.name, 'test-add-charge-card');
    assert.equal(row.priority, 0);
    assert.equal(row.queue, 'payments');
    assert.equal(row.max_attempts, 10);
    assert.equal(row.timeout_ms, 120_000);
    assert.deepEqual(row.payload, { orderId: 1, amount: 50_000 });
    assert.equal(row.state, 'available');
});

test('add falls back to the Hydra defaults', async () => {
    const result = await hydra.add(SendEmail, { to: 'a@b.com' });
    const row = await findJob(idOf(result));

    assert.equal(row.queue, 'default');
    assert.equal(row.priority, 5);
    assert.equal(row.max_attempts, 3);
    assert.equal(row.timeout_ms, 120_000);
});

test('add without a schedule makes the job ready immediately', async () => {
    const result = await hydra.add(SendEmail, { to: 'a@b.com' });
    const row = await findJob(idOf(result));

    assert.equal(row.wait_seconds, 0);
});

test('add with delay schedules the job relative to the database clock', async () => {
    const result = await hydra.add(SendEmail, { to: 'a@b.com' }, { delay: '30s' });
    const row = await findJob(idOf(result));

    assert.equal(row.wait_seconds, 30);
});

test('add with runAt stores the absolute date', async () => {
    const runAt = new Date('2030-01-01T15:00:00.000Z');
    const result = await hydra.add(SendEmail, { to: 'a@b.com' }, { runAt });
    const row = await findJob(idOf(result));

    assert.equal(row.run_at.getTime(), runAt.getTime());
});

test('add rejects an invalid duration before touching the database', async () => {
    await assert.rejects(hydra.add(SendEmail, { to: 'a@b.com' }, { delay: '30 s' }), TypeError);
});

test('add rejects values outside the allowed range', async () => {
    const payload = { to: 'a@b.com' };

    await assert.rejects(hydra.add(SendEmail, payload, { priority: 10 }), RangeError);
    await assert.rejects(hydra.add(SendEmail, payload, { priority: -1 }), RangeError);
    await assert.rejects(hydra.add(SendEmail, payload, { priority: 1.5 }), RangeError);
    await assert.rejects(hydra.add(SendEmail, payload, { attempts: 0 }), RangeError);
    await assert.rejects(hydra.add(SendEmail, payload, { timeout: 0 }), RangeError);
    await assert.rejects(hydra.add(SendEmail, payload, { timeout: '30d' }), RangeError);
});

test('add accepts the edges of the allowed range', async () => {
    const payload = { to: 'a@b.com' };

    const highest = await hydra.add(SendEmail, payload, { priority: 0, attempts: 1 });
    const lowest = await hydra.add(SendEmail, payload, { priority: 9, timeout: '24d' });

    assert.equal(highest.created, true);
    assert.equal(lowest.created, true);
});

test('add rejects a payload of the wrong type at compile time', () => {
    const typeOnly = () => {
        // @ts-expect-error
        hydra.add(SendEmail, { to: 123 });
    };
});

test('add without a unique key never conflicts', async () => {
    const first = await hydra.add(SendEmail, { to: 'a@b.com' });
    const second = await hydra.add(SendEmail, { to: 'a@b.com' });
    const row = await findJob(idOf(first));

    assert.equal(second.created, true);
    assert.equal(row.unique_key, null);
    assert.equal(row.unique_until, null);
});

test('add stores the unique key from the job class', async () => {
    const result = await hydra.add(SyncProduct, { productId: 7 });
    const row = await findJob(idOf(result));

    assert.equal(row.unique_key, 'product:7');
    assert.equal(row.unique_until, 'finished');
});

test('add drops a duplicate while the first job is still waiting', async () => {
    const first = await hydra.add(SyncProduct, { productId: 7 });
    const second = await hydra.add(SyncProduct, { productId: 7 });
    const count = await pool.query('SELECT 1 FROM jobs WHERE name = $1', [SyncProduct.jobName]);

    assert.equal(first.created, true);
    assert.deepEqual(second, { created: false });
    assert.equal(count.rowCount, 1);
});

test('add accepts different unique keys of the same job class', async () => {
    const first = await hydra.add(SyncProduct, { productId: 7 });
    const second = await hydra.add(SyncProduct, { productId: 8 });

    assert.equal(first.created, true);
    assert.equal(second.created, true);
});

test('add accepts the same unique key on another job class', async () => {
    const first = await hydra.add(SyncProduct, { productId: 7 });
    const second = await hydra.add(SendEmail, { to: 'a@b.com' }, { unique: 'product:7' });

    assert.equal(first.created, true);
    assert.equal(second.created, true);
});

test('the unique option wins over the key from the job class', async () => {
    const result = await hydra.add(SyncProduct, { productId: 7 }, { unique: 'custom' });
    const row = await findJob(idOf(result));
    const sameProduct = await hydra.add(SyncProduct, { productId: 7 });

    assert.equal(row.unique_key, 'custom');
    assert.equal(sameProduct.created, true);
});

test('add only exposes the id after checking created', () => {
    const typeOnly = async () => {
        const result = await hydra.add(SendEmail, { to: 'a@b.com' });

        // @ts-expect-error
        result.id;
    };
});
