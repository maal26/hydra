import { test } from 'node:test';
import { Job, type PayloadOf } from '../src/job.ts';
import type { JobContext } from '../src/types.ts';

class SendEmail extends Job<{ to: string; }> {
    static jobName = 'send-email';

    async handle(payload: { to: string; }, context: JobContext): Promise<void> {

    }
}

test('PayloadOf extracts the payload type from a job class', () => {
    const ok: PayloadOf<typeof SendEmail> = { to: 'a@b.com' };

    // @ts-expect-error
    const bad: PayloadOf<typeof SendEmail> = { to: 123 };
});