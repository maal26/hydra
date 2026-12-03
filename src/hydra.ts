import { Pool } from "pg";
import { JobRegistry } from "./registry.ts";
import type { JobClass } from "./job.ts";

type ConnectionOptions =
    | { connectionString: string; pool?: never; }
    | { pool: Pool; connectionString?: never; };

export type HydraOptions = ConnectionOptions;

export class Hydra {
    private readonly pool: Pool;
    private readonly ownsPool: boolean;
    private readonly registry = new JobRegistry();

    constructor(options: HydraOptions) {
        if (options.pool) {
            this.pool = options.pool;
            this.ownsPool = false;
        } else {
            this.pool = new Pool({ connectionString: options.connectionString });
            this.ownsPool = true;
        }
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