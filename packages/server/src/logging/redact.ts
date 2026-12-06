const SENSITIVE_KEY =
  /token|secret|password|passphrase|authorization|cookie|api[-_]?key|credential/i;
const MAX_DEPTH = 6;

export const REDACTED = "[redacted]";

/** Copies `value` with credential-like keys replaced, so a careless field never reaches disk. */
export function redact(value: unknown, depth = 0): unknown {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  if (value === null || typeof value !== "object") return value;
  if (depth >= MAX_DEPTH) return "[truncated]";
  if (Array.isArray(value)) return value.map((entry) => redact(entry, depth + 1));

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    out[key] = SENSITIVE_KEY.test(key) ? REDACTED : redact(entry, depth + 1);
  }
  return out;
}
