import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toMs } from '../src/duration.ts';

test('a number is already in milliseconds', () => {
    assert.equal(toMs(500), 500);
});

test('converts each unit', () => {
    assert.equal(toMs('500ms'), 500);
    assert.equal(toMs('30s'), 30_000);
    assert.equal(toMs('5m'), 300_000);
    assert.equal(toMs('2h'), 7_200_000);
    assert.equal(toMs('1d'), 86_400_000);
});

test('accepts decimals and rounds to whole milliseconds', () => {
    assert.equal(toMs('1.5h'), 5_400_000);
    assert.equal(toMs('1.1s'), 1_100);
});

test('rejects strings the type lets through', () => {
    for (const value of ['-5s', '1e3s', '0x10s', '30 s'] as const) {
        assert.throws(() => toMs(value), TypeError);
    }
});

test('rejects strings the type already rejects', () => {
    // @ts-expect-error unknown unit
    assert.throws(() => toMs('30sec'), TypeError);
    // @ts-expect-error missing unit
    assert.throws(() => toMs('30'), TypeError);
});
