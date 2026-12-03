import test from "node:test";
import assert from "node:assert/strict";
import { Job } from "../src/job.ts";
import { JobRegistry } from "../src/registry.ts";

class SendEmail extends Job<{ to: string; }> {
    static jobName = 'send-email';

    async handle() { }
}

class Impostor extends Job<{ to: string; }> {
    static jobName = 'send-email';

    async handle() { }
}

test('finds a registered job by name', () => {
    const registry = new JobRegistry();

    registry.register(SendEmail);

    assert.equal(registry.get('send-email'), SendEmail);
});

test('returns undefined for an unknown name', () => {
    assert.equal(new JobRegistry().get('nope'), undefined);
});

test('registering the same class twice is not allowed', () => {
    const registry = new JobRegistry();

    registry.register(SendEmail);
    registry.register(SendEmail);

    assert.equal(registry.get('send-email'), SendEmail);
});

test('rejects another class with the same name', () => {
    const registry = new JobRegistry();

    registry.register(SendEmail);

    assert.throws(() => registry.register(Impostor), /already registered/);
});