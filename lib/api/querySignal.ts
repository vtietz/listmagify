/**
 * The signal that aborts a query's request when the query is cancelled.
 *
 * Once a query has read it, React Query also cancels the query when its last component
 * unmounts. React mounts components twice in development, which would send every first
 * request twice, so the signal is only read after that.
 */
export async function getQuerySignal(context: { signal: AbortSignal }): Promise<AbortSignal> {
  await Promise.resolve();
  return context.signal;
}
