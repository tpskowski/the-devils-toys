import { Worker } from "node:worker_threads";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { DicePhysicsReplay, FixedDice, PresentedDie } from "@devils-toys/shared";
type Simulation = { faces: number[]; replay: DicePhysicsReplay };
type Job = {
  dice: PresentedDie[];
  fixed?: FixedDice;
  resolve: (result: Simulation) => void;
  reject: (error: Error) => void;
};
export class DicePhysicsError extends Error {}
const queue: Job[] = [];
let running = 0;
/** Two isolated simulations at a time; a crowded throw cannot block room/chat I/O. */
export function simulate(dice: PresentedDie[], fixed?: FixedDice): Promise<Simulation> {
  return new Promise((resolve, reject) => {
    queue.push({ dice, fixed, resolve, reject });
    drain();
  });
}
function drain() {
  while (running < 2 && queue.length) {
    const job = queue.shift()!;
    running++;
    let worker: Worker;
    try {
      const compiled = new URL("./dice-physics-worker.js", import.meta.url);
      const require = createRequire(import.meta.url);
      worker = existsSync(compiled)
        ? new Worker(compiled, { execArgv: [] })
        : new Worker(
            "const {workerData}=require('node:worker_threads'); require(workerData.loader); require(workerData.module)",
            {
              eval: true,
              execArgv: [],
              workerData: {
                loader: require.resolve("tsx/cjs"),
                module: fileURLToPath(new URL("./dice-physics-worker.ts", import.meta.url))
              }
            }
          );
    } catch (error) {
      running--;
      job.reject(error instanceof Error ? error : new Error(String(error)));
      continue;
    }
    let finished = false;
    const finish = (error?: Error, result?: Simulation) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      void worker.terminate();
      running--;
      if (error) job.reject(error);
      else job.resolve(result!);
      drain();
    };
    const timer = setTimeout(
      () => finish(new DicePhysicsError("The physical throw timed out. Please roll again.")),
      15000
    );
    worker.once("message", (message: { result?: Simulation; error?: string }) =>
      finish(message.error ? new DicePhysicsError(message.error) : undefined, message.result)
    );
    worker.once("error", (error) => finish(error));
    worker.once("exit", () => {
      if (!finished) finish(new DicePhysicsError("The dice simulation stopped. Please roll again."));
    });
    worker.postMessage({ dice: job.dice, fixed: job.fixed });
  }
}
