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

export type ClaimedJob = {
    id: string;
    name: string;
    payload: JsonValue;
    attempt: number;
    maxAttempts: number;
    timeoutMs: number;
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

    async claimJob(queues: string[], leaseMs: number): Promise<ClaimedJob | null> {
        const result = await this.pool.query<ClaimedJob>(
            `
        UPDATE jobs
        SET state = 'running',
            attempt = attempt + 1,
            locked_until = now() + $2 * interval '1 millisecond'
        WHERE id = (
            SELECT id
            FROM jobs
            WHERE state = 'available'
            AND queue = ANY($1)
            AND run_at <= now()
            ORDER BY priority, run_at, id
            LIMIT 1
            FOR UPDATE SKIP LOCKED
        )
        RETURNING id, name, payload, attempt, max_attempts AS "maxAttempts", timeout_ms AS "timeoutMs"
        `,
            [queues, leaseMs],
        );

        return result.rows[0] ?? null;
    }

    async completeJob(id: string): Promise<void> {
        await this.pool.query(
            `
        UPDATE jobs
        SET state = 'completed', finished_at = now(), locked_until = NULL
        WHERE id = $1 AND state = 'running'
        `,
            [id],
        );
    }

    async failJob(id: string): Promise<void> {
        await this.pool.query(
            `
        UPDATE jobs
        SET state = 'failed', finished_at = now(), locked_until = NULL
        WHERE id = $1 AND state = 'running'
        `,
            [id],
        );
    }
}
