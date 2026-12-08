import { setTimeout as sleep } from 'node:timers/promises';

import type { JobRegistry } from './registry.ts';
import type { Store } from './store.ts';

export type WorkerOptions = {
    queues: string[];
    leaseMs: number;
    pollIntervalMs: number;
};

export class Worker {
    private readonly store: Store;
    private readonly registry: JobRegistry;
    private readonly options: WorkerOptions;
    private controller: AbortController | null = null;
    private loop: Promise<void> | null = null;

    constructor(store: Store, registry: JobRegistry, options: WorkerOptions) {
        this.store = store;
        this.registry = registry;
        this.options = options;
    }

    async start(): Promise<void> {
        if (this.loop !== null) {
            return;
        }

        this.controller = new AbortController();
        this.loop = this.run(this.controller.signal);
    }

    async stop(): Promise<void> {
        this.controller?.abort();
        await this.loop;
        this.loop = null;
    }

    private async run(signal: AbortSignal): Promise<void> {
        while (!signal.aborted) {
            let processed = false;

            try {
                processed = await this.processNext();
            } catch {
                // the database is unreachable: back off like an empty queue
            }

            if (!processed) {
                await sleep(this.options.pollIntervalMs, undefined, { signal }).catch(() => {});
            }
        }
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
