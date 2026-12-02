import type { JobContext, JsonValue } from "./types.ts";

export abstract class Job<TPayload extends JsonValue = JsonValue> {
    abstract handle(payload: TPayload, context: JobContext): Promise<void>;

    queue?(context: { payload: TPayload; }): string;
    attempts?(context: { payload: TPayload; }): number;
}

export type PayloadOf<J> = J extends new () => Job<infer P> ? P : never;
