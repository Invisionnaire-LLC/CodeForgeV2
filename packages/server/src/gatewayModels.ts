import { MAX_ACCOUNT_MODELS } from "@codeforge/contracts";

/**
 * The models a gateway offers, read when the user asks a gateway account to refresh its models
 * (decision 293). Claude Code reaches a gateway through `ANTHROPIC_BASE_URL`; the same address
 * answers `GET /v1/models`, in Anthropic's format or OpenAI's (LiteLLM), both a `data` list of
 * objects with an `id`. Only the address and token the user set on the account are used.
 */

/** The most ids an account keeps (decision 295). */
const MAX_MODELS = MAX_ACCOUNT_MODELS;

/** Model ids in alphabetical order, numbers by value: glm-5 before glm-5.3 before glm-10. */
export const byModelName = (a: string, b: string) =>
  a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
/** A model list is small; a larger answer is refused rather than read. */
const MAX_BYTES = 1024 * 1024;

export class GatewayModelsError extends Error {
  readonly code: "auth_required" | "provider_error";
  constructor(code: "auth_required" | "provider_error", message: string) {
    super(message);
    this.name = "GatewayModelsError";
    this.code = code;
  }
}

/** Claude Code's `ANTHROPIC_CUSTOM_HEADERS`: one `Name: Value` per line. */
function customHeaders(text: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of (text ?? "").split("\n")) {
    const at = line.indexOf(":");
    if (at <= 0) continue;
    const name = line.slice(0, at).trim();
    if (/^[A-Za-z0-9-]+$/.test(name)) headers[name] = line.slice(at + 1).trim();
  }
  return headers;
}

/**
 * The host and port a gateway account talks to, for showing (decision 294): never the path or
 * any credentials in the address. Null when the account has no gateway, or one that is no address.
 */
export function gatewayHost(values: Readonly<Record<string, string>>): string | null {
  const base = values.ANTHROPIC_BASE_URL?.trim();
  if (!base) return null;
  try {
    const url = new URL(base);
    return url.protocol === "http:" || url.protocol === "https:" ? url.host : null;
  } catch {
    return null;
  }
}

/** The gateway's address from the account's variables, or null when it has none. */
export function gatewayAddress(values: Readonly<Record<string, string>>): URL | null {
  const base = values.ANTHROPIC_BASE_URL?.trim();
  if (!base) return null;
  let url: URL;
  try {
    url = new URL(`${base.replace(/\/+$/, "")}/v1/models`);
  } catch {
    throw new GatewayModelsError("provider_error", "ANTHROPIC_BASE_URL is not an address.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new GatewayModelsError("provider_error", "ANTHROPIC_BASE_URL must be http or https.");
  }
  url.searchParams.set("limit", "1000");
  return url;
}

/** Model ids from a `/v1/models` answer: in order, once each, wildcard routes left out. */
export function modelIds(body: unknown): string[] {
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) {
    throw new GatewayModelsError("provider_error", "The gateway's model list has no data.");
  }
  const ids: string[] = [];
  for (const item of data) {
    const id = (item as { id?: unknown } | null)?.id;
    if (typeof id !== "string" || !/^\S{1,200}$/.test(id) || id.includes("*")) continue;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * The ids a gateway lists in alphabetical order, the account's current default first when the
 * gateway still has it (decision 295). Null when the account has no gateway address.
 */
export async function readGatewayModels(
  values: Readonly<Record<string, string>>,
  current: readonly string[],
  fetchFn: typeof fetch = fetch,
  timeoutMs = 10_000,
): Promise<string[] | null> {
  const url = gatewayAddress(values);
  if (!url) return null;
  const headers: Record<string, string> = {
    ...customHeaders(values.ANTHROPIC_CUSTOM_HEADERS),
    "anthropic-version": "2023-06-01",
    accept: "application/json",
  };
  if (values.ANTHROPIC_AUTH_TOKEN) headers.authorization = `Bearer ${values.ANTHROPIC_AUTH_TOKEN}`;
  if (values.ANTHROPIC_API_KEY) headers["x-api-key"] = values.ANTHROPIC_API_KEY;
  let response: Response;
  try {
    response = await fetchFn(url, {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new GatewayModelsError("provider_error", `The gateway at ${url.origin} did not answer.`);
  }
  if (response.status === 401 || response.status === 403) {
    throw new GatewayModelsError("auth_required", "The gateway refused the account's token.");
  }
  if (!response.ok) {
    throw new GatewayModelsError(
      "provider_error",
      `The gateway answered ${response.status} for its model list.`,
    );
  }
  const declared = Number(response.headers.get("content-length") ?? 0);
  const text = declared > MAX_BYTES ? "" : await response.text();
  if (declared > MAX_BYTES || text.length > MAX_BYTES) {
    throw new GatewayModelsError("provider_error", "The gateway's model list is too large.");
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new GatewayModelsError("provider_error", "The gateway's model list is not JSON.");
  }
  const ids = modelIds(body).sort(byModelName);
  if (ids.length === 0) {
    throw new GatewayModelsError("provider_error", "The gateway lists no models.");
  }
  const first = current[0];
  const ordered = first && ids.includes(first) ? [first, ...ids.filter((id) => id !== first)] : ids;
  return ordered.slice(0, MAX_MODELS);
}
