import type { InstanceView } from "@codeforge/contracts";
import { noopLogger } from "@codeforge/shared";
import { describe, expect, it } from "vitest";
import {
  GatewayModelsError,
  gatewayAddress,
  gatewayHost,
  modelIds,
  readGatewayModels,
} from "./gatewayModels.ts";
import { createProviderRegistry } from "./providers.ts";

const GATEWAY = {
  ANTHROPIC_BASE_URL: "http://127.0.0.1:4401/",
  ANTHROPIC_AUTH_TOKEN: "sk-local",
};

/** A fetch that answers once with the given body and records what it was asked. */
function answering(body: unknown, status = 200) {
  const asked: { url: string; headers: Record<string, string> }[] = [];
  const fetchFn = (async (url: URL, init?: RequestInit) => {
    asked.push({ url: String(url), headers: { ...(init?.headers as Record<string, string>) } });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as typeof fetch;
  return { fetchFn, asked };
}

describe("a gateway's model list (decision 293)", () => {
  it("asks the account's own address with its token, in Anthropic's style", async () => {
    const { fetchFn, asked } = answering({ data: [{ id: "kimi-k3.1" }] });
    await readGatewayModels(
      { ...GATEWAY, ANTHROPIC_CUSTOM_HEADERS: "X-Team: forge\nbad header" },
      [],
      fetchFn,
    );
    expect(asked).toEqual([
      {
        url: "http://127.0.0.1:4401/v1/models?limit=1000",
        headers: {
          "X-Team": "forge",
          "anthropic-version": "2023-06-01",
          accept: "application/json",
          authorization: "Bearer sk-local",
        },
      },
    ]);
    const key = answering({ data: [{ id: "claude-x" }] });
    await readGatewayModels(
      { ANTHROPIC_BASE_URL: "https://api.example.com/anthropic", ANTHROPIC_API_KEY: "k" },
      [],
      key.fetchFn,
    );
    expect(key.asked[0]?.url).toBe("https://api.example.com/anthropic/v1/models?limit=1000");
    expect(key.asked[0]?.headers["x-api-key"]).toBe("k");
    expect(key.asked[0]?.headers.authorization).toBeUndefined();
  });

  it("reads LiteLLM's and Anthropic's lists alike: in order, once each, no wildcard routes", () => {
    expect(
      modelIds({
        object: "list",
        data: [
          { id: "kimi-k3.1", object: "model" },
          { id: "glm-5.3", type: "model", display_name: "GLM" },
          { id: "kimi-k3.1" },
          { id: "bedrock/*" },
          { id: "two words" },
          { name: "no id" },
        ],
      }),
    ).toEqual(["kimi-k3.1", "glm-5.3"]);
  });

  it("lists alphabetically, keeps the account's default first, and at most 500", async () => {
    const ids = Array.from({ length: 520 }, (_, i) => ({ id: `m${519 - i}` }));
    const { fetchFn } = answering({ data: ids });
    const models = await readGatewayModels(GATEWAY, ["m510", "m3"], fetchFn);
    expect(models?.slice(0, 4)).toEqual(["m510", "m0", "m1", "m2"]);
    expect(models).toHaveLength(500);
    // Numbers in a name sort by value, and case is ignored (decision 295).
    const names = answering({
      data: ["glm-5.4", "Kimi-k3", "glm-10", "glm-5"].map((id) => ({ id })),
    });
    expect(await readGatewayModels(GATEWAY, [], names.fetchFn)).toEqual([
      "glm-5",
      "glm-5.4",
      "glm-10",
      "Kimi-k3",
    ]);
    // A default the gateway dropped is not kept.
    const gone = answering({ data: [{ id: "glm-5.3" }] });
    expect(await readGatewayModels(GATEWAY, ["kimi-k3"], gone.fetchFn)).toEqual(["glm-5.3"]);
  });

  it("shows a gateway by host and port only (decision 294)", () => {
    expect(
      gatewayHost({ ANTHROPIC_BASE_URL: "https://user:pw@gw.example.com:8443/anthropic" }),
    ).toBe("gw.example.com:8443");
    expect(gatewayHost({ ANTHROPIC_BASE_URL: "http://127.0.0.1:4401" })).toBe("127.0.0.1:4401");
    for (const base of ["", "nonsense", "file:///tmp/x"]) {
      expect(gatewayHost({ ANTHROPIC_BASE_URL: base })).toBeNull();
    }
    expect(gatewayHost({})).toBeNull();
  });

  it("is nothing to do for an account without a gateway", async () => {
    const { fetchFn, asked } = answering({ data: [] });
    expect(await readGatewayModels({ AWS_PROFILE: "x" }, ["kimi"], fetchFn)).toBeNull();
    expect(asked).toEqual([]);
    expect(gatewayAddress({ ANTHROPIC_BASE_URL: "  " })).toBeNull();
  });

  it("says why when the gateway does not list its models", async () => {
    const cases: [Parameters<typeof answering>, string][] = [
      [[{ error: "no" }, 401], "auth_required"],
      [[{ error: "no" }, 403], "auth_required"],
      [["oops", 500], "provider_error"],
      [["not json"], "provider_error"],
      [[{ models: [] }], "provider_error"],
      [[{ data: [] }], "provider_error"],
    ];
    for (const [args, code] of cases) {
      await expect(
        readGatewayModels(GATEWAY, [], answering(...args).fetchFn),
        JSON.stringify(args),
      ).rejects.toMatchObject({ code });
    }
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    await expect(readGatewayModels(GATEWAY, [], down)).rejects.toBeInstanceOf(GatewayModelsError);
    for (const base of ["not an address", "file:///etc/passwd"]) {
      expect(() => gatewayAddress({ ANTHROPIC_BASE_URL: base })).toThrow(GatewayModelsError);
    }
  });
});

describe("Refresh models on a gateway account (decision 293)", () => {
  function registry(instance: InstanceView, values: Record<string, string>, body: unknown) {
    const submitted: { type: string; payload: Record<string, unknown> }[] = [];
    const reg = createProviderRegistry({
      read: { instance: () => instance } as never,
      replay: {} as never,
      clis: { claude: null, codex: null, replay: null } as never,
      logger: noopLogger,
      env: {},
      processes: {} as never,
      ids: { next: (kind: string) => `${kind}_1` } as never,
      appVersion: "0.0.0",
      engine: { submit: (_id: string, command: never) => submitted.push(command) } as never,
      accountEnv: { values: () => values, digest: () => "d" },
      fetch: answering(body).fetchFn,
    });
    return { reg, submitted };
  }
  const claude = (customModels: string[]) =>
    ({ id: "ins_gw", kind: "claude", customModels }) as unknown as InstanceView;

  it("makes the gateway's list the account's list and catalog", async () => {
    const { reg, submitted } = registry(claude(["kimi-k3.1"]), GATEWAY, {
      data: [{ id: "glm-5.4" }, { id: "kimi-k3.1" }, { id: "grok-4.7" }],
    });
    await reg.refreshCatalog("ins_gw" as never);
    expect(submitted.map((c) => c.type)).toEqual(["instance.update", "instance.catalog"]);
    expect(submitted[0]?.payload.customModels).toEqual(["kimi-k3.1", "glm-5.4", "grok-4.7"]);
    // The picker lists them alphabetically; the default is still the account's (decision 295).
    expect(submitted[1]?.payload.catalog).toMatchObject({
      source: "account",
      models: [{ id: "glm-5.4" }, { id: "grok-4.7" }, { id: "kimi-k3.1", isDefault: true }],
    });
  });

  it("writes nothing new when the list is unchanged, and asks nothing without a gateway", async () => {
    const same = registry(claude(["kimi-k3.1"]), GATEWAY, { data: [{ id: "kimi-k3.1" }] });
    await same.reg.refreshCatalog("ins_gw" as never);
    expect(same.submitted.map((c) => c.type)).toEqual(["instance.catalog"]);
    const plain = registry(claude([]), {}, { data: [{ id: "x" }] });
    await plain.reg.refreshCatalog("ins_gw" as never);
    expect(plain.submitted[0]?.payload.catalog).toMatchObject({ source: "bundled" });
  });
});
