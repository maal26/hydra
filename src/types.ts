export type JsonValue =
    | string
    | number
    | boolean
    | null
    | JsonValue[]
    | { [key: string]: JsonValue; };

export type JobContext = {
    jobId: string;
    attempt: number;
    signal: AbortSignal;
};

export type AddContext<TPayload extends JsonValue> = {
    payload: TPayload;
};