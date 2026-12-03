import type { JobClass } from "./job.ts";

export class JobRegistry {
    private readonly jobs = new Map<string, JobClass>();

    register(job: JobClass): void {
        const existing = this.jobs.get(job.jobName);

        if (existing === job) {
            return;
        }

        if (existing !== job) {
            throw new Error(`Job name "${job.jobName}" is already registered by another class`);
        }

        this.jobs.set(job.jobName, job);
    }

    get(name: string): JobClass | undefined {
        return this.jobs.get(name);
    }
}