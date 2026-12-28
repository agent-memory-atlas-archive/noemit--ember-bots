import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { Harness, InboxDoc, MemoryStorage, type JsonObject } from "@earendil-works/pi-durable";
import { pendingApprovals, replyApproval, setAutoAccept } from "../src/approvals";
import { hearthRegistry } from "../src/registry";
import {
  getSharePolicy,
  setSharePolicy,
  SHARE_CHAT_ONLY_REFUSAL,
  SHARE_SENSITIVE_TOOL_REFUSAL,
} from "../src/sharePolicy";
import { parseSubmission } from "../src/server/summary";

const context = BACKGROUND_CONTEXT;

const toolCall = (name: string, args: JsonObject) =>
  fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });

const openHearthHarness = async (faux: ReturnType<typeof fauxProvider>) => {
  const home = await mkdtemp(join(tmpdir(), "kiln-share-policy-"));
  const models = createModels();
  models.setProvider(faux.provider);
  const registry = hearthRegistry(home);
  const harness = await Harness.open(new MemoryStorage(), { models, registry }, context);
  return {
    harness,
    cleanup: async () => {
      await harness.close(context);
      await rm(home, { recursive: true, force: true });
    },
  };
};

describe("sharePolicy guardrails", () => {
  test("chat-only mode refuses coding tools without parking and restores after unsharing", async () => {
    const faux = fauxProvider();
    faux.setResponses([
      toolCall("bash", { command: "echo should-not-run" }),
      fauxAssistantMessage([fauxText("Tools were refused.")]),
      toolCall("bash", { command: "echo allowed-after-stop" }),
      fauxAssistantMessage([fauxText("Ran after stopping share.")]),
    ]);
    const { harness, cleanup } = await openHearthHarness(faux);
    try {
      const root = await harness.root(context, { agent: { model: { provider: "faux", modelId: "faux-1" } } });
      await setAutoAccept(harness, root.id, true, context);
      await setSharePolicy(harness, root.id, { active: true, mode: "chat-only", shareId: "share-1" }, context);

      const first = await root.submit({ type: "input", content: "try bash" }, context);
      const settledFirst = await first.wait(context);
      expect(settledFirst.status).toBe("done");
      expect(await pendingApprovals(harness, [root.id])).toHaveLength(0);

      const firstEntries = (await root.entries({}, 30, undefined, context)).items;
      const firstToolResult = firstEntries.find((entry) => entry.kind === "pi.tool-result");
      const firstText = JSON.stringify(firstToolResult?.model ?? []);
      expect(firstText).toContain(SHARE_CHAT_ONLY_REFUSAL);

      // Stopping share restores YOLO execution.
      await setSharePolicy(harness, root.id, { active: false }, context);
      const policy = await getSharePolicy(harness, root.id, context);
      expect(policy.active).toBe(false);

      const second = await root.submit({ type: "input", content: "try bash now" }, context);
      const settledSecond = await second.wait(context);
      expect(settledSecond.status).toBe("done");
      const allEntries = (await root.entries({}, 50, undefined, context)).items;
      const toolResults = allEntries
        .filter((entry) => entry.kind === "pi.tool-result")
        .sort((a, b) => Number(a.id) - Number(b.id));
      expect(toolResults).toHaveLength(2);
      expect(JSON.stringify(toolResults[0]?.model ?? [])).toContain(SHARE_CHAT_ONLY_REFUSAL);
      expect(JSON.stringify(toolResults[1]?.model ?? [])).not.toContain(SHARE_CHAT_ONLY_REFUSAL);
    } finally {
      await cleanup();
    }
  });

  test("owner-approved mode overrides YOLO auto-accept until desktop owner approves", async () => {
    const faux = fauxProvider();
    faux.setResponses([
      toolCall("bash", { command: "echo gated-under-share" }),
      fauxAssistantMessage([fauxText("Owner approved it.")]),
    ]);
    const { harness, cleanup } = await openHearthHarness(faux);
    try {
      const root = await harness.root(context, { agent: { model: { provider: "faux", modelId: "faux-1" } } });
      await setAutoAccept(harness, root.id, true, context);
      await setSharePolicy(harness, root.id, { active: true, mode: "owner-approved", shareId: "share-2" }, context);

      const submission = await root.submit({ type: "input", content: "run bash" }, context);
      await new Promise((resolve) => setTimeout(resolve, 400));

      const pending = await pendingApprovals(harness, [root.id]);
      expect(pending).toHaveLength(1);
      expect(pending[0]?.tool).toBe("bash");

      await replyApproval(harness, root.id, pending[0]!.key, "once");
      const settled = await submission.wait(context);
      expect(settled.status).toBe("done");
    } finally {
      await cleanup();
    }
  });

  test("agents and schedule are hard-refused even in keep-current mode while shared", async () => {
    const faux = fauxProvider();
    faux.setResponses([
      toolCall("schedule", { action: "list" }),
      fauxAssistantMessage([fauxText("Schedule blocked.")]),
      toolCall("agents", { action: "directory" }),
      fauxAssistantMessage([fauxText("Agents blocked.")]),
    ]);
    const { harness, cleanup } = await openHearthHarness(faux);
    try {
      const root = await harness.root(context, { agent: { model: { provider: "faux", modelId: "faux-1" } } });
      await setAutoAccept(harness, root.id, true, context);
      await setSharePolicy(harness, root.id, { active: true, mode: "keep-current", shareId: "share-3" }, context);

      const s1 = await root.submit({ type: "input", content: "list schedules" }, context);
      await s1.wait(context);
      const s2 = await root.submit({ type: "input", content: "list agents" }, context);
      await s2.wait(context);

      const toolResults = (await root.entries({}, 40, undefined, context)).items.filter(
        (entry) => entry.kind === "pi.tool-result"
      );
      expect(toolResults).toHaveLength(2);
      expect(JSON.stringify(toolResults[0]?.model ?? [])).toContain(SHARE_SENSITIVE_TOOL_REFUSAL);
      expect(JSON.stringify(toolResults[1]?.model ?? [])).toContain(SHARE_SENSITIVE_TOOL_REFUSAL);
    } finally {
      await cleanup();
    }
  });

  test("parseSubmission accepts guest attribution and stamps ember.guest-input", async () => {
    const parsed = parseSubmission({
      type: "input",
      content: "Can you screenshot the homepage?",
      guest: { name: "Alex", shareId: "shr_123" },
    });
    expect("error" in parsed).toBe(false);
    if ("error" in parsed) return;
    expect(parsed.draft.type).toBe("input");
    if (parsed.draft.type !== "input") return;
    expect(parsed.draft.entry).toEqual({
      kind: "ember.guest-input",
      data: { guestName: "Alex", shareId: "shr_123" },
    });

    const invalid = parseSubmission({
      type: "input",
      content: "hi",
      guest: { name: "   " },
    });
    expect("error" in invalid).toBe(true);
  });

  test("a tool parked during a share is never released by YOLO after sharing ends", async () => {
    const faux = fauxProvider();
    faux.setResponses([
      toolCall("bash", { command: "echo guest-influenced" }),
      fauxAssistantMessage([fauxText("Owner approved it later.")]),
    ]);
    const { harness, cleanup } = await openHearthHarness(faux);
    try {
      const root = await harness.root(context, { agent: { model: { provider: "faux", modelId: "faux-1" } } });
      await setAutoAccept(harness, root.id, true, context);
      await setSharePolicy(harness, root.id, { active: true, mode: "owner-approved", shareId: "share-pin" }, context);

      const submission = await root.submit({ type: "input", content: "run it" }, context);
      await new Promise((resolve) => setTimeout(resolve, 400));
      const parked = await pendingApprovals(harness, [root.id]);
      expect(parked).toHaveLength(1);
      expect(parked[0]?.shareExposed).toBe(true);

      // Ending the share must not let YOLO release the parked, possibly guest-influenced call.
      await setSharePolicy(harness, root.id, { active: false }, context);
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(await pendingApprovals(harness, [root.id])).toHaveLength(1);
      const entriesDuringHold = (await root.entries({}, 30, undefined, context)).items;
      expect(entriesDuringHold.some((entry) => entry.kind === "pi.tool-result")).toBe(false);

      // An explicit owner decision still settles it.
      await replyApproval(harness, root.id, parked[0]!.key, "once");
      const settled = await submission.wait(context);
      expect(settled.status).toBe("done");
    } finally {
      await cleanup();
    }
  });

  test("queued guest prompts are dropped when sharing ends", async () => {
    const faux = fauxProvider();
    faux.setResponses([
      toolCall("bash", { command: "echo owner-turn" }),
      fauxAssistantMessage([fauxText("Owner turn done.")]),
      fauxAssistantMessage([fauxText("Guest turn done.")]),
    ]);
    const { harness, cleanup } = await openHearthHarness(faux);
    try {
      const root = await harness.root(context, { agent: { model: { provider: "faux", modelId: "faux-1" } } });
      await setSharePolicy(harness, root.id, { active: true, mode: "owner-approved", shareId: "share-drop" }, context);

      // The owner's turn parks its bash call for approval, so the run stays busy and the guest's
      // follow-up queues behind it instead of starting.
      const ownerTurn = await root.submit({ type: "input", content: "owner prompt" }, context);
      await new Promise((resolve) => setTimeout(resolve, 400));
      const parked = await pendingApprovals(harness, [root.id]);
      expect(parked).toHaveLength(1);

      await root.submit(
        {
          type: "input",
          content: "guest says hi",
          whenBusy: "followUp",
          entry: { kind: "ember.guest-input", data: { guestName: "Alex", shareId: "share-drop" } },
        },
        context
      );
      const queuedBefore = await harness.snapshot(InboxDoc, root.id, context);
      expect(queuedBefore?.items).toHaveLength(1);

      await setSharePolicy(harness, root.id, { active: false }, context);
      const queuedAfter = await harness.snapshot(InboxDoc, root.id, context);
      expect(queuedAfter?.items ?? []).toHaveLength(0);

      // Letting the owner's parked call finish must not conjure the guest's dropped prompt.
      await replyApproval(harness, root.id, parked[0]!.key, "once");
      const settled = await ownerTurn.wait(context);
      expect(settled.status).toBe("done");
      const entries = (await root.entries({}, 50, undefined, context)).items;
      const guestEntries = entries.filter((entry) => JSON.stringify(entry.model ?? []).includes("guest says hi"));
      expect(guestEntries).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });
});
