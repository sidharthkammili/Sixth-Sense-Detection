import { useEffect, useReducer, useState } from 'react';

type Result<T> = { data?: T; error?: string };

export function useRemote<T>(load: (signal: AbortSignal) => Promise<T>, pollMs?: number) {
  const [result, setResult] = useState<{ load: typeof load; value: Result<T> }>();
  const [revision, reload] = useReducer((value: number) => value + 1, 0);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      try {
        const data = await load(controller.signal);
        if (!controller.signal.aborted) setResult({ load, value: { data } });
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult(previous => ({ load, value: {
            data: previous?.load === load ? previous.value.data : undefined,
            error: error instanceof Error ? error.message : 'The request failed.',
          } }));
        }
      } finally {
        if (!controller.signal.aborted && pollMs) timer = setTimeout(refresh, pollMs);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [load, pollMs, revision]);

  return { data: result?.load === load ? result.value.data : undefined,
    error: result?.load === load ? result.value.error : undefined, reload };
}
