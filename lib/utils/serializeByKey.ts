const lastRuns = new Map<string, Promise<unknown>>();

/**
 * Runs tasks with the same key one after another, in call order. A failed task does
 * not stop the next one. Only covers callers within this server process.
 */
export async function serializeByKey<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = lastRuns.get(key);
  const run = (async () => {
    await previous?.catch(() => undefined);
    return task();
  })();
  lastRuns.set(key, run);

  try {
    return await run;
  } finally {
    if (lastRuns.get(key) === run) lastRuns.delete(key);
  }
}
