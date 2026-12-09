import { Queue } from "bullmq";
import IORedis from "ioredis";

export const connection = () => new IORedis(process.env.REDIS_URL ?? "redis://localhost:6379", { maxRetriesPerRequest: null });

export type Jobs = {
  crawl: { clientId: number; crawlId: number };
  ask: { promptId: number; engine: string; fixId?: number };
  analyze: { answerId: number };
  verify: { fixId: number };
  techcheck: { fixId: number };
  gsc: { clientId?: number; days?: number };
  weekly: Record<string, never>;
  publish: { postId: number };
  socialSync: { accountId?: number; first?: boolean };
  socialStats: { accountId?: number };
  pdf: { html: string; footer?: string };
  factscan: { clientId: number };
};

const g = globalThis as unknown as { __offsetQueues?: Record<string, Queue> };
const queues = (g.__offsetQueues ??= {});

/** Getrennte Warteschlangen, damit langsame Crawls KI-Abfragen nicht blockieren. */
export const QUEUE_OF: Record<keyof Jobs, string> = {
  crawl: "crawl", ask: "ai", analyze: "ai", verify: "ai", techcheck: "fixes", gsc: "sync", weekly: "sync",
  publish: "publish", socialSync: "social", socialStats: "social", pdf: "pdf", factscan: "crawl",
};

export function queue(name: string) {
  return (queues[name] ??= new Queue(name, { connection: connection(), defaultJobOptions: { removeOnComplete: 500, removeOnFail: 1000, attempts: 3, backoff: { type: "exponential", delay: 60_000 } } }));
}

export async function enqueue<K extends keyof Jobs>(name: K, data: Jobs[K], opts: { delay?: number; jobId?: string; attempts?: number; removeOnComplete?: number; removeOnFail?: number } = {}) {
  return queue(QUEUE_OF[name]).add(name, data, opts);
}

export const scheduleVerify = (fixId: number, delayMs: number) => enqueue("verify", { fixId }, { delay: delayMs, jobId: `verify-${fixId}-${Date.now()}` });
