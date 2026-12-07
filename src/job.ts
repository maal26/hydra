import type { Duration } from './duration.ts';
import type { AddContext, JobContext, JsonValue } from './types.ts';

export abstract class Job<TPayload extends JsonValue = JsonValue> {
    // type-only: keeps TPayload in the instance type so PayloadOf can infer it
    declare private readonly payloadType: TPayload;

    abstract handle(payload: TPayload, context: JobContext): Promise<void>;
}

export type JobClass<TPayload extends JsonValue = JsonValue> = {
    jobName: string;
    queue?(context: AddContext<TPayload>): string;
    priority?(context: AddContext<TPayload>): number;
    attempts?(context: AddContext<TPayload>): number;
    timeout?(context: AddContext<TPayload>): Duration;
    uniqueKey?(context: AddContext<TPayload>): string;
    new (): Job<TPayload>;
};

export type PayloadOf<J extends JobClass> = J extends new () => Job<infer P> ? P : never;
