import { describe, expect, test } from "bun:test";
import { createModels, type Model } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider, fauxText } from "@earendil-works/pi-ai/providers/faux";
import { formatProviderTestError, pickProviderTestModel, testProviderCredential } from "../src/provider-test";

const fakeModel = (overrides: Partial<Model<"faux">> & { id: string }): Model<"faux"> => ({
  type: "chat",
  id: overrides.id,
  name: overrides.name ?? overrides.id,
  api: "faux",
  provider: overrides.provider ?? "faux",
  baseUrl: "http://faux.local",
  reasoning: overrides.reasoning ?? false,
  input: ["text"],
  cost: overrides.cost ?? { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 32_000,
  maxTokens: 4_096,
});

describe("provider credential test", () => {
  test("pickProviderTestModel prefers the default model, else cheapest non-reasoning non-free model", () => {
    const cheap = fakeModel({ id: "cheap-chat", cost: { input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0 } });
    const free = fakeModel({ id: "rate-limited:free", cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } });
    const reasoning = fakeModel({ id: "thinker", reasoning: true, cost: { input: 0.05, output: 0.05, cacheRead: 0, cacheWrite: 0 } });
    const pricey = fakeModel({ id: "flagship", cost: { input: 10, output: 30, cacheRead: 0, cacheWrite: 0 } });

    expect(pickProviderTestModel([free, reasoning, pricey, cheap])?.id).toBe("cheap-chat");
    expect(
      pickProviderTestModel([free, reasoning, pricey, cheap], { provider: "faux", modelId: "flagship" })?.id
    ).toBe("flagship");
  });

  test("formatProviderTestError names the provider, gives a next step, and avoids raw jargon", () => {
    const samples = [
      formatProviderTestError("OpenAI", "401 Incorrect API key provided"),
      formatProviderTestError("Anthropic", "402 insufficient_quota"),
      formatProviderTestError("OpenRouter", "Request timed out"),
      formatProviderTestError("Google", "HTTP 500 undefined stack"),
    ];
    for (const message of samples) {
      expect(message).not.toMatch(/!/);
      expect(message).not.toMatch(/\bHTTP\s*\d+\b/i);
      expect(message).not.toMatch(/\b(undefined|null|stack)\b/i);
    }
    expect(samples[0]).toContain("OpenAI");
    expect(samples[0]).toContain("Check the key or sign in again");
    expect(samples[1]).toContain("Anthropic");
    expect(samples[1]).toContain("credits or quota");
    expect(samples[2]).toContain("OpenRouter");
    expect(samples[2]).toContain("test again");
    expect(samples[3]).toContain("Google");
    expect(samples[3]).toContain("try again");
  });

  test("testProviderCredential succeeds when a minimal completion succeeds", async () => {
    const models = createModels();
    const faux = fauxProvider({ provider: "faux", models: [{ id: "mini" }] });
    models.setProvider(faux.provider);
    faux.setResponses([fauxAssistantMessage([fauxText("ok")])]);

    const result = await testProviderCredential({ models, providerId: "faux" });
    expect(result).toEqual({ ok: true, provider: "faux", model: "mini" });
  });

  test("testProviderCredential fails cleanly when the provider rejects the credential", async () => {
    const models = createModels();
    const faux = fauxProvider({ provider: "faux", models: [{ id: "mini" }] });
    models.setProvider(faux.provider);
    faux.setResponses([
      fauxAssistantMessage([], { stopReason: "error", errorMessage: "401 invalid_api_key" }),
    ]);

    const result = await testProviderCredential({ models, providerId: "faux" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.provider).toBe("faux");
      expect(result.error).toContain("rejected this credential");
    }
  });

  test("testProviderCredential reports missing credentials without making a request", async () => {
    const models = createModels();
    const base = fauxProvider({ provider: "unconfigured", models: [{ id: "mini" }] }).provider;
    models.setProvider({
      ...base,
      name: "Unconfigured AI",
      auth: {
        apiKey: {
          name: "API key",
          resolve: async () => undefined,
        },
      },
    });

    const result = await testProviderCredential({ models, providerId: "unconfigured" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("Unconfigured AI");
      expect(result.error).toContain("no saved credential");
    }
  });
});
