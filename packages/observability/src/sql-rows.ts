/**
 * `ErrorReporterDb["execute"]` answers in the driver's own shape: `{ rows }`
 * from node-postgres, Neon's WebSocket pool and PGlite, a bare array from some
 * HTTP drivers (and a test double can return either). Every caller in this
 * package that reads rows back from a raw statement goes through here once,
 * rather than each re-deriving the same `Array.isArray` check.
 */
export function rowsFrom(result: unknown): readonly Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  const found = (result as { rows?: unknown } | null)?.rows;
  return Array.isArray(found) ? (found as Record<string, unknown>[]) : [];
}

/**
 * `bigserial(..., { mode: "bigint" })` round-trips through a raw `execute()`
 * as whatever the driver's wire-protocol parser produced for `int8` — a
 * string from node-postgres' default parser, sometimes a `number` from a
 * driver that parses eagerly, occasionally already a `bigint`. The query
 * BUILDER maps this for you from the column's declared mode; a raw statement
 * does not, so every row this package reads back converts it explicitly
 * rather than letting three driver-dependent shapes leak into `ErrorLogRow`.
 */
export function toBigInt(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  return BigInt(value as string | number);
}
