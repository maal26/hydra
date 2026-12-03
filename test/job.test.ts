import { test } from 'node:test';
import { Job, type PayloadOf } from '../src/job.ts';
import type { JobContext } from '../src/types.ts';

class SendEmail extends Job<{ to: string }> {
    static jobName = 'send-email';

    async handle(payload: { to: string }, context: JobContext): Promise<void> {}
}

class NoName extends Job<{ to: string }> {
    async handle() {}
}

type Charge = { orderId: number; amount: number };

class ChargeCard extends Job<Charge> {
    static jobName = 'charge-card';

    static queue() {
        return 'payments';
    }

    static attempts({ payload }: { payload: Charge }) {
        return payload.amount > 10_000 ? 10 : 5;
    }

    async handle() {}
}

class BadQueue extends Job<{ to: string }> {
    static jobName = 'bad-queue';

    static queue() {
        return 42;
    }

    async handle() {}
}

test('PayloadOf extracts the payload type from a job class', () => {
    const ok: PayloadOf<typeof SendEmail> = { to: 'a@b.com' };

    // @ts-expect-error
    const bad: PayloadOf<typeof SendEmail> = { to: 123 };

    // @ts-expect-error
    type Rejected = PayloadOf<typeof NoName>;
});

test('JobClass accepts static config methods and checks their return types', () => {
    const ok: PayloadOf<typeof ChargeCard> = { orderId: 1, amount: 500 };

    // @ts-expect-error
    type BadConfig = PayloadOf<typeof BadQueue>;
});
