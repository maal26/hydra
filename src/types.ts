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