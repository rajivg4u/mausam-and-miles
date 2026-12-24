// Request-local instrumentation for authenticated server route responses.
// No SQL, identifiers, coordinates, tokens or provider details in the header.
type Metric = "auth" | "quota" | "forecast" | "discovery" | "attractions" | "outbound" | "inbound" | "personal" | "nearby"
  | `${"outbound" | "inbound"}_${"cache" | "provider" | "decode" | "geometry" | "schedule"}`;

export function createServerTiming(clock = () => performance.now()) {
  const start = clock();
  const measurements: string[] = [];
  const duration = (from: number) => Math.max(0, Math.round(clock() - from));

  async function measure<T>(metric: Metric, task: () => PromiseLike<T> | T): Promise<T> {
    const from = clock();
    try {
      return await task();
    } finally {
      measurements.push(`${metric};dur=${duration(from)}`);
    }
  }

  // Call only after verified user and quota admission. Never add instrumentation
  // to authentication/limiter denial responses; preserve their Retry-After etc.
  function finish<T extends Response>(response: T): T {
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.append("Server-Timing", [...measurements, `app;dur=${duration(start)}`].join(", "));
    return response;
  }

  return { measure, finish };
}
export type ServerTiming = ReturnType<typeof createServerTiming>;
