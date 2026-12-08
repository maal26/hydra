import { Hydra } from '../src/hydra.ts';
import { Job } from '../src/job.ts';

const connectionString = process.env.DATABASE_URL as string | undefined;

if (connectionString === undefined) {
    throw new Error('DATABASE_URL is not set');
}

const hydra = new Hydra({ connectionString });

class SendEmail extends Job<{ to: string }> {
    static jobName = 'send-email';

    static queue() {
        return 'emails';
    }

    async handle(payload: { to: string }) {
        console.log('sending email to', payload.to);
    }
}

hydra.register(SendEmail);

const result = await hydra.add(SendEmail, { to: 'a@b.com' });

console.log(result);

const worker = hydra.worker({
    queues: ['emails'],
    leaseMs: 30_000,
    pollIntervalMs: 1_000,
});

await worker.start();

process.on('SIGINT', async () => {
    await worker.stop();
    await hydra.close();
});
