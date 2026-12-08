import type { JobRegistry } from './registry.ts';
import type { Store } from './store.ts';

export type WorkerOptions = {
    queues: string[];
    leaseMs: number;
};

export class Worker {
    private readonly store: Store;
    private readonly registry: JobRegistry;
    private readonly options: WorkerOptions;

    constructor(store: Store, registry: JobRegistry, options: WorkerOptions) {
        this.store = store;
        this.registry = registry;
        this.options = options;
    }

    async processNext(): Promise<boolean> {
        const claimed = await this.store.claimJob(this.options.queues, this.options.leaseMs);

        if (claimed === null) {
            return false;
        }

        try {
            const jobClass = this.registry.get(claimed.name);

            if (jobClass === undefined) {
                throw new Error(`No job registered with the name "${claimed.name}"`);
            }

            await new jobClass().handle(claimed.payload, {
                jobId: claimed.id,
                attempt: claimed.attempt,
                signal: new AbortController().signal,
            });
        } catch {
            await this.store.failJob(claimed.id);

            return true;
        }

        await this.store.completeJob(claimed.id);

        return true;
    }
}
