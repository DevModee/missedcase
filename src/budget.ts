import { z } from "zod";

export const profileSchema = z.enum(["quick", "standard", "deep", "local"]);
export type Profile = z.infer<typeof profileSchema>;

export const limitsSchema = z.strictObject({
  timeoutMs: z.int().min(1).max(3_600_000),
  processTimeoutMs: z.int().min(1).max(600_000),
  maxProcesses: z.int().min(1).max(5000),
  maxMutants: z.int().min(0).max(1000),
  maxIterations: z.int().min(0).max(100000),
  repetitions: z.int().min(2).max(10),
  maxModelCalls: z.int().min(0).max(100),
  maxTokens: z.int().min(0).max(10_000_000),
});
export type Limits = z.infer<typeof limitsSchema>;

const standard: Limits = {
  timeoutMs: 120000,
  processTimeoutMs: 20000,
  maxProcesses: 120,
  maxMutants: 12,
  maxIterations: 200,
  repetitions: 3,
  maxModelCalls: 0,
  maxTokens: 0,
};
const profiles: Record<Profile, Limits> = {
  quick: { ...standard, timeoutMs: 30000, maxProcesses: 36, maxMutants: 3, maxIterations: 40 },
  standard,
  deep: {
    ...standard,
    timeoutMs: 600000,
    processTimeoutMs: 60000,
    maxProcesses: 600,
    maxMutants: 64,
    maxIterations: 2000,
    repetitions: 5,
  },
  local: { ...standard, maxMutants: 0, maxIterations: 0 },
};

export function limitsFor(
  profile: Profile,
  overrides: { [K in keyof Limits]?: Limits[K] | undefined } = {},
): Limits {
  const limits = limitsSchema.parse({ ...profiles[profile], ...overrides });
  if (profile === "local")
    return { ...limits, maxMutants: 0, maxIterations: 0, maxModelCalls: 0, maxTokens: 0 };
  return limits;
}

export class Budget {
  readonly start = performance.now();
  readonly pending = new Set<string>();
  processes = 0;
  iterations = 0;
  replayReservations = { iterations: 0, processes: 0 };
  mutants = 0;
  peakChildKiB = 0;

  constructor(readonly limits: Limits) {}
  get durationMs() {
    return Math.round(performance.now() - this.start);
  }
  get remainingMs() {
    return Math.max(0, this.limits.timeoutMs - this.durationMs);
  }
  get remainingIterations() {
    return Math.max(
      0,
      this.limits.maxIterations - this.iterations - this.replayReservations.iterations,
    );
  }
  defer(task: string) {
    this.pending.add(task);
  }
  canRun(task: string, needed = 1): boolean {
    if (this.remainingMs <= 0) this.defer(`time limit before ${task}`);
    else if (this.processes + this.replayReservations.processes + needed > this.limits.maxProcesses)
      this.defer(`process limit before ${task}`);
    else return true;
    return false;
  }
  begin(task: string): number {
    if (!this.canRun(task)) return 0;
    this.processes++;
    return Math.min(this.remainingMs, this.limits.processTimeoutMs);
  }
  summary() {
    return {
      limits: this.limits,
      processes: this.processes,
      iterations: this.iterations,
      mutants: this.mutants,
      durationMs: this.durationMs,
      controllerPeakKiB: process.resourceUsage().maxRSS,
      workerPeakKiB: this.peakChildKiB || null,
      modelCalls: 0,
      tokens: 0,
      partial: this.pending.size > 0,
      pending: [...this.pending],
    };
  }
}
