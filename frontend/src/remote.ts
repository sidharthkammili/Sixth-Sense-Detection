import { useEffect, useReducer, useState } from 'react';

type RequestResult<T> = { data?: T; error?: string };

export function useRemote<T>(load: (signal: AbortSignal) => Promise<T>, pollIntervalMs?: number) {
  const [result, setResult] = useState<{ load: typeof load; value: RequestResult<T> }>();
  const [reloadVersion, reload] = useReducer((value: number) => value + 1, 0);

  useEffect(() => {
    const controller = new AbortController();
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      try {
        const data = await load(controller.signal);
        // A reload or a new query may supersede this request before it settles.
        if (!controller.signal.aborted) setResult({ load, value: { data } });
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult(previous => ({ load, value: {
            data: previous?.load === load ? previous.value.data : undefined,
            error: error instanceof Error ? error.message : 'The request failed.',
          } }));
        }
      } finally {
        // Schedule after the request settles so slow polls do not overlap.
        if (!controller.signal.aborted && pollIntervalMs) pollTimer = setTimeout(refresh, pollIntervalMs);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(pollTimer);
    };
  }, [load, pollIntervalMs, reloadVersion]);

  // A new query must not display the previous query's data while it loads.
  const currentResult = result?.load === load ? result.value : undefined;
  return { data: currentResult?.data, error: currentResult?.error, reload };
}
