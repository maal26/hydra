import { Pool } from "pg";
import { JobRegistry } from "./registry.ts";
import type { JobClass } from "./job.ts";
import type { Duration } from "./duration.ts";

type ConnectionOptions =
    | { connectionString: string; pool?: never; }
    | { pool: Pool; connectionString?: never; };


type Defaults = {
    queue: string;
    priority: number;
    attempts: number;
    backoff: Duration[];
    timeout: Duration;
};

const DEFAULTS: Defaults = {
    queue: 'default',
    priority: 5,
    attempts: 3,
    backoff: ['10s', '1m', '5m'],
    timeout: '2m'
};

export type HydraOptions = ConnectionOptions & {
    defaults?: Partial<Defaults>;
};


export class Hydra {
    private readonly pool: Pool;
    private readonly ownsPool: boolean;
    private readonly defaults: Defaults;
    private readonly registry = new JobRegistry();

    constructor(options: HydraOptions) {
        if (options.pool) {
            this.pool = options.pool;
            this.ownsPool = false;
        } else {
            this.pool = new Pool({ connectionString: options.connectionString });
            this.ownsPool = true;
        }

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
}