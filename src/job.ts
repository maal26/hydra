import type { Duration } from './duration.ts';
import type { AddContext, JobContext, JsonValue } from './types.ts';

export abstract class Job<TPayload extends JsonValue = JsonValue> {
    abstract handle(payload: TPayload, context: JobContext): Promise<void>;

    queue?(context: AddContext<TPayload>): string;
    attempts?(context: AddContext<TPayload>): number;
    priority?(context: AddContext<TPayload>): number;
    timeout?(context: AddContext<TPayload>): Duration;
    uniqueKey?(context: AddContext<TPayload>): string;
}

export type JobClass<TPayload extends JsonValue = JsonValue> = {
    jobName: string;
    new (): Job<TPayload>;
};

export type PayloadOf<J extends JobClass> = J extends new () => Job<infer P> ? P : never;
