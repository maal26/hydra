import { Pool } from 'pg';
import { JobRegistry } from './registry.ts';
import type { JobClass, PayloadOf } from './job.ts';
import { toMs, type Duration } from './duration.ts';
import { Store } from './store.ts';
import { Worker, type WorkerOptions } from './worker.ts';

type ConnectionOptions =
    | { connectionString: string; pool?: never }
    | { pool: Pool; connectionString?: never };

type JobConfig = {
    queue: string;
    priority: number;
    attempts: number;
    timeout: Duration;
};

type Defaults = JobConfig & {
    backoff: Duration[];
};

const DEFAULTS: Defaults = {
    queue: 'default',
    priority: 5,
    attempts: 3,
    backoff: ['10s', '1m', '5m'],
    timeout: '2m',
};

export type HydraOptions = ConnectionOptions & {
    defaults?: Partial<Defaults>;
};

type Schedule = { delay?: Duration; runAt?: never } | { runAt?: Date; delay?: never };

export type AddOptions = Schedule & Partial<JobConfig> & { unique?: string };

export type AddResult = { created: true; id: string } | { created: false };

function assertInteger(name: string, value: number, min: number, max: number): void {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new RangeError(`${name} must be an integer between ${min} and ${max}, got ${value}`);
    }
}

export class Hydra {
    private readonly pool: Pool;
    private readonly ownsPool: boolean;
    private readonly defaults: Defaults;
    private readonly registry = new JobRegistry();
    private readonly store: Store;

    constructor(options: HydraOptions) {
        if (options.pool) {
            this.pool = options.pool;
            this.ownsPool = false;
        } else {
            this.pool = new Pool({ connectionString: options.connectionString });
            this.ownsPool = true;
        }

        this.store = new Store(this.pool);

        const defaults = options.defaults ?? {};

        this.defaults = {
            queue: defaults.queue ?? DEFAULTS.queue,
            priority: defaults.priority ?? DEFAULTS.priority,
            attempts: defaults.attempts ?? DEFAULTS.attempts,
            backoff: defaults.backoff ?? DEFAULTS.backoff,
            timeout: defaults.timeout ?? DEFAULTS.timeout,
        };
    }

    async close(): Promise<void> {
        if (this.ownsPool) {
            await this.pool.end();
        }
    }

    register(job: JobClass): void {
        this.registry.register(job);
    }

    async add<J extends JobClass>(
        job: J,
        payload: PayloadOf<J>,
        options: AddOptions = {},
    ): Promise<AddResult> {
        const config = this.resolve(job, payload, options);
        const timeoutMs = toMs(config.timeout);
        const uniqueKey = options.unique ?? job.uniqueKey?.({ payload }) ?? null;

        assertInteger('priority', config.priority, 0, 9);
        assertInteger('attempts', config.attempts, 1, 32_767);
        assertInteger('timeout', timeoutMs, 1, 2_147_483_647);

        const id = await this.store.insertJob({
            name: job.jobName,
            queue: config.queue,
            priority: config.priority,
            maxAttempts: config.attempts,
            timeoutMs,
            payload,
            runAt: options.runAt ?? null,
            delayMs: options.delay === undefined ? 0 : toMs(options.delay),
            uniqueKey,
            uniqueUntil: uniqueKey === null ? null : 'finished',
        });

        return id === null ? { created: false } : { created: true, id };
    }

    private resolve<J extends JobClass>(
        job: J,
        payload: PayloadOf<J>,
        options: AddOptions,
    ): JobConfig {
        const context = { payload };

        return {
            queue: options.queue ?? job.queue?.(context) ?? this.defaults.queue,
            priority: options.priority ?? job.priority?.(context) ?? this.defaults.priority,
            attempts: options.attempts ?? job.attempts?.(context) ?? this.defaults.attempts,
            timeout: options.timeout ?? job.timeout?.(context) ?? this.defaults.timeout,
        };
    }

    worker(options: WorkerOptions): Worker {
        return new Worker(this.store, this.registry, options);
    }
}
