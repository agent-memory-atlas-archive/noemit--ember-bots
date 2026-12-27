import type { Api, Model, Models } from "@earendil-works/pi-ai";

export type ProviderTestResult =
  | { ok: true; provider: string; model: string }
  | { ok: false; provider: string; model?: string; error: string };

const cleanDetail = (raw: string): string | undefined => {
  const singleLine = raw.replace(/\s+/g, " ").trim();
  if (!singleLine) return undefined;
  if (/^\s*[{[]/.test(singleLine)) return undefined;
  if (/\b(HTTP\s*\d+|undefined|null|stack)\b/i.test(singleLine)) return undefined;
  const trimmed = singleLine.replace(/!+/g, "").replace(/\.+$/, "").trim();
  if (!trimmed) return undefined;
  return trimmed.length > 120 ? `${trimmed.slice(0, 117)}…` : trimmed;
};

export const formatProviderTestError = (providerName: string, error: unknown): string => {
  const name = providerName.trim() || "This provider";
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const lower = raw.toLowerCase();
  if (/(timed out|timeout|aborted|aborterror)/.test(lower)) {
    return `${name} did not answer in time. Check your network connection and test again.`;
  }
  if (/(401|invalid[_ -]?api[_ -]?key|incorrect api key|unauthorized|authentication|invalid[_ -]?x-api-key|invalid[_ -]?token|token expired|oauth)/.test(lower)) {
    return `${name} rejected this credential. Check the key or sign in again.`;
  }
  if (/(403|forbidden|permission)/.test(lower)) {
    return `${name} refused access for this credential. Check account permissions or try another key.`;
  }
  if (/(402|insufficient[_ -]?quota|billing|credit|balance|payment)/.test(lower)) {
    return `${name} accepted the credential, but this account has no available credits or quota.`;
  }
  if (/(429|rate[_ -]?limit|too many requests)/.test(lower)) {
    return `${name} is rate-limiting requests right now. Wait a moment and test again.`;
  }
  if (/(enotfound|econnrefused|econnreset|fetch failed|network|dns|socket)/.test(lower)) {
    return `Could not reach ${name}. Check your network connection and test again.`;
  }
  const detail = cleanDetail(raw);
  return detail
    ? `${name} could not complete the test (${detail}). Check the credential and try again.`
    : `${name} could not complete the test. Check the credential and try again.`;
};

export const pickProviderTestModel = (
  available: readonly Model<Api>[],
  preferred?: { provider: string; modelId: string } | null
): Model<Api> | undefined => {
  if (available.length === 0) return undefined;
  if (preferred) {
    const match = available.find((model) => model.provider === preferred.provider && model.id === preferred.modelId);
    if (match) return match;
  }
  return [...available].sort((a, b) => {
    const freeDiff = (a.id.endsWith(":free") ? 1 : 0) - (b.id.endsWith(":free") ? 1 : 0);
    if (freeDiff !== 0) return freeDiff;
    const reasoningDiff = (a.reasoning ? 1 : 0) - (b.reasoning ? 1 : 0);
    if (reasoningDiff !== 0) return reasoningDiff;
    const costA = (a.cost?.input ?? 0) + (a.cost?.output ?? 0);
    const costB = (b.cost?.input ?? 0) + (b.cost?.output ?? 0);
    if (costA !== costB) return costA - costB;
    return a.id.localeCompare(b.id);
  })[0];
};

export const testProviderCredential = async (options: {
  models: Models;
  providerId: string;
  preferredModel?: { provider: string; modelId: string } | null;
  refreshProvider?: (providerId: string) => Promise<void>;
  timeoutMs?: number;
}): Promise<ProviderTestResult> => {
  const { models, providerId, preferredModel, refreshProvider, timeoutMs = 15_000 } = options;
  const provider = models.getProvider(providerId);
  if (!provider) {
    return { ok: false, provider: providerId, error: "This provider is not registered on this Kiln." };
  }
  try {
    const auth = await models.getAuth(provider.id);
    if (!auth) {
      return {
        ok: false,
        provider: provider.id,
        error: `${provider.name} has no saved credential or environment key on this Kiln.`,
      };
    }
  } catch (error) {
    return {
      ok: false,
      provider: provider.id,
      error: formatProviderTestError(provider.name, error),
    };
  }

  let available = await models.getAvailable(provider.id).catch(() => [] as readonly Model<Api>[]);
  if (available.length === 0 && refreshProvider) {
    await refreshProvider(provider.id).catch(() => undefined);
    available = await models.getAvailable(provider.id).catch(() => [] as readonly Model<Api>[]);
  }
  const model = pickProviderTestModel(available, preferredModel);
  if (!model) {
    return {
      ok: false,
      provider: provider.id,
      error: `${provider.name} did not list any chat models for this credential. Check the credential and try again.`,
    };
  }

  try {
    const reply = await models.completeSimple(
      model,
      { messages: [{ role: "user", content: "Reply with ok.", timestamp: Date.now() }] },
      {
        maxTokens: 16,
        disableContinuation: true,
        signal: AbortSignal.timeout(timeoutMs),
      }
    );
    if (reply.stopReason === "error" || reply.stopReason === "aborted") {
      return {
        ok: false,
        provider: provider.id,
        model: model.id,
        error: formatProviderTestError(provider.name, reply.errorMessage),
      };
    }
    return { ok: true, provider: provider.id, model: model.id };
  } catch (error) {
    return {
      ok: false,
      provider: provider.id,
      model: model.id,
      error: formatProviderTestError(provider.name, error),
    };
  }
};
