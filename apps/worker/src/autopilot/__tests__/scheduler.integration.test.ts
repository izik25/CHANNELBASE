/**
 * Runs the autopilot scheduler against a real (throwaway) Postgres database. The queue and Redis
 * are mocked, so nothing is actually produced or uploaded; the test checks which jobs autopilot
 * queues and how it moves episodes between states.
 *
 * Skipped unless AUTOPILOT_TEST_DATABASE_URL points at a migrated, disposable database — the
 * test deletes everything in it. Example:
 *   DATABASE_URL=$AUTOPILOT_TEST_DATABASE_URL pnpm --filter @channelbase/database exec prisma migrate deploy
 *   AUTOPILOT_TEST_DATABASE_URL=... DATABASE_URL=... pnpm --filter @channelbase/worker exec vitest run src/autopilot
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const queued: { name: string; data: Record<string, unknown> }[] = [];

vi.mock("bullmq", () => ({
  Queue: class {
    async add(name: string, data: Record<string, unknown>) {
      queued.push({ name, data });
    }
  },
}));
vi.mock("ioredis", () => ({ Redis: class {} }));
vi.mock("../../lib/pubsub.js", () => ({ publishEpisodeProgress: async () => undefined, publishBuildProgress: async () => undefined }));

const DB_URL = process.env.AUTOPILOT_TEST_DATABASE_URL;
const enabled = Boolean(DB_URL) && process.env.DATABASE_URL === DB_URL;

describe.skipIf(!enabled)("autopilot scheduler (integration)", async () => {
  const { prisma } = await import("@channelbase/database");
  const { runAutopilotTick } = await import("../scheduler.js");
  const { getAutopilotStatus, saveSpendGuardConfig, getSpendGuardConfig, getMonthSpend, checkSpendGuard, DEFAULT_SPEND_GUARD_CONFIG } = await import("@channelbase/ai");
  const { withLLMUsage, reportLLMUsage } = await import("@channelbase/providers");
  const { recordJobLLMUsage } = await import("../../lib/llm-usage.js");

  const DAY = 24 * 60 * 60 * 1000;
  const now = new Date();

  async function wipe() {
    await prisma.$executeRawUnsafe(
      `TRUNCATE "JobRun", "QualityReview", "PublishedContent", "Scene", "Episode", "ContentPlanItem", "ContentPlan", "PlatformAccount", "Subscription", "Plan", "Channel", "UsageEvent", "AuditLog", "PlatformSetting", "CreditTransaction", "CreditWallet", "User" CASCADE`,
    );
  }

  async function setup(opts: { plan?: number; youtube?: boolean; ideas?: number; role?: "USER" | "ADMIN"; periodStart?: Date } = {}) {
    const user = await prisma.user.create({ data: { email: `u${Math.random()}@test.local`, name: "Test", role: opts.role ?? "USER" } });
    const channel = await prisma.channel.create({ data: { userId: user.id, name: "Test channel", status: "ACTIVE" } });
    let planId: string | null = null;
    if (opts.plan) {
      const plan = await prisma.plan.create({ data: { name: `Plan ${Math.random()}`, priceUsd: 35, creditsPerMonth: 1000, videosPerMonth: opts.plan } });
      const start = opts.periodStart ?? new Date(now.getTime() - 60_000);
      planId = plan.id;
      await prisma.subscription.create({ data: { userId: user.id, planId: plan.id, status: "ACTIVE", currentPeriodStart: start, currentPeriodEnd: new Date(start.getTime() + 28 * DAY) } });
    }
    if (opts.youtube) {
      await prisma.platformAccount.create({
        data: { userId: user.id, channelId: channel.id, platform: "YOUTUBE", externalAccountId: `UC${Math.random()}`, encryptedAccessToken: "x" },
      });
    }
    const plan = await prisma.contentPlan.create({ data: { channelId: channel.id, periodStart: now, periodEnd: new Date(now.getTime() + 30 * DAY) } });
    for (let i = 0; i < (opts.ideas ?? 3); i++) {
      await prisma.contentPlanItem.create({
        data: { contentPlanId: plan.id, titleIdea: `Idea ${i + 1}`, concept: "c", contentPillar: "p", format: "SHORT", targetDurationSeconds: 45, hook: "h", targetPublishDate: new Date(now.getTime() + i * DAY) },
      });
    }
    return { user, channel, planId };
  }

  const jobs = (name: string) => queued.filter((j) => j.name === name);

  beforeEach(async () => {
    queued.length = 0;
    await wipe();
  });
  afterAll(async () => {
    await wipe();
    await prisma.$disconnect();
  });

  it("waits for a plan, then for YouTube, before making anything", async () => {
    const { channel, user } = await setup({ youtube: false });
    await runAutopilotTick(now);
    expect(queued).toHaveLength(0);
    expect((await getAutopilotStatus(channel.id)).state).toBe("NEEDS_PLAN");

    const plan = await prisma.plan.create({ data: { name: "Starter-t", priceUsd: 35, creditsPerMonth: 1, videosPerMonth: 4 } });
    await prisma.subscription.create({ data: { userId: user.id, planId: plan.id, currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + 28 * DAY) } });
    await runAutopilotTick(now);
    expect(queued).toHaveLength(0);
    expect((await getAutopilotStatus(channel.id)).state).toBe("NEEDS_YOUTUBE");
  });

  it("starts the first video right away, claims it from the plan, and then waits for the next slot", async () => {
    const { channel } = await setup({ plan: 4, youtube: true });
    await runAutopilotTick(now);

    expect(jobs("GENERATE_SCRIPT")).toHaveLength(1);
    const started = await prisma.episode.findFirstOrThrow({ where: { channelId: channel.id } });
    expect(started.status).toBe("PLANNED");
    expect(started.productionStartedAt).not.toBeNull();
    expect(started.title).toBe("Idea 1");
    expect((await getAutopilotStatus(channel.id)).state).toBe("PRODUCING");

    // Finish it: the next pass must not start another (slot 2 opens a week later).
    await prisma.episode.update({ where: { id: started.id }, data: { status: "PUBLISHED" } });
    queued.length = 0;
    await runAutopilotTick(new Date(now.getTime() + DAY));
    expect(jobs("GENERATE_SCRIPT")).toHaveLength(0);
    const status = await getAutopilotStatus(channel.id);
    expect(status.state).toBe("WAITING");
    expect(new Date(status.nextVideoAt!).getTime()).toBeGreaterThan(now.getTime() + 6 * DAY);

    // A week later the second slot opens.
    await runAutopilotTick(new Date(now.getTime() + 7 * DAY + 60_000));
    expect(jobs("GENERATE_SCRIPT")).toHaveLength(1);
  });

  it("never runs two productions at once on one channel", async () => {
    const { channel } = await setup({ plan: 12, youtube: true, periodStart: new Date(now.getTime() - 20 * DAY) });
    await runAutopilotTick(now);
    await runAutopilotTick(now);
    expect(jobs("GENERATE_SCRIPT")).toHaveLength(1);
    expect(await prisma.episode.count({ where: { channelId: channel.id, productionStartedAt: { not: null } } })).toBe(1);
  });

  it("stops at the plan's limit", async () => {
    const { channel } = await setup({ plan: 1, youtube: true });
    await runAutopilotTick(now);
    await prisma.episode.updateMany({ where: { channelId: channel.id }, data: { status: "PUBLISHED" } });
    queued.length = 0;
    await runAutopilotTick(new Date(now.getTime() + 27 * DAY));
    expect(queued).toHaveLength(0);
    expect((await getAutopilotStatus(channel.id)).state).toBe("QUOTA_USED");
  });

  it("publishes a finished video once, and holds one the quality check flagged", async () => {
    const { channel } = await setup({ plan: 4, youtube: true, ideas: 0 });
    const good = await prisma.episode.create({ data: { channelId: channel.id, title: "Good", targetDurationSeconds: 45, status: "READY", productionStartedAt: now } });
    const flagged = await prisma.episode.create({ data: { channelId: channel.id, title: "Flagged", targetDurationSeconds: 45, status: "READY", productionStartedAt: now } });
    await prisma.qualityReview.create({ data: { episodeId: good.id, overallScore: 82, checks: [], riskCategories: [] } });
    await prisma.qualityReview.create({ data: { episodeId: flagged.id, overallScore: 80, checks: [], riskCategories: ["REPETITION_RISK"] } });

    await runAutopilotTick(now);
    await runAutopilotTick(now);
    expect(jobs("PUBLISH_VIDEO")).toHaveLength(1);
    expect(jobs("PUBLISH_VIDEO")[0]!.data.episodeId).toBe(good.id);
    expect((await prisma.episode.findUniqueOrThrow({ where: { id: good.id } })).status).toBe("SCHEDULED");
    expect((await prisma.episode.findUniqueOrThrow({ where: { id: flagged.id } })).status).toBe("READY");

    // A failed upload goes back to READY and is never retried automatically.
    await prisma.episode.update({ where: { id: good.id }, data: { status: "READY", lastError: "upload failed" } });
    queued.length = 0;
    await runAutopilotTick(now);
    expect(jobs("PUBLISH_VIDEO")).toHaveLength(0);

    const status = await getAutopilotStatus(channel.id);
    expect(status.heldForReview.map((e) => e.id)).toEqual([flagged.id]);
    expect(status.publishFailed.map((e) => e.id)).toEqual([good.id]);
  });

  it("retries a failed production twice, resuming from the visuals when the script exists", async () => {
    const { channel } = await setup({ plan: 4, youtube: true, ideas: 0 });
    const episode = await prisma.episode.create({ data: { channelId: channel.id, title: "Fails", targetDurationSeconds: 45, status: "FAILED", productionStartedAt: now } });
    await prisma.scene.create({ data: { episodeId: episode.id, sceneNumber: 1, purpose: "p", action: "a", emotion: "e", visualDescription: "v", durationEstimateSeconds: 10, directorSpec: { x: 1 } } });
    const later = (ms: number) => new Date(Date.now() + ms);

    await runAutopilotTick(now); // too soon after the failure
    expect(queued).toHaveLength(0);

    await prisma.episode.update({ where: { id: episode.id }, data: { updatedAt: new Date(Date.now() - 20 * 60_000) } });
    await runAutopilotTick(later(0));
    expect(jobs("GENERATE_IMAGE")).toHaveLength(1);
    expect((await prisma.episode.findUniqueOrThrow({ where: { id: episode.id } })).status).toBe("ASSET_GENERATION");

    for (let i = 0; i < 2; i++) {
      await prisma.episode.update({ where: { id: episode.id }, data: { status: "FAILED" } });
      await prisma.episode.update({ where: { id: episode.id }, data: { updatedAt: new Date(Date.now() - 20 * 60_000) } });
      await runAutopilotTick(later(0));
    }
    expect(jobs("GENERATE_IMAGE")).toHaveLength(2);
    expect((await getAutopilotStatus(channel.id)).productionFailed.map((e) => e.id)).toEqual([episode.id]);
  });

  it("marks a stalled production as failed so it can be retried", async () => {
    const { channel } = await setup({ plan: 4, youtube: true, ideas: 0 });
    const episode = await prisma.episode.create({ data: { channelId: channel.id, title: "Stuck", targetDurationSeconds: 45, status: "VIDEO_GENERATION", productionStartedAt: now } });
    await prisma.jobRun.create({ data: { jobType: "GENERATE_VIDEO", entityId: episode.id, episodeId: episode.id, channelId: channel.id, status: "RUNNING" } });
    await prisma.episode.update({ where: { id: episode.id }, data: { updatedAt: new Date(Date.now() - 3 * 3600_000) } });
    await prisma.jobRun.updateMany({ where: { episodeId: episode.id }, data: { updatedAt: new Date(Date.now() - 3 * 3600_000) } });

    await runAutopilotTick(new Date());
    const after = await prisma.episode.findUniqueOrThrow({ where: { id: episode.id } });
    expect(after.status).toBe("FAILED");
    expect((await prisma.jobRun.findFirstOrThrow({ where: { episodeId: episode.id } })).status).toBe("FAILED");
  });

  it("asks for the next content calendar when ideas run out, once", async () => {
    await setup({ plan: 4, youtube: true, ideas: 0 });
    await runAutopilotTick(now);
    await runAutopilotTick(now);
    expect(jobs("GENERATE_CONTENT_PLAN")).toHaveLength(1);
    expect(jobs("GENERATE_SCRIPT")).toHaveLength(0);
  });

  it("leaves manual channels alone", async () => {
    const { channel } = await setup({ plan: 4, youtube: true });
    await prisma.channel.update({ where: { id: channel.id }, data: { approvalMode: "MANUAL" } });
    await runAutopilotTick(now);
    expect(queued).toHaveLength(0);
    expect((await getAutopilotStatus(channel.id)).state).toBe("OFF");
  });

  it("lets an admin without a plan run on the small monthly allowance", async () => {
    const { channel } = await setup({ role: "ADMIN", youtube: true });
    await runAutopilotTick(now);
    expect(jobs("GENERATE_SCRIPT")).toHaveLength(1);
    expect((await getAutopilotStatus(channel.id)).quota?.limit).toBe(4);
  });

  describe("spend guard", () => {
    const prices = { ...DEFAULT_SPEND_GUARD_CONFIG.prices, videoPerSecond: 0.1, imagePerGeneration: 0.2, llmPer1kInputTokens: 0.001, llmPer1kOutputTokens: 0.01 };

    async function spend(userId: string, videoSeconds: number) {
      await prisma.usageEvent.create({ data: { userId, provider: "replicate", operation: "generateVideo", generatedVideoSeconds: videoSeconds } });
    }

    it("prices recorded units with the admin's current prices", async () => {
      const { user } = await setup();
      await saveSpendGuardConfig({ ...DEFAULT_SPEND_GUARD_CONFIG, prices });
      await spend(user.id, 100); // 100 s × $0.10
      await prisma.usageEvent.create({ data: { userId: user.id, provider: "openai", operation: "generateImage", generatedImages: 5 } }); // 5 × $0.20
      const { totalUsd, byUser } = await getMonthSpend((await getSpendGuardConfig()).prices);
      expect(totalUsd).toBeCloseTo(11);
      expect(byUser.get(user.id)).toBeCloseTo(11);
    });

    it("stops autopilot at the account's plan cap, alerts once, and shows the channel as on hold", async () => {
      const { user, channel, planId } = await setup({ plan: 4, youtube: true });
      await saveSpendGuardConfig({ ...DEFAULT_SPEND_GUARD_CONFIG, planCapsUsd: { [planId!]: 5 }, prices });
      await spend(user.id, 60); // $6 ≥ $5

      await runAutopilotTick(now);
      await runAutopilotTick(now);
      expect(jobs("GENERATE_SCRIPT")).toHaveLength(0);
      expect(await prisma.auditLog.count({ where: { action: "spend_guard.user_cap", entityId: user.id } })).toBe(1);
      expect((await getAutopilotStatus(channel.id)).state).toBe("ON_HOLD");

      // Raising the cap lets it continue on the next pass.
      await saveSpendGuardConfig({ ...DEFAULT_SPEND_GUARD_CONFIG, planCapsUsd: { [planId!]: 50 }, prices });
      await runAutopilotTick(now);
      expect(jobs("GENERATE_SCRIPT")).toHaveLength(1);
    });

    it("the total cap stops every account, including ones that spent nothing", async () => {
      const big = await setup();
      const { channel } = await setup({ plan: 4, youtube: true });
      await saveSpendGuardConfig({ ...DEFAULT_SPEND_GUARD_CONFIG, totalMonthlyCapUsd: 10, prices });
      await spend(big.user.id, 200); // $20 ≥ $10
      await runAutopilotTick(now);
      expect(jobs("GENERATE_SCRIPT")).toHaveLength(0);
      expect((await getAutopilotStatus(channel.id)).state).toBe("ON_HOLD");
    });

    it("each plan has its own cap, counted over the account's billing period", async () => {
      const small = await setup({ plan: 4, youtube: true });
      const large = await setup({ plan: 12, youtube: true });
      await saveSpendGuardConfig({ ...DEFAULT_SPEND_GUARD_CONFIG, planCapsUsd: { [small.planId!]: 5, [large.planId!]: 20 }, prices });
      await spend(small.user.id, 60); // $6: over the small plan's $5
      await spend(large.user.id, 60); // $6: well under the large plan's $20
      // Spend from before the billing period started doesn't count.
      await prisma.usageEvent.create({ data: { userId: large.user.id, provider: "replicate", operation: "generateVideo", generatedVideoSeconds: 1000, createdAt: new Date(now.getTime() - 5 * 60_000) } });
      expect((await checkSpendGuard(small.user.id)).blocked).toBe(true);
      expect((await checkSpendGuard(large.user.id)).blocked).toBe(false);
    });

    it("accounts without a plan use the no-plan cap", async () => {
      const { user } = await setup();
      await saveSpendGuardConfig({ ...DEFAULT_SPEND_GUARD_CONFIG, noPlanMonthlyCapUsd: 2, prices });
      await spend(user.id, 10); // $1
      expect((await checkSpendGuard(user.id)).blocked).toBe(false);
      await spend(user.id, 20); // $3 total
      expect((await checkSpendGuard(user.id)).blocked).toBe(true);
    });

    it("doesn't retry failed productions while the cap is reached", async () => {
      const { user, channel, planId } = await setup({ plan: 4, youtube: true, ideas: 0 });
      await saveSpendGuardConfig({ ...DEFAULT_SPEND_GUARD_CONFIG, planCapsUsd: { [planId!]: 1 }, prices });
      await spend(user.id, 60);
      const episode = await prisma.episode.create({ data: { channelId: channel.id, title: "Fails", targetDurationSeconds: 45, status: "FAILED", productionStartedAt: now } });
      await prisma.episode.update({ where: { id: episode.id }, data: { updatedAt: new Date(Date.now() - 20 * 60_000) } });
      await runAutopilotTick(new Date());
      expect(queued).toHaveLength(0);
    });

    it("records every LLM call a job makes against the channel's owner", async () => {
      const { user, channel } = await setup();
      await withLLMUsage(
        async () => {
          reportLLMUsage({ provider: "openai", model: "gpt-5.5", inputTokens: 1000, outputTokens: 200 });
          await Promise.all([1, 2].map(async () => reportLLMUsage({ provider: "openai", model: "gpt-5.5", inputTokens: 500, outputTokens: 100 })));
        },
        (usage) => recordJobLLMUsage("GENERATE_SCRIPT", { channelId: channel.id }, usage),
      );
      const events = await prisma.usageEvent.findMany({ where: { userId: user.id } });
      expect(events).toHaveLength(1);
      expect(events[0]!.operation).toBe("llm:GENERATE_SCRIPT");
      expect(events[0]!.inputTokens).toBe(2000);
      expect(events[0]!.outputTokens).toBe(400);
    });
  });
});
