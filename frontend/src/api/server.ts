import { queryOptions, useQuery, type QueryFunctionContext } from "@tanstack/react-query";
import { useLasting } from "../hooks/useLasting";
import { api } from "./client";

const AWAKE_MS = 10 * 60_000;
const SLOW_MS = 1500;

/**
 * A free host stops a server that nobody has used for 15 minutes, and needs about a minute
 * to start it again. So the app wakes it on load and when the driver comes back to the
 * page, and keeps it awake while the page is in sight.
 */
export const serverUp = queryOptions({
  queryKey: ["server"],
  queryFn: ({ signal }) => api("/api/health", { signal }),
  staleTime: AWAKE_MS,
  refetchInterval: AWAKE_MS,
  refetchOnWindowFocus: true,
  retry: 60,
  retryDelay: 2000,
});

/** A query function that waits until the server is up before it asks anything. */
export function whenUp<T>(ask: (signal: AbortSignal) => Promise<T>) {
  return async ({ client, signal }: QueryFunctionContext): Promise<T> => {
    // If the server stays down, the request itself will say so.
    await client.fetchQuery(serverUp).catch(() => undefined);
    return ask(signal);
  };
}

/** True while the server starts: it takes longer to answer than one that is running. */
export function useServerStarting(): boolean {
  return useLasting(useQuery(serverUp).isFetching, SLOW_MS);
}
