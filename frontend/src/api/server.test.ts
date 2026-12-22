import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "./client";
import { whenUp } from "./server";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A server that cannot be reached until its `answers`-th request; returns what it was asked. */
function serverThatStarts(answers: number): string[] {
  const asked: string[] = [];
  vi.stubGlobal("fetch", (url: string) => {
    asked.push(url);
    return asked.length < answers
      ? Promise.reject(new TypeError("Failed to fetch"))
      : Promise.resolve(new Response("{}"));
  });
  return asked;
}

const askTwice = (client: QueryClient) =>
  ["a", "b"].map((name) =>
    client.fetchQuery({
      queryKey: [name],
      queryFn: whenUp((signal) => api(`/${name}`, { signal })),
    }),
  );

it("asks nothing else until a sleeping server is up", async () => {
  const asked = serverThatStarts(4);
  const answers = Promise.all(askTwice(new QueryClient()));
  await vi.advanceTimersByTimeAsync(10_000);
  await answers;
  expect(asked).toEqual([...Array<string>(4).fill("/api/health"), "/a", "/b"]);
});

it("does not check a server again that has just answered", async () => {
  const asked = serverThatStarts(1);
  const client = new QueryClient();
  await Promise.all(askTwice(client));
  await vi.advanceTimersByTimeAsync(60_000);
  await client.fetchQuery({ queryKey: ["c"], queryFn: whenUp((signal) => api("/c", { signal })) });
  expect(asked).toEqual(["/api/health", "/a", "/b", "/c"]);
});
