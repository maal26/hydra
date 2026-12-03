const jobs = new Map<string, number>();
const attempts = jobs.get('send-email');

if (attempts === undefined) {
    throw new Error('job not registered');
}

const total: number = attempts;
console.log(total);
