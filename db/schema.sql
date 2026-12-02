-- Column order follows tuple layout, not meaning: fixed-width NOT NULL columns
-- first (8, 4, then 2 bytes), nullable fixed-width next, text and jsonb last.

CREATE TABLE workers (
    id           bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    started_at   timestamptz NOT NULL DEFAULT now(),
    heartbeat_at timestamptz NOT NULL DEFAULT now(),
    pid          integer     NOT NULL,
    concurrency  smallint    NOT NULL CHECK (concurrency > 0),
    name         text        NOT NULL,
    host         text        NOT NULL,
    queues       text[]      NOT NULL
);

-- on_* hold the callback job to enqueue, already resolved (same shape as an
-- element of jobs.chain_next).
CREATE TABLE batches (
    id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at  timestamptz NOT NULL DEFAULT now(),
    total       integer     NOT NULL CHECK (total > 0),
    pending     integer     NOT NULL CHECK (pending >= 0),
    failed      integer     NOT NULL DEFAULT 0 CHECK (failed >= 0),
    finished_at timestamptz,
    on_complete jsonb,
    on_success  jsonb,
    on_failure  jsonb,
    CHECK (pending <= total AND failed <= total)
);

-- One value per chain, shared by every job of that chain.
CREATE SEQUENCE chain_id_seq;

CREATE TABLE jobs (
    id           bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    run_at       timestamptz NOT NULL DEFAULT now(),
    created_at   timestamptz NOT NULL DEFAULT now(),
    timeout_ms   integer     NOT NULL,
    priority     smallint    NOT NULL CHECK (priority BETWEEN 0 AND 9),
    attempt      smallint    NOT NULL DEFAULT 0,
    max_attempts smallint    NOT NULL CHECK (max_attempts > 0),
    -- No FK to workers: an expired locked_until is what frees a job, and the
    -- FK would take a KEY SHARE lock on the worker row at every claim.
    locked_by    bigint,
    locked_until timestamptz,
    finished_at  timestamptz,
    batch_id     bigint      REFERENCES batches (id),
    chain_id     bigint,
    name         text        NOT NULL,
    queue        text        NOT NULL,
    state        text        NOT NULL DEFAULT 'available'
                 CHECK (state IN ('available', 'running', 'completed', 'failed', 'cancelled')),
    payload      jsonb       NOT NULL,
    unique_key   text,
    unique_until text        CHECK (unique_until IN ('started', 'finished')),
    -- Jobs still to run after this one, in order. The first is enqueued in the
    -- transaction that completes this job and inherits the rest.
    chain_next   jsonb,
    CHECK ((state = 'running') = (locked_until IS NOT NULL)),
    CHECK ((unique_key IS NULL) = (unique_until IS NULL))
);

-- Claim: one queue is read already in ORDER BY priority, run_at, id.
CREATE INDEX jobs_claim_idx ON jobs (queue, priority, run_at, id)
    WHERE state = 'available';

-- Heartbeat, expired leases and "what is each worker running". Deliberately
-- not on locked_until, so the heartbeat UPDATE stays HOT.
CREATE INDEX jobs_running_idx ON jobs (locked_by)
    WHERE state = 'running';

-- Retention.
CREATE INDEX jobs_finished_idx ON jobs (state, finished_at)
    WHERE finished_at IS NOT NULL;

-- 'started' only guards a job that never ran: once attempt > 0 it leaves the
-- index for good, so a retry going back to 'available' cannot collide.
CREATE UNIQUE INDEX jobs_unique_idx ON jobs (name, unique_key)
    WHERE unique_key IS NOT NULL AND (
        (unique_until = 'finished' AND state IN ('available', 'running'))
        OR (unique_until = 'started' AND state = 'available' AND attempt = 0)
    );

CREATE INDEX jobs_batch_idx ON jobs (batch_id)
    WHERE batch_id IS NOT NULL;

CREATE INDEX jobs_chain_idx ON jobs (chain_id)
    WHERE chain_id IS NOT NULL;

-- A row is inserted at claim with outcome NULL and closed when the attempt
-- ends, so a worker that dies mid-job still leaves a trace.
CREATE TABLE attempts (
    job_id        bigint      NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    worker_id     bigint      NOT NULL,
    started_at    timestamptz NOT NULL DEFAULT now(),
    attempt       smallint    NOT NULL,
    finished_at   timestamptz,
    worker_name   text        NOT NULL,
    outcome       text        CHECK (outcome IN ('completed', 'failed', 'timed_out', 'lease_expired')),
    error_message text,
    error_stack   text,
    PRIMARY KEY (job_id, attempt)
);
