import { Pool } from 'pg';
import type { JsonValue } from './types.ts';

export type NewJob = {
    name: string;
    queue: string;
    priority: number;
    maxAttempts: number;
    timeoutMs: number;
    payload: JsonValue;
    runAt: Date | null;
    delayMs: number;
    uniqueKey: string | null;
    uniqueUntil: 'started' | 'finished' | null;
};

export class Store {
    private readonly pool: Pool;

    constructor(pool: Pool) {
        this.pool = pool;
    }

    async insertJob(job: NewJob): Promise<string | null> {
        const result = await this.pool.query<{ id: string }>(
            `
            INSERT INTO jobs (name, queue, priority, max_attempts, timeout_ms, payload, run_at, unique_key, unique_until)
            VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, now() + $8 * interval '1 millisecond'), $9, $10)
            ON CONFLICT DO NOTHING
            RETURNING id
        `,
            [
                job.name,
                job.queue,
                job.priority,
                job.maxAttempts,
                job.timeoutMs,
                JSON.stringify(job.payload),
                job.runAt,
                job.delayMs,
                job.uniqueKey,
                job.uniqueUntil,
            ],
        );

        return result.rows[0]?.id ?? null;
    }
}
