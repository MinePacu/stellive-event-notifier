import { describe, expect, it, vi } from "vitest";
import PlatformEventRepository from "../src/repositories/platformEventRepository.js";
import DeviceRepository, { DeviceTokenClaimUnavailableError } from "../src/repositories/deviceRepository.js";
import { DeliveryAttemptRepository } from "../src/repositories/deliveryAttemptRepository.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { HubEventRepository } from "../src/hub-events/hubEventRepository.js";
import { resolvedEventLinks, resolvedScheduleLinks } from "../src/hub-events/hubEventLinkPolicy.js";
import { NotificationJobRepository } from "../src/jobs/notificationJobRepository.js";
import { PlatformApiStateRepository } from "../src/repositories/platformApiStateRepository.js";
import { ExternalApiCallLogRepository } from "../src/repositories/externalApiCallLogRepository.js";
import type { PlatformEvent } from "../src/types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const prismaSchema = readFileSync(resolve(__dirname, "../prisma/schema.prisma"), "utf8");
const scheduleTitleMigration = readFileSync(
  resolve(__dirname, "../prisma/migrations/20260719150000_add_hub_event_schedule_title/migration.sql"),
  "utf8"
);
const hubEventLinksMigration = readFileSync(
  resolve(__dirname, "../prisma/migrations/20260719180000_add_hub_event_links_and_primary_uniqueness/migration.sql"),
  "utf8"
);
const hubEventTagsMigration = readFileSync(
  resolve(__dirname, "../prisma/migrations/20260726000000_add_hub_event_tags/migration.sql"),
  "utf8"
);
const notificationJobLeaseMigration = readFileSync(
  resolve(__dirname, "../prisma/migrations/20260809120000_add_notification_job_status_locked_at_index/migration.sql"),
  "utf8"
);
const notificationJobUniquenessMigration = readFileSync(
  resolve(__dirname, "../prisma/migrations/20260810090000_make_notification_job_event_id_unique/migration.sql"),
  "utf8"
);
const deviceTokenOwnershipMigration = readFileSync(
  resolve(__dirname, "../prisma/migrations/20260813150000_add_device_token_ownership/migration.sql"),
  "utf8"
);

describe("Prisma device token ownership schema", () => {
  it("deduplicates existing owners before adding the nullable unique token index", () => {
    expect(prismaSchema).toContain("deviceToken        String?  @unique");
    expect(deviceTokenOwnershipMigration).toContain("BEGIN;");
    expect(deviceTokenOwnershipMigration).toContain("COMMIT;");
    expect(deviceTokenOwnershipMigration).toContain('"tokenStatus" <> \'active\'');
    expect(deviceTokenOwnershipMigration).toContain('PARTITION BY "deviceToken"');
    expect(deviceTokenOwnershipMigration).toContain('"updatedAt" DESC');
    expect(deviceTokenOwnershipMigration).toContain('"lastSeenAt" DESC NULLS LAST');
    expect(deviceTokenOwnershipMigration).toContain('"createdAt" DESC');
    expect(deviceTokenOwnershipMigration).toContain('"id" ASC');
    expect(deviceTokenOwnershipMigration).toContain('"tokenStatus" = \'missing\'');
    expect(deviceTokenOwnershipMigration).toContain('CREATE UNIQUE INDEX "Device_deviceToken_key"');
    expect(deviceTokenOwnershipMigration.indexOf("BEGIN;")).toBeLessThan(
      deviceTokenOwnershipMigration.indexOf('"tokenStatus" <> \'active\'')
    );
    expect(deviceTokenOwnershipMigration.indexOf('"tokenStatus" <> \'active\'')).toBeLessThan(
      deviceTokenOwnershipMigration.indexOf('PARTITION BY "deviceToken"')
    );
    expect(deviceTokenOwnershipMigration.indexOf('"tokenStatus" = \'missing\'')).toBeLessThan(
      deviceTokenOwnershipMigration.indexOf('CREATE UNIQUE INDEX "Device_deviceToken_key"')
    );
    expect(deviceTokenOwnershipMigration.indexOf('CREATE UNIQUE INDEX "Device_deviceToken_key"')).toBeLessThan(
      deviceTokenOwnershipMigration.indexOf("COMMIT;")
    );
  });
});

describe("Prisma hub event admin schema", () => {
  it("stores HubEvent tags as a non-null empty-array default", () => {
    expect(prismaSchema).toContain("tags                  String[] @default([])");
    expect(hubEventTagsMigration).toContain('ADD COLUMN "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]');
  });
  it("defines publication state, revision, soft-delete timestamps, and audit logs", () => {
    expect(prismaSchema).toContain("id                    String   @id @default(cuid(2))");
    expect(prismaSchema).toContain("publicationState");
    expect(prismaSchema).toContain("publishedAt");
    expect(prismaSchema).toContain("cancelledAt");
    expect(prismaSchema).toContain("deactivatedAt");
    expect(prismaSchema).toContain("deletedAt");
    expect(prismaSchema).toContain("revision");
    expect(prismaSchema).toContain("@@index([publicationState, deletedAt])");
    expect(prismaSchema).toContain("model HubEventAuditLog");
    expect(prismaSchema).toContain("@@index([hubEventId, createdAt])");
    expect(prismaSchema).toContain("@@index([action, createdAt])");
  });

  it("adds nullable schedule titles and backfills them from labels", () => {
    expect(prismaSchema).toContain("title                String?");
    expect(scheduleTitleMigration).toContain('ADD COLUMN "title" TEXT');
    expect(scheduleTitleMigration).toContain('SET "title" = "label"');
    expect(scheduleTitleMigration).not.toContain("DROP COLUMN");
    expect(scheduleTitleMigration).not.toContain("NOT NULL");
  });

  it("deduplicates active primaries and adds link ownership constraints and backfills", () => {
    expect(hubEventLinksMigration).toContain('ROW_NUMBER() OVER');
    expect(hubEventLinksMigration).toContain('ORDER BY "sortOrder" ASC, "startsAt" ASC, "createdAt" ASC, "id" ASC');
    expect(hubEventLinksMigration).toContain('CREATE UNIQUE INDEX "HubEventScheduleItem_one_active_primary"');
    expect(hubEventLinksMigration).toContain('WHERE "isPrimary" = TRUE AND "cancelledAt" IS NULL');
    expect(hubEventLinksMigration).toContain('CONSTRAINT "HubEventExternalLink_exactly_one_owner" CHECK');
    expect(hubEventLinksMigration).toContain('CREATE UNIQUE INDEX "HubEventExternalLink_hubEventId_url_key"');
    expect(hubEventLinksMigration).toContain('CREATE UNIQUE INDEX "HubEventExternalLink_scheduleItemId_url_key"');
    expect(hubEventLinksMigration).toContain('legacy_parent_purchase_');
    expect(hubEventLinksMigration).toContain('legacy_schedule_action_');
    expect(prismaSchema).toContain('model HubEventExternalLink');
  });
});

describe("ExternalApiCallLogRepository", () => {
  it("records only sanitized URL metadata for outbound API calls", async () => {
    const calls: unknown[] = [];
    const repository = new ExternalApiCallLogRepository({
      externalApiCallLog: {
        create: async (args: unknown) => {
          calls.push(args);
          return args;
        }
      }
    });

    await repository.record({
      source: "youtube",
      operation: "youtube.videos.list",
      method: "get",
      url: "https://www.googleapis.com/youtube/v3/videos?key=test-key&id=video-1",
      statusCode: 200,
      resultStatus: "ok",
      quotaUnits: 1,
      requestedAt: new Date("2026-07-02T00:00:00.000Z"),
      completedAt: new Date("2026-07-02T00:00:00.120Z")
    });

    expect(calls).toEqual([
      {
        data: expect.objectContaining({
          source: "youtube",
          operation: "youtube.videos.list",
          method: "GET",
          host: "www.googleapis.com",
          path: "/youtube/v3/videos",
          resultStatus: "ok",
          quotaUnits: 1
        })
      }
    ]);
    expect(JSON.stringify(calls)).not.toContain("test-key");
    expect(JSON.stringify(calls)).not.toContain("video-1");
  });

  it("summarizes daily KST buckets by result and source", async () => {
    let sql = "";
    const queryRaw = vi.fn(async (strings: TemplateStringsArray) => {
      sql = Array.from(strings).join("?");
      return [
      {
        date: "2026-07-05",
        source: "chzzk",
        total: 1n,
        ok: 1n,
        failed: 0n,
        rateLimited: 0n,
        quotaExceeded: 0n,
        quotaUnits: 0n
      }
      ];
    });
    const findMany = vi.fn(() => { throw new Error("findMany must not be used for daily aggregation"); });
    const repository = new ExternalApiCallLogRepository({
      externalApiCallLog: { findMany },
      $queryRaw: queryRaw
    } as never);

    const trend = await repository.summarizeDaily({ days: 2, now: new Date("2026-07-05T07:30:00.000Z") });

    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(findMany).not.toHaveBeenCalled();
    // Production stores UTC values in a timestamp without time zone column.
    expect(sql).toContain("(\"requestedAt\" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Seoul'");
    expect(sql).not.toContain("to_char(\"requestedAt\" AT TIME ZONE 'Asia/Seoul'");
    expect(sql).not.toContain("timezone('Asia/Seoul', \"requestedAt\")");
    expect(trend.items).toEqual([
      expect.objectContaining({ date: "2026-07-04", total: 0, bySource: {} }),
      expect.objectContaining({ date: "2026-07-05", total: 1, ok: 1, bySource: { chzzk: 1 } })
    ]);
    expect(trend.totals).toMatchObject({ total: 1, ok: 1, failed: 0, rateLimited: 0, quotaUnits: 0, bySource: { chzzk: 1 } });
  });

  it("limits recent external API calls to the retention window and filters", async () => {
    const calls: unknown[] = [];
    const repository = new ExternalApiCallLogRepository({
      externalApiCallLog: {
        findMany: async (args: unknown) => {
          calls.push(args);
          return [
            {
              id: "api-1",
              source: "youtube",
              operation: "youtube.videos.list",
              method: "GET",
              host: "www.googleapis.com",
              path: "/youtube/v3/videos",
              statusCode: 403,
              resultStatus: "quota_exceeded",
              durationMs: 20,
              quotaUnits: 1,
              rateLimited: false,
              errorCode: "403",
              errorReason: "quota",
              requestedAt: new Date("2026-07-02T00:00:00.000Z"),
              completedAt: null
            }
          ];
        }
      }
    });

    const result = await repository.listRecent({
      limit: 5,
      source: "youtube",
      resultStatus: "quota_exceeded",
      now: new Date("2026-07-02T01:00:00.000Z")
    });

    expect(calls).toEqual([
      expect.objectContaining({
        where: expect.objectContaining({
          source: "youtube",
          resultStatus: "quota_exceeded",
          requestedAt: {
            gte: new Date("2026-06-01T01:00:00.000Z"),
            lte: new Date("2026-07-02T01:00:00.000Z")
          }
        }),
        orderBy: { requestedAt: "desc" },
        take: 5
      })
    ]);
    expect(result.items[0]).toMatchObject({
      id: "api-1",
      host: "www.googleapis.com",
      path: "/youtube/v3/videos",
      resultStatus: "quota_exceeded",
      requestedAt: "2026-07-02T00:00:00.000Z"
    });
  });

  it("prunes external API call logs older than the retention period", async () => {
    const calls: unknown[] = [];
    const repository = new ExternalApiCallLogRepository({
      externalApiCallLog: {
        deleteMany: async (args: unknown) => {
          calls.push(args);
          return { count: 2 };
        }
      }
    });

    await expect(repository.pruneOlderThan({ days: 31, now: new Date("2026-07-02T01:00:00.000Z") })).resolves.toEqual({ deleted: 2 });
    expect(calls).toEqual([
      {
        where: { requestedAt: { lt: new Date("2026-06-01T01:00:00.000Z") } }
      }
    ]);
  });
});

describe("Prisma external API call log schema", () => {
  it("defines retention-friendly external API observability indexes", () => {
    expect(prismaSchema).toContain("model ExternalApiCallLog");
    expect(prismaSchema).toContain("source       String");
    expect(prismaSchema).toContain("operation    String");
    expect(prismaSchema).toContain("resultStatus String");
    expect(prismaSchema).toContain("quotaUnits   Int      @default(0)");
    expect(prismaSchema).toContain("@@index([requestedAt])");
    expect(prismaSchema).toContain("@@index([source, requestedAt])");
    expect(prismaSchema).toContain("@@index([operation, requestedAt])");
    expect(prismaSchema).toContain("@@index([resultStatus, requestedAt])");
  });
});

describe("PlatformEventRepository", () => {
  it("uses conflict-safe insertion and returns the stored id for a dedupe-key duplicate", async () => {
    const createMany = vi.fn(async () => ({ count: 0 }));
    const findFirst = vi.fn(async () => ({ id: "stored-event" }));
    const repository = new PlatformEventRepository({
      platformEvent: { createMany, findFirst }
    });
    const candidate: PlatformEvent = {
      id: "incoming-event",
      source: "chzzk",
      type: "chzzk_live_started",
      memberId: "ayatsuno-yuni",
      generationId: "gen1",
      title: "Live",
      body: "Started",
      platformUrl: "https://chzzk.naver.com/live/channel",
      appDeepLink: "stellivehub://members/ayatsuno-yuni",
      occurredAt: "2026-06-11T03:00:00.000Z",
      receivedAt: "2026-06-11T03:05:00.000Z",
      dedupeKey: "chzzk:chzzk_live_started:channel:2026-06-11T03:00:00.000Z",
      realtimeEligible: true,
      deliveryMode: "realtime_best_effort"
    };

    await expect(repository.createIfNotExists(candidate)).resolves.toEqual({
      created: false,
      eventId: "stored-event"
    });
    expect(createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
    expect(findFirst).toHaveBeenCalledWith({
      where: { OR: [{ id: candidate.id }, { dedupeKey: candidate.dedupeKey }] },
      select: { id: true }
    });
  });

  it("loads a normalized platform event by id", async () => {
    const prisma = {
      platformEvent: {
        async create() {
          return {};
        },
        async findUnique(args: { where: { id: string } }) {
          expect(args.where.id).toBe("event-1");
          return {
            id: "event-1",
            source: "hub_event",
            type: "event_cancelled",
            memberId: "stellive-official",
            generationId: "official",
            title: "공식 굿즈 취소",
            body: "일정이 취소됐습니다.",
            platformUrl: "https://example.com/source",
            appDeepLink: "stellivehub://hub-events/event-1",
            occurredAt: new Date("2026-06-12T00:00:00.000Z"),
            receivedAt: new Date("2026-06-12T00:00:01.000Z"),
            dedupeKey: "hub_event:event-1:event_cancelled:2026-06-12T00:00:00.000Z",
            realtimeEligible: false,
            deliveryMode: "standard",
            metadata: { hubEventId: "event-1" }
          };
        }
      }
    };
    const repository = new PlatformEventRepository(prisma);

    const event = await repository.findById("event-1");

    expect(event).toEqual({
      id: "event-1",
      source: "hub_event",
      type: "event_cancelled",
      memberId: "stellive-official",
      generationId: "official",
      title: "공식 굿즈 취소",
      body: "일정이 취소됐습니다.",
      platformUrl: "https://example.com/source",
      appDeepLink: "stellivehub://hub-events/event-1",
      occurredAt: "2026-06-12T00:00:00.000Z",
      receivedAt: "2026-06-12T00:00:01.000Z",
      dedupeKey: "hub_event:event-1:event_cancelled:2026-06-12T00:00:00.000Z",
      rawPayload: { hubEventId: "event-1" },
      realtimeEligible: false,
      deliveryMode: "standard"
    });
  });

  it("returns undefined when a platform event does not exist", async () => {
    const repository = new PlatformEventRepository({
      platformEvent: {
        async create() {
          return {};
        },
        async findUnique() {
          return null;
        }
      }
    });

    await expect(repository.findById("missing-event")).resolves.toBeUndefined();
  });
});

describe("PlatformApiStateRepository", () => {
  it("upserts API state by source and key", async () => {
    const calls: unknown[] = [];
    const prisma = {
      platformApiState: {
        upsert: async (args: unknown) => {
          calls.push(args);
          return args;
        }
      }
    };

    const repository = new PlatformApiStateRepository(prisma);

    await repository.upsert({
      source: "youtube",
      key: "websub",
      value: { enabled: true },
      status: "enabled"
    });

    expect(calls).toEqual([
      {
        where: { source_key: { source: "youtube", key: "websub" } },
        create: {
          source: "youtube",
          key: "websub",
          value: { enabled: true },
          status: "enabled"
        },
        update: {
          value: { enabled: true },
          status: "enabled"
        }
      }
    ]);
  });
});

describe("DeviceRepository push targets", () => {
  it("lists active devices with push tokens and derives push provider from platform", async () => {
    const repository = new DeviceRepository({
      device: {
        async findMany(args: unknown) {
          expect(args).toEqual({
            where: {
              tokenStatus: "active",
              deviceToken: { not: null }
            },
            orderBy: { id: "asc" },
            take: 501,
            select: {
              id: true,
              platform: true,
              deviceToken: true,
              tokenStatus: true,
              timezone: true,
              locale: true,
              appVersion: true
            }
          });
          return [
            {
              id: "android-device",
              platform: "android",
              deviceToken: "android-token",
              tokenStatus: "active",
              timezone: "Asia/Seoul",
              locale: "ko-KR",
              appVersion: "1.0.0"
            },
            {
              id: "ios-device",
              platform: "ios",
              deviceToken: "ios-token",
              tokenStatus: "active",
              timezone: "Asia/Seoul",
              locale: "ko-KR",
              appVersion: "1.0.0"
            }
          ];
        }
      }
    });

    await expect(repository.listPushTargets()).resolves.toEqual([
      {
        deviceId: "android-device",
        platform: "android",
        pushProvider: "fcm",
        pushToken: "android-token",
        tokenStatus: "active",
        timezone: "Asia/Seoul",
        locale: "ko-KR",
        appVersion: "1.0.0"
      },
      {
        deviceId: "ios-device",
        platform: "ios",
        pushProvider: "apns_via_fcm",
        pushToken: "ios-token",
        tokenStatus: "active",
        timezone: "Asia/Seoul",
        locale: "ko-KR",
        appVersion: "1.0.0"
      }
    ]);
  });

  it("marks only the current token owner invalid without storing provider response bodies", async () => {
    const calls: unknown[] = [];
    const repository = new DeviceRepository({
      device: {
        async updateMany(args: unknown) {
          calls.push(args);
          return { count: 1 };
        }
      }
    });

    await expect(repository.markTokenInvalid({
      deviceId: "device-1",
      expectedToken: "expected-token",
      reason: "messaging/registration-token-not-registered",
    })).resolves.toBe(true);

    expect(calls).toEqual([
      {
        where: { id: "device-1", deviceToken: "expected-token", tokenStatus: "active" },
        data: {
          deviceToken: null,
          tokenStatus: "invalid",
          lastSeenAt: expect.any(Date)
        }
      }
    ]);
    expect(JSON.stringify(calls)).not.toContain("registration-token-not-registered");
  });

  it("returns false when token invalidation loses ownership", async () => {
    const repository = new DeviceRepository({
      device: { async updateMany() { return { count: 0 }; } },
    });
    await expect(repository.markTokenInvalid({
      deviceId: "device-1",
      expectedToken: "stale-token",
      reason: "provider_failure",
    })).resolves.toBe(false);
  });

  it("revalidates exact active device and token pairs in one query", async () => {
    const findMany = vi.fn(async () => [{
      id: "device-1",
      platform: "android",
      deviceToken: "token-1",
      tokenStatus: "active",
      timezone: null,
      locale: null,
      appVersion: null,
    }]);
    const repository = new DeviceRepository({ device: { findMany } });
    await expect(repository.listCurrentPushTokenOwnerIds([
      { deviceId: "device-1", pushToken: "token-1" },
      { deviceId: "device-2", pushToken: "token-2" },
    ])).resolves.toEqual(new Set(["device-1"]));
    expect(findMany).toHaveBeenCalledWith({
      where: {
        tokenStatus: "active",
        OR: [
          { id: "device-1", deviceToken: "token-1" },
          { id: "device-2", deviceToken: "token-2" },
        ],
      },
      select: { id: true, deviceToken: true },
    });
  });

  it("does not query ownership for an empty pair list", async () => {
    const findMany = vi.fn();
    const repository = new DeviceRepository({ device: { findMany } });
    await expect(repository.listCurrentPushTokenOwnerIds([])).resolves.toEqual(new Set());
    expect(findMany).not.toHaveBeenCalled();
  });

  it.each(["P2002", "P2034"])("retries %s token claim conflicts three times then surfaces a typed error", async (code) => {
    const transaction = vi.fn(async () => { throw { code }; });
    const repository = new DeviceRepository({ device: {}, $transaction: transaction });

    await expect(repository.updateToken({
      deviceId: "device-1",
      platform: "android",
      provider: "fcm",
      token: "private-token",
    })).rejects.toBeInstanceOf(DeviceTokenClaimUnavailableError);
    expect(transaction).toHaveBeenCalledTimes(3);
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
  });

  it("retries a serializable token claim conflict once and succeeds on the next attempt", async () => {
    const transactionClient = {
      device: {
        async updateMany() { return { count: 0 }; },
        async upsert() { return {}; },
      },
    };
    const attempts: Array<{ isolationLevel: "Serializable" }> = [];
    const repository = new DeviceRepository({
      device: {},
      $transaction: (async <T>(
        operation: (client: typeof transactionClient) => Promise<T>,
        options: { isolationLevel: "Serializable" },
      ) => {
        attempts.push(options);
        if (attempts.length === 1) throw { code: "P2034" };
        return operation(transactionClient);
      }) as never,
    });

    await expect(repository.updateToken({
      deviceId: "device-1",
      platform: "android",
      provider: "fcm",
      token: "private-token",
    })).resolves.toEqual({ updated: true, tokenStatus: "active" });
    expect(attempts).toEqual([
      { isolationLevel: "Serializable" },
      { isolationLevel: "Serializable" },
    ]);
  });

  it("claims a token by clearing other owners before the claimant upsert", async () => {
    const operations: string[] = [];
    const transactionClient = {
      device: {
        async updateMany(args: unknown) {
          operations.push("clear");
          expect(args).toEqual({
            where: { deviceToken: "shared-token", id: { not: "device-new" } },
            data: { deviceToken: null, tokenStatus: "missing" },
          });
          return { count: 1 };
        },
        async upsert() {
          operations.push("claim");
          return {};
        },
      },
    };
    const repository = new DeviceRepository({
      device: {},
      async $transaction(operation) { return operation(transactionClient); },
    });

    await expect(repository.updateToken({
      deviceId: "device-new",
      platform: "ios",
      provider: "apns_via_fcm",
      token: "shared-token",
    })).resolves.toEqual({ updated: true, tokenStatus: "active" });
    expect(operations).toEqual(["clear", "claim"]);
  });

  it("treats the same-device same-token update as an idempotent claim", async () => {
    const transactionClient = {
      device: {
        updateMany: vi.fn(async () => ({ count: 0 })),
        upsert: vi.fn(async () => ({})),
      },
    };
    const repository = new DeviceRepository({
      device: {},
      async $transaction(operation) { return operation(transactionClient); },
    });

    await expect(repository.updateToken({
      deviceId: "device-1",
      platform: "android",
      provider: "fcm",
      token: "private-token",
      locale: "ko-KR",
      timezone: "Asia/Seoul",
      appVersion: "1.0.0",
    })).resolves.toEqual({ updated: true, tokenStatus: "active" });

    expect(transactionClient.device.updateMany).toHaveBeenCalledWith({
      where: { deviceToken: "private-token", id: { not: "device-1" } },
      data: { deviceToken: null, tokenStatus: "missing" },
    });
    expect(transactionClient.device.upsert).toHaveBeenCalledWith({
      where: { id: "device-1" },
      create: expect.objectContaining({
        id: "device-1",
        platform: "android",
        deviceToken: "private-token",
        tokenStatus: "active",
        locale: "ko-KR",
        timezone: "Asia/Seoul",
        appVersion: "1.0.0",
        realtimeEnabled: false,
        realtimeAcknowledged: false,
        lastSeenAt: expect.any(Date),
      }),
      update: expect.objectContaining({
        platform: "android",
        deviceToken: "private-token",
        tokenStatus: "active",
        locale: "ko-KR",
        timezone: "Asia/Seoul",
        appVersion: "1.0.0",
        lastSeenAt: expect.any(Date),
      }),
    });
  });

  describe("updateToken fast path", () => {
    const input = {
      deviceId: "device-1",
      platform: "android" as const,
      provider: "fcm" as const,
      token: "private-token",
      locale: "ko-KR",
      timezone: "Asia/Seoul",
      appVersion: "1.0.0",
    };

    it("skips the transaction when the device already owns the active token", async () => {
      const now = new Date("2026-06-11T03:00:00.000Z");
      const updateMany = vi.fn(async () => ({ count: 1 }));
      const transaction = vi.fn();
      const repository = new DeviceRepository({ device: { updateMany }, $transaction: transaction as never }, () => now);

      await expect(repository.updateToken(input)).resolves.toEqual({ updated: true, tokenStatus: "active" });

      expect(transaction).not.toHaveBeenCalled();
      expect(updateMany).toHaveBeenCalledTimes(1);
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: "device-1", deviceToken: "private-token", tokenStatus: "active" },
        data: {
          platform: "android",
          locale: "ko-KR",
          timezone: "Asia/Seoul",
          appVersion: "1.0.0",
          lastSeenAt: now,
        },
      });
    });

    it("falls through to the claim transaction for a different token", async () => {
      const updateMany = vi.fn(async () => ({ count: 0 }));
      const transactionClient = {
        device: { updateMany: vi.fn(async () => ({ count: 0 })), upsert: vi.fn(async () => ({})) },
      };
      const transaction = vi.fn(async (operation: (client: typeof transactionClient) => Promise<unknown>) => operation(transactionClient));
      const repository = new DeviceRepository({ device: { updateMany }, $transaction: transaction as never });

      await expect(repository.updateToken({ ...input, token: "rotated-token" })).resolves.toEqual({ updated: true, tokenStatus: "active" });

      expect(updateMany).toHaveBeenCalledTimes(1);
      expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: "device-1", deviceToken: "rotated-token", tokenStatus: "active" },
      }));
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(transactionClient.device.upsert).toHaveBeenCalledTimes(1);
    });

    it("falls through to the claim transaction when the same token is not active", async () => {
      const updateMany = vi.fn(async () => ({ count: 0 }));
      const transactionClient = {
        device: { updateMany: vi.fn(async () => ({ count: 0 })), upsert: vi.fn(async () => ({})) },
      };
      const transaction = vi.fn(async (operation: (client: typeof transactionClient) => Promise<unknown>) => operation(transactionClient));
      const repository = new DeviceRepository({ device: { updateMany }, $transaction: transaction as never });

      await expect(repository.updateToken(input)).resolves.toEqual({ updated: true, tokenStatus: "active" });

      expect(transaction).toHaveBeenCalledTimes(1);
      expect(transactionClient.device.upsert).toHaveBeenCalledTimes(1);
    });
  });

  it("resolves concurrent same-token claims with the retried last successful claimant as owner", async () => {
    const records = new Map<string, { id: string; deviceToken: string | null; tokenStatus: string }>([
      ["device-old", { id: "device-old", deviceToken: "shared-token", tokenStatus: "active" }],
      ["device-a", { id: "device-a", deviceToken: null, tokenStatus: "missing" }],
      ["device-b", { id: "device-b", deviceToken: null, tokenStatus: "missing" }],
    ]);
    let transactionCount = 0;
    let releaseDeviceARetry!: () => void;
    const deviceARetryGate = new Promise<void>((resolve) => {
      releaseDeviceARetry = resolve;
    });
    let deviceBCommitted = false;
    const transactionClient = {
      device: {
        async updateMany(args: { where: { deviceToken: string; id: { not: string } }; data: { deviceToken: null; tokenStatus: "missing" } }) {
          if (args.where.id.not === "device-a" && transactionCount > 2 && !deviceBCommitted) {
            await deviceARetryGate;
          }
          for (const record of records.values()) {
            if (record.deviceToken === args.where.deviceToken && record.id !== args.where.id.not) {
              record.deviceToken = args.data.deviceToken;
              record.tokenStatus = args.data.tokenStatus;
            }
          }
          return { count: 1 };
        },
        async upsert(args: { where: { id: string }; create: { deviceToken: string; tokenStatus: "active" }; update: { deviceToken: string; tokenStatus: "active" } }) {
          const existing = records.get(args.where.id);
          if (existing) {
            existing.deviceToken = args.update.deviceToken;
            existing.tokenStatus = args.update.tokenStatus;
          } else {
            records.set(args.where.id, {
              id: args.where.id,
              deviceToken: args.create.deviceToken,
              tokenStatus: args.create.tokenStatus,
            });
          }
          if (args.where.id === "device-b") {
            deviceBCommitted = true;
            releaseDeviceARetry();
          }
          return {};
        },
      },
    };
    const repository = new DeviceRepository({
      device: {},
      $transaction: (async <T>(
        operation: (client: typeof transactionClient) => Promise<T>,
        options: { isolationLevel: "Serializable" },
      ) => {
        expect(options).toEqual({ isolationLevel: "Serializable" });
        transactionCount += 1;
        if (transactionCount === 1) throw { code: "P2034" };
        return operation(transactionClient);
      }) as never,
    });

    const first = repository.updateToken({
      deviceId: "device-a",
      platform: "android",
      provider: "fcm",
      token: "shared-token",
    });
    const second = repository.updateToken({
      deviceId: "device-b",
      platform: "android",
      provider: "fcm",
      token: "shared-token",
    });

    await expect(Promise.all([first, second])).resolves.toEqual([
      { updated: true, tokenStatus: "active" },
      { updated: true, tokenStatus: "active" },
    ]);

    expect(records.get("device-a")).toMatchObject({ deviceToken: "shared-token", tokenStatus: "active" });
    expect(records.get("device-b")).toMatchObject({ deviceToken: null, tokenStatus: "missing" });
    expect(Array.from(records.values()).filter((record) => record.deviceToken === "shared-token")).toHaveLength(1);
  });
});

describe("DeliveryAttemptRepository worker writes", () => {
  it("creates delivery attempts with normalized worker fields", async () => {
    const calls: unknown[] = [];
    const attemptedAt = new Date("2026-06-12T00:00:00.000Z");
    const deliveredAt = new Date("2026-06-12T00:00:01.000Z");
    const repository = new DeliveryAttemptRepository({
      deliveryAttempt: {
        async create(args: unknown) {
          calls.push(args);
          return {};
        }
      }
    });

    await repository.create({
      eventId: "event-1",
      deviceId: "device-1",
      attemptedAt,
      deliveredAt,
      status: "sent",
      reason: "allowed",
      source: "hub_event",
      eventType: "event_cancelled",
      generationId: "official",
      memberId: "stellive-official",
      deliveryMode: "realtime_best_effort",
      deliveryLevel: "immediate_push",
      pushPriority: "high",
      providerMessageId: "provider-message-1",
      providerErrorCode: undefined,
      retryCount: 1
    });

    expect(calls).toEqual([
      {
        data: {
          eventId: "event-1",
          deviceId: "device-1",
          attemptedAt,
          deliveredAt,
          status: "sent",
          reason: "allowed",
          tapActionUsed: "open_app",
          title: "",
          body: "",
          source: "hub_event",
          eventType: "event_cancelled",
          generationId: "official",
          memberId: "stellive-official",
          deliveryMode: "realtime_best_effort",
          deliveryLevel: "immediate_push",
          pushPriority: "high",
          providerMessageId: "provider-message-1",
          providerErrorCode: undefined,
          retryCount: 1,
          expiresAt: undefined
        }
      }
    ]);
  });

  it("lists distinct sent device ids for an event and candidate device set", async () => {
    const findMany = vi.fn(async () => [
      { deviceId: "device-1" },
      { deviceId: "device-1" },
      { deviceId: "device-3" },
      { deviceId: null }
    ]);
    const repository = new DeliveryAttemptRepository({
      deliveryAttempt: { findMany }
    } as never);

    const result = await repository.listSentDeviceIds({
      eventId: "event-1",
      deviceIds: ["device-1", "device-2", "device-3"]
    });

    expect(result).toEqual(new Set(["device-1", "device-3"]));
    expect(findMany).toHaveBeenCalledWith({
      where: {
        eventId: "event-1",
        status: "sent",
        deviceId: { in: ["device-1", "device-2", "device-3"] }
      },
      select: { deviceId: true },
      distinct: ["deviceId"]
    });
  });

  it("does not query sent attempts when the candidate device set is empty", async () => {
    const findMany = vi.fn();
    const repository = new DeliveryAttemptRepository({
      deliveryAttempt: { findMany }
    } as never);

    await expect(repository.listSentDeviceIds({ eventId: "event-1", deviceIds: [] })).resolves.toEqual(new Set());
    expect(findMany).not.toHaveBeenCalled();
  });

  it("counts sent attempts per device within an inclusive rolling window", async () => {
    const since = new Date("2026-06-12T00:00:00.000Z");
    const until = new Date("2026-06-12T00:01:00.000Z");
    const findMany = vi.fn(async () => [
      { deviceId: "device-1" },
      { deviceId: "device-1" },
      { deviceId: "device-2" },
      { deviceId: null }
    ]);
    const repository = new DeliveryAttemptRepository({
      deliveryAttempt: { findMany }
    } as never);

    const result = await repository.countSentByDeviceInWindow({
      deviceIds: ["device-1", "device-2", "device-3"],
      since,
      until
    });

    expect(result).toEqual(new Map([
      ["device-1", 2],
      ["device-2", 1]
    ]));
    expect(findMany).toHaveBeenCalledWith({
      where: {
        status: "sent",
        deviceId: { in: ["device-1", "device-2", "device-3"] },
        attemptedAt: {
          gte: since,
          lte: until
        }
      },
      select: { deviceId: true }
    });
  });

  it("does not query rolling sent counts when the candidate device set is empty", async () => {
    const findMany = vi.fn();
    const repository = new DeliveryAttemptRepository({
      deliveryAttempt: { findMany }
    } as never);

    await expect(
      repository.countSentByDeviceInWindow({
        deviceIds: [],
        since: new Date("2026-06-12T00:00:00.000Z"),
        until: new Date("2026-06-12T00:01:00.000Z")
      })
    ).resolves.toEqual(new Map());
    expect(findMany).not.toHaveBeenCalled();
  });

  it("summarizes daily delivery attempts in KST buckets with empty days", async () => {
    let sql = "";
    const queryRaw = vi.fn(async (strings: TemplateStringsArray) => {
      sql = Array.from(strings).join("?");
      return [
        { date: "2026-07-05", sent: 1n, queued: 0n, skipped: 0n, failed: 0n, total: 1n }
      ];
    });
    const findMany = vi.fn(() => { throw new Error("findMany must not be used for daily aggregation"); });
    const now = new Date("2026-07-05T07:30:00.000Z");
    const repository = new DeliveryAttemptRepository({
      deliveryAttempt: { findMany },
      $queryRaw: queryRaw
    } as never);

    const summary = await repository.summarizeDailyBuckets({ days: 2, now, timezone: "Asia/Seoul" });

    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(findMany).not.toHaveBeenCalled();
    // Production stores UTC values in a timestamp without time zone column.
    expect(sql).toContain("(\"attemptedAt\" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Seoul'");
    expect(sql).not.toContain("to_char(\"attemptedAt\" AT TIME ZONE 'Asia/Seoul'");
    expect(sql).not.toContain("timezone('Asia/Seoul', \"attemptedAt\")");
    expect(summary).toEqual({
      timezone: "Asia/Seoul",
      days: 2,
      generatedAt: now.toISOString(),
      items: [
        { date: "2026-07-04", sent: 0, queued: 0, skipped: 0, failed: 0, total: 0 },
        { date: "2026-07-05", sent: 1, queued: 0, skipped: 0, failed: 0, total: 1 }
      ],
      totals: { sent: 1, queued: 0, skipped: 0, failed: 0, total: 1 }
    });
  });

  it("returns zero-filled daily delivery trend when no records exist", async () => {
    const now = new Date("2026-07-02T03:00:00.000Z");
    const repository = new DeliveryAttemptRepository({
      deliveryAttempt: {},
      $queryRaw: vi.fn(async () => [])
    } as never);

    const summary = await repository.summarizeDailyBuckets({ days: 2, now, timezone: "Asia/Seoul" });

    expect(summary.items).toEqual([
      { date: "2026-07-01", sent: 0, queued: 0, skipped: 0, failed: 0, total: 0 },
      { date: "2026-07-02", sent: 0, queued: 0, skipped: 0, failed: 0, total: 0 }
    ]);
    expect(summary.totals).toEqual({ sent: 0, queued: 0, skipped: 0, failed: 0, total: 0 });
  });
});

describe("DeliveryAttemptRepository retention prune", () => {
  function createRawPrisma(results: number[]) {
    const calls: Array<{ sql: string; values: unknown[] }> = [];
    const executeRaw = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push({ sql: strings.join("?"), values });
      return results[calls.length - 1] ?? 0;
    });
    return { calls, prisma: { deliveryAttempt: {}, $executeRaw: executeRaw } };
  }

  it("deletes rows older than the cutoff in batches with parameterized tagged raw SQL", async () => {
    const { calls, prisma } = createRawPrisma([5000, 5000, 120]);
    const repository = new DeliveryAttemptRepository(prisma as never);

    const result = await repository.pruneOlderThan({ days: 30, now: new Date("2026-07-31T01:00:00.000Z") });

    expect(result).toEqual({ deleted: 10_120 });
    expect(calls).toHaveLength(3);
    expect(calls[0]?.sql).toContain('DELETE FROM "DeliveryAttempt"');
    expect(calls[0]?.sql).toContain('"attemptedAt" <');
    expect(calls[0]?.sql).toContain("LIMIT");
    expect(calls[0]?.values).toEqual([new Date("2026-07-01T01:00:00.000Z"), 5000]);
  });

  it("stops after the first short batch", async () => {
    const { calls, prisma } = createRawPrisma([42]);
    const repository = new DeliveryAttemptRepository(prisma as never);

    await expect(repository.pruneOlderThan({ days: 30, now: new Date("2026-07-31T01:00:00.000Z"), batchSize: 100 }))
      .resolves.toEqual({ deleted: 42 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.values[1]).toBe(100);
  });

  it("respects maxBatches so one run stays bounded", async () => {
    const { calls, prisma } = createRawPrisma([100, 100, 100, 100]);
    const repository = new DeliveryAttemptRepository(prisma as never);

    await expect(repository.pruneOlderThan({ days: 30, now: new Date("2026-07-31T01:00:00.000Z"), batchSize: 100, maxBatches: 2 }))
      .resolves.toEqual({ deleted: 200 });
    expect(calls).toHaveLength(2);
  });

  it("stops between batches when shouldContinue turns false", async () => {
    const { calls, prisma } = createRawPrisma([100, 100, 100]);
    const repository = new DeliveryAttemptRepository(prisma as never);
    let remaining = 1;

    await expect(repository.pruneOlderThan({
      days: 30,
      now: new Date("2026-07-31T01:00:00.000Z"),
      batchSize: 100,
      shouldContinue: () => remaining-- > 0
    })).resolves.toEqual({ deleted: 100 });
    expect(calls).toHaveLength(1);
  });

  it("never prunes inside the 14 day dashboard window", async () => {
    const { calls, prisma } = createRawPrisma([0]);
    const repository = new DeliveryAttemptRepository(prisma as never);

    await repository.pruneOlderThan({ days: 1, now: new Date("2026-07-31T01:00:00.000Z") });

    expect(calls[0]?.values[0]).toEqual(new Date("2026-07-17T01:00:00.000Z"));
  });

  it("returns zero when raw execution is unavailable", async () => {
    const repository = new DeliveryAttemptRepository({ deliveryAttempt: {} } as never);

    await expect(repository.pruneOlderThan({ days: 30 })).resolves.toEqual({ deleted: 0 });
  });
});

describe("NotificationJobRepository", () => {
  it("enqueues notification jobs with queued status", async () => {
    const calls: unknown[] = [];
    const prisma = {
      notificationJob: {
        createMany: async (args: unknown) => {
          calls.push(args);
          return { count: 1 };
        }
      }
    };

    const repository = new NotificationJobRepository(prisma);

    await repository.enqueue({ eventId: "event-1", priority: 3 });

    expect(calls).toEqual([
      {
        data: {
          eventId: "event-1",
          priority: 3,
          status: "queued"
        },
        skipDuplicates: true
      }
    ]);
  });

  it.each(["completed", "failed"])("does not overwrite an existing %s job", async (status) => {
    const existing = { eventId: "event-1", status, attempts: 3, lastError: "preserved" };
    const createMany = vi.fn(async () => ({ count: 0 }));
    const repository = new NotificationJobRepository({ notificationJob: { createMany } });

    await expect(repository.enqueue({ eventId: "event-1", priority: 1 })).resolves.toEqual({ created: false });

    expect(existing).toEqual({ eventId: "event-1", status, attempts: 3, lastError: "preserved" });
    expect(createMany).toHaveBeenCalledOnce();
    expect(createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
  });

  it("adds the status/lockedAt index without altering notification job columns", () => {
    expect(prismaSchema).toContain("@@index([status, lockedAt])");
    expect(notificationJobLeaseMigration).toContain('CREATE INDEX "NotificationJob_status_lockedAt_idx"');
    expect(notificationJobLeaseMigration).toContain('ON "NotificationJob"("status", "lockedAt")');
    expect(notificationJobLeaseMigration).not.toContain("ADD COLUMN");
    expect(notificationJobLeaseMigration).not.toContain("DROP COLUMN");
  });

  it("deduplicates jobs deterministically, recovers only safe orphans, and makes eventId unique", () => {
    expect(prismaSchema).toContain("eventId   String   @unique");
    expect(notificationJobUniquenessMigration).toContain('PARTITION BY "eventId"');
    expect(notificationJobUniquenessMigration).toMatch(/WHEN 'completed' THEN 0[\s\S]*WHEN 'locked' THEN 1[\s\S]*WHEN 'queued' THEN 2[\s\S]*WHEN 'failed' THEN 3/);
    expect(notificationJobUniquenessMigration).toMatch(/"attempts" DESC,[\s\S]*"runAfter" ASC,[\s\S]*"createdAt" ASC,[\s\S]*"id" ASC/);
    expect(notificationJobUniquenessMigration).toContain("CURRENT_TIMESTAMP - INTERVAL '15 minutes'");
    expect(notificationJobUniquenessMigration).toContain('event."receivedAt" <= CURRENT_TIMESTAMP');
    expect(notificationJobUniquenessMigration).toContain('event."occurredAt" > CURRENT_TIMESTAMP');
    expect(notificationJobUniquenessMigration).toContain("event.\"metadata\" ? 'scheduleItemId'");
    expect(notificationJobUniquenessMigration).toContain('CASE WHEN event."realtimeEligible" THEN 1 ELSE 5 END');
    expect(notificationJobUniquenessMigration).toContain('CREATE UNIQUE INDEX "NotificationJob_eventId_key"');
  });

  it("reports platform events that are missing notification jobs", async () => {
    const oldestMissingJobReceivedAt = new Date("2026-06-10T00:00:00.000Z");
    let diagnosticQuery = "";
    const repository = new NotificationJobRepository({
      async $queryRawUnsafe(query: string) {
        diagnosticQuery = query;
        return [{ missingJobCount: 3n, oldestMissingJobReceivedAt }];
      },
      notificationJob: {
        async groupBy() {
          return [{ status: "queued", _count: { status: 2 } }];
        },
        async findFirst() {
          return { runAfter: new Date("2026-06-11T00:00:00.000Z") };
        }
      }
    });

    await expect(repository.summarize()).resolves.toEqual({
      queued: 2,
      locked: 0,
      completed: 0,
      failed: 0,
      oldestQueuedAt: "2026-06-11T00:00:00.000Z",
      missingJobCount: 3,
      oldestMissingJobReceivedAt: "2026-06-10T00:00:00.000Z"
    });
    expect(diagnosticQuery).toContain('LEFT JOIN "NotificationJob"');
    expect(diagnosticQuery).toContain('WHERE job."id" IS NULL');
  });
});

describe("NotificationJobRepository worker operations", () => {
  const lockedAt = new Date("2026-06-12T00:00:00.000Z");
  const runAfter = new Date("2026-06-11T23:59:00.000Z");

  it("claims ready queued jobs in priority order", async () => {
    const calls: unknown[] = [];
    const prisma = {
      notificationJob: {
        async findMany(args: unknown) {
          calls.push({ method: "findMany", args });
          return [
            {
              id: "job-1",
              eventId: "event-1",
              priority: 1,
              status: "queued",
              runAfter,
              lockedAt: null,
              attempts: 0,
              lastError: null,
              createdAt: runAfter,
              updatedAt: runAfter
            }
          ];
        },
        async updateMany(args: unknown) {
          calls.push({ method: "updateMany", args });
          return { count: 1 };
        }
      }
    };
    const repository = new NotificationJobRepository(prisma);

    const jobs = await repository.claimReady({ limit: 10, lockedBy: "worker-1", now: lockedAt });

    expect(jobs).toEqual([
      {
        id: "job-1",
        eventId: "event-1",
        priority: 1,
        attempts: 0,
        runAfter,
        lockedAt,
        lockedBy: "worker-1"
      }
    ]);
    expect(calls).toEqual([
      {
        method: "findMany",
        args: {
          where: {
            OR: [
              { status: "queued", runAfter: { lte: lockedAt } },
              { status: "locked", lockedAt: { lte: new Date("2026-06-11T23:55:00.000Z") } }
            ]
          },
          orderBy: [{ priority: "asc" }, { runAfter: "asc" }, { createdAt: "asc" }],
          take: 10
        }
      },
      {
        method: "updateMany",
        args: {
          where: {
            id: "job-1",
            OR: [
              { status: "queued", runAfter: { lte: lockedAt } },
              { status: "locked", lockedAt: { lte: new Date("2026-06-11T23:55:00.000Z") } }
            ]
          },
          data: { status: "locked", lockedAt, lockedBy: "worker-1" }
        }
      }
    ]);
  });

  it("claims stale locked jobs at the stale boundary but excludes fresh locks", async () => {
    const repository = new NotificationJobRepository({
      notificationJob: {
        async findMany() {
          return [
            {
              id: "stale-job",
              eventId: "event-1",
              priority: 1,
              status: "locked",
              runAfter,
              lockedAt: new Date("2026-06-11T23:55:00.000Z"),
              lockedBy: "worker-a",
              attempts: 1,
              lastError: "previous",
              createdAt: runAfter,
              updatedAt: runAfter
            },
            {
              id: "fresh-job",
              eventId: "event-2",
              priority: 2,
              status: "locked",
              runAfter,
              lockedAt: new Date("2026-06-11T23:58:00.000Z"),
              lockedBy: "worker-b",
              attempts: 0,
              lastError: null,
              createdAt: runAfter,
              updatedAt: runAfter
            }
          ];
        },
        async updateMany(args: { where: { id: string } }) {
          return { count: args.where.id === "stale-job" ? 1 : 0 };
        }
      }
    });

    const jobs = await repository.claimReady({ limit: 10, lockedBy: "worker-1", now: lockedAt });

    expect(jobs).toEqual([
      expect.objectContaining({
        id: "stale-job",
        attempts: 1,
        lockedBy: "worker-1",
        lockedAt
      })
    ]);
  });

  it("does not return jobs that another worker claimed first", async () => {
    const repository = new NotificationJobRepository({
      notificationJob: {
        async findMany() {
          return [
            {
              id: "job-1",
              eventId: "event-1",
              priority: 1,
              status: "queued",
              runAfter,
              lockedAt: null,
              attempts: 0,
              lastError: null,
              createdAt: runAfter,
              updatedAt: runAfter
            }
          ];
        },
        async updateMany() {
          return { count: 0 };
        }
      }
    });

    const jobs = await repository.claimReady({ limit: 10, lockedBy: "worker-1", now: lockedAt });

    expect(jobs).toEqual([]);
  });

  it("returns only per-candidate CAS successes during partial claims", async () => {
    const repository = new NotificationJobRepository({
      notificationJob: {
        async findMany() {
          return [
            {
              id: "job-1",
              eventId: "event-1",
              priority: 1,
              status: "queued",
              runAfter,
              lockedAt: null,
              attempts: 0,
              lastError: null,
              createdAt: runAfter,
              updatedAt: runAfter
            },
            {
              id: "job-2",
              eventId: "event-2",
              priority: 2,
              status: "queued",
              runAfter,
              lockedAt: null,
              attempts: 0,
              lastError: null,
              createdAt: runAfter,
              updatedAt: runAfter
            }
          ];
        },
        async updateMany(args: { where: { id: string } }) {
          return { count: args.where.id === "job-1" ? 1 : 0 };
        }
      }
    });

    const jobs = await repository.claimReady({ limit: 10, lockedBy: "worker-1", now: lockedAt });

    expect(jobs.map((claimed) => claimed.id)).toEqual(["job-1"]);
  });

  it("renews only the current owner's lock", async () => {
    const calls: unknown[] = [];
    const repository = new NotificationJobRepository({
      notificationJob: {
        async updateMany(args: unknown) {
          calls.push(args);
          return { count: 1 };
        }
      }
    });

    await expect(
      repository.renewLock({ jobId: "job-1", lockedBy: "worker-1", now: lockedAt })
    ).resolves.toBe(true);

    expect(calls).toEqual([
      {
        where: { id: "job-1", status: "locked", lockedBy: "worker-1" },
        data: { lockedAt }
      }
    ]);
  });

  it("completes locked jobs only for the current owner", async () => {
    const calls: unknown[] = [];
    const repository = new NotificationJobRepository({
      notificationJob: {
        async updateMany(args: unknown) {
          calls.push(args);
          return { count: 1 };
        }
      }
    });

    await expect(repository.complete({ jobId: "job-1", lockedBy: "worker-1" })).resolves.toBe(true);

    expect(calls).toEqual([
      {
        where: { id: "job-1", status: "locked", lockedBy: "worker-1" },
        data: {
          status: "completed",
          lockedAt: null,
          lockedBy: null
        }
      }
    ]);
  });

  it("requeues transient failures with retry time only for the current owner", async () => {
    const calls: unknown[] = [];
    const retryAt = new Date("2026-06-12T00:01:00.000Z");
    const repository = new NotificationJobRepository({
      notificationJob: {
        async updateMany(args: unknown) {
          calls.push(args);
          return { count: 1 };
        }
      }
    });

    await repository.fail({
      jobId: "job-1",
      lockedBy: "worker-1",
      attempts: 0,
      reason: "transient_push_failure",
      retryAt,
      terminal: false
    });

    expect(calls).toEqual([
      {
        where: { id: "job-1", status: "locked", lockedBy: "worker-1" },
        data: {
          status: "queued",
          lockedAt: null,
          lockedBy: null,
          attempts: { increment: 1 },
          lastError: "transient_push_failure",
          runAfter: retryAt
        }
      }
    ]);
  });

  it("marks terminal failures as failed only for the current owner", async () => {
    const calls: unknown[] = [];
    const repository = new NotificationJobRepository({
      notificationJob: {
        async updateMany(args: unknown) {
          calls.push(args);
          return { count: 1 };
        }
      }
    });

    await repository.fail({
      jobId: "job-1",
      lockedBy: "worker-1",
      attempts: 4,
      reason: "max_attempts_exceeded",
      terminal: true
    });

    expect(calls).toEqual([
      {
        where: { id: "job-1", status: "locked", lockedBy: "worker-1" },
        data: {
          status: "failed",
          lockedAt: null,
          lockedBy: null,
          attempts: { increment: 1 },
          lastError: "max_attempts_exceeded"
        }
      }
    ]);
  });
});

describe("HubEventRepository", () => {
  const now = new Date("2026-06-12T00:00:00.000Z");
  const record = {
    id: "event-1",
    category: "online_goods",
    participationMode: "online",
    status: "announced",
    title: "Official Goods",
    summary: null,
    memberId: null,
    generationId: "official",
    sourceUrl: "https://example.com/source",
    sourceLabel: "Stellive Official",
    sourceType: "official",
    announcedAt: null,
    startsAt: null,
    endsAt: null,
    purchaseUrl: null,
    ticketUrl: null,
    venueName: null,
    venueAddress: null,
    notificationEligible: true,
    publicationState: "draft",
    publishedAt: null,
    cancelledAt: null,
    deactivatedAt: null,
    deletedAt: null,
    revision: 1,
    createdBy: "admin",
    updatedBy: "admin",
    createdAt: now,
    updatedAt: now
  };

  it("lists only published non-deleted hub events for public reads", async () => {
    const calls: unknown[] = [];
    const repository = new HubEventRepository({
      hubEvent: {
        findMany: async (args: unknown) => {
          calls.push(args);
          return [];
        }
      }
    });

    await repository.listPublished({ generationId: "official", limit: 5 });

    expect(calls).toEqual([
      expect.objectContaining({
        where: expect.objectContaining({
          publicationState: "published",
          deletedAt: null,
          generationId: "official"
        }),
        take: 5
      })
    ]);
  });

  it("uses the same album containment filter for public and admin repository lists", async () => {
    const calls: Array<{ where: Record<string, unknown> }> = [];
    const repository = new HubEventRepository({
      hubEvent: { findMany: async (args: { where: Record<string, unknown> }) => { calls.push(args); return []; } }
    });

    await repository.listPublished({ tag: "album" });
    await repository.listAdmin({ tag: "album" });

    expect(calls.map((call) => call.where.tags)).toEqual([{ has: "album" }, { has: "album" }]);
  });

  it("returns admin list pagination cursors while preserving cursor skip", async () => {
    const calls: unknown[] = [];
    const repository = new HubEventRepository({
      hubEvent: {
        findMany: async (args: unknown) => {
          calls.push(args);
          return [
            { ...record, id: "event-2" },
            { ...record, id: "event-3" },
            { ...record, id: "event-4" }
          ];
        }
      }
    });

    const result = await repository.listAdmin({ limit: 2, cursor: "event-1" });

    expect(calls).toEqual([
      expect.objectContaining({
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        take: 3,
        cursor: { id: "event-1" },
        skip: 1
      })
    ]);
    expect(result.items.map((item) => item.id)).toEqual(["event-2", "event-3"]);
    expect(result.nextCursor).toBe("event-4");
  });

  it("gets only published non-deleted hub event details", async () => {
    const calls: unknown[] = [];
    const repository = new HubEventRepository({
      hubEvent: {
        findFirst: async (args: unknown) => {
          calls.push(args);
          return null;
        }
      }
    });

    await repository.getPublishedById("event-1");

    expect(calls).toEqual([
      {
        where: {
          id: "event-1",
          publicationState: "published",
          deletedAt: null
        },
        include: {
          links: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }] },
          scheduleItems: {
            include: { links: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }] } },
            orderBy: [{ sortOrder: "asc" }, { startsAt: "asc" }, { id: "asc" }]
          },
          goodsItems: { where: { cancelledAt: null }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] }
        }
      }
    ]);
  });

  it("returns label as the public title when a legacy schedule record has no title", async () => {
    const repository = new HubEventRepository({
      hubEvent: {
        async findFirst() {
          return {
            ...record,
            publicationState: "published",
            scheduleItems: [{
              id: "legacy-schedule",
              hubEventId: record.id,
              kind: "custom",
              title: null,
              label: "레거시 라벨",
              description: null,
              startsAt: now,
              endsAt: null,
              timePrecision: "datetime",
              timezone: "Asia/Seoul",
              actionUrl: null,
              sourceUrl: null,
              sourceLabel: null,
              notificationEligible: true,
              isPrimary: true,
              sortOrder: 0,
              cancelledAt: null,
              createdAt: now,
              updatedAt: now
            }]
          };
        }
      }
    });

    const event = await repository.getPublishedById(record.id);
    expect(event?.scheduleItems?.[0]).toMatchObject({
      title: "레거시 라벨",
      label: "레거시 라벨"
    });
    expect(event?.scheduleItems?.[0]).not.toHaveProperty("description");
  });

  it("creates drafts with draft publication state and revision one", async () => {
    const calls: unknown[] = [];
    const repository = new HubEventRepository({
      hubEvent: {
        create: async (args: { data: unknown }) => {
          calls.push(args);
          return { ...record, ...(args.data as object) };
        }
      }
    });

    const created = await repository.createDraft({
      id: "event-1",
      category: "online_goods",
      participationMode: "online",
      status: "announced",
      title: "Official Goods",
      generationId: "official",
      sourceUrl: "https://example.com/source",
      sourceLabel: "Stellive Official",
      sourceType: "official",
      notificationEligible: true,
      actorId: "admin"
    });

    expect(calls).toEqual([
      expect.objectContaining({
        data: expect.objectContaining({
          publicationState: "draft",
          revision: 1,
          createdBy: "admin",
          updatedBy: "admin"
        })
      })
    ]);
    expect((calls[0] as { data: Record<string, unknown> }).data).not.toHaveProperty("id");
    expect(created.createdAt).toBe("2026-06-12T00:00:00.000Z");
    expect(created.publicationState).toBe("draft");
  });

  it("increments revision on update", async () => {
    const calls: unknown[] = [];
    const repository = new HubEventRepository({
      hubEvent: {
        update: async (args: { data: unknown }) => {
          calls.push(args);
          return { ...record, ...(args.data as object), revision: 2 };
        }
      }
    });

    await repository.update("event-1", { title: "Updated Goods", actorId: "admin-2" });

    expect(calls).toEqual([
      expect.objectContaining({
        where: { id: "event-1" },
        data: expect.objectContaining({
          title: "Updated Goods",
          updatedBy: "admin-2",
          revision: { increment: 1 }
        })
      })
    ]);
  });

  it("updates parent and schedule items in one transaction and soft-cancels removed items", async () => {
    const calls: string[] = [];
    const scheduleWrites: unknown[] = [];
    const client = {
      hubEvent: {
        async update(args: { data: unknown }) {
          calls.push("parent:update");
          return { ...record, ...(args.data as object), scheduleMode: "timeline", scheduleItems: [] };
        },
        async findFirst() {
          calls.push("parent:read");
          return { ...record, scheduleMode: "timeline", scheduleItems: [] };
        }
      },
      hubEventScheduleItem: {
        async findMany() {
          calls.push("schedule:list");
          return [{ id: "keep" }, { id: "remove" }];
        },
        async update(args: unknown) {
          calls.push("schedule:update");
          scheduleWrites.push(args);
          return args;
        },
        async create(args: unknown) {
          calls.push("schedule:create");
          scheduleWrites.push(args);
          return { id: "created" };
        },
        async updateMany(args: unknown) {
          calls.push("schedule:cancel");
          scheduleWrites.push(args);
          return { count: 1 };
        }
      }
    };
    const transaction = async <T>(run: (transaction: typeof client) => Promise<T>) => {
        calls.push("transaction:start");
        const result = await run(client);
        calls.push("transaction:end");
        return result;
    };
    const repository = new HubEventRepository({
      ...client,
      $transaction: transaction as never
    } as never);

    await repository.update("event-1", {
      scheduleMode: "timeline",
      scheduleItems: [
        {
          id: "keep",
          kind: "sales_open",
          label: "예약 판매 시작",
          description: "   ",
          startsAt: "2026-06-13T00:00:00.000Z",
          timePrecision: "datetime",
          timezone: "Asia/Seoul",
          notificationEligible: true,
          isPrimary: true,
          sortOrder: 0
        },
        {
          kind: "release",
          label: "앨범 발매",
          startsAt: "2026-06-20T00:00:00.000Z",
          timePrecision: "datetime",
          timezone: "Asia/Seoul",
          notificationEligible: true,
          isPrimary: false,
          sortOrder: 1
        }
      ],
      actorId: "admin-2"
    });

    expect(calls).toEqual([
      "transaction:start",
      "parent:update",
      "schedule:list",
      "schedule:cancel",
      "schedule:update",
      "schedule:create",
      "schedule:cancel",
      "parent:read",
      "transaction:end"
    ]);
    expect(scheduleWrites).toEqual(expect.arrayContaining([
      expect.objectContaining({
        where: { id: { in: ["remove"] }, hubEventId: "event-1", cancelledAt: null },
        data: { cancelledAt: expect.any(Date) }
      })
    ]));
    expect(scheduleWrites[0]).toEqual({
      where: { hubEventId: "event-1", isPrimary: true, cancelledAt: null },
      data: { isPrimary: false }
    });
    expect(scheduleWrites[1]).toEqual(expect.objectContaining({
      data: expect.objectContaining({ title: "예약 판매 시작", label: "예약 판매 시작", description: null })
    }));
  });

  it("synchronizes parent links by owner without accepting foreign link ids", async () => {
    const writes: unknown[] = [];
    const linkRecord = {
      id: "link-1",
      hubEventId: "event-1",
      scheduleItemId: null,
      kind: "purchase",
      label: null,
      url: "https://example.com/old",
      sortOrder: 0,
      createdAt: new Date("2026-06-12T00:00:00.000Z"),
      updatedAt: new Date("2026-06-12T00:00:00.000Z")
    };
    const client = {
      hubEvent: {
        async update() { return { ...record, links: [linkRecord] }; },
        async findFirst() { return { ...record, links: [linkRecord] }; }
      },
      hubEventExternalLink: {
        async findMany() { return [linkRecord]; },
        async update(args: unknown) { writes.push({ method: "update", args }); return linkRecord; },
        async create(args: unknown) { writes.push({ method: "create", args }); return { ...linkRecord, id: "link-2" }; },
        async deleteMany(args: unknown) { writes.push({ method: "deleteMany", args }); return { count: 0 }; }
      }
    };
    const repository = new HubEventRepository(client as never);

    await repository.update("event-1", {
      links: [
        { id: "link-1", kind: "purchase", url: "https://example.com/new", sortOrder: 0 },
        { kind: "ticket", url: "https://example.com/ticket", sortOrder: 1 }
      ]
    });

    expect(writes).toEqual([
      expect.objectContaining({ method: "update", args: expect.objectContaining({ where: { id: "link-1" } }) }),
      expect.objectContaining({ method: "create", args: expect.objectContaining({
        data: expect.objectContaining({ hubEventId: "event-1", scheduleItemId: null, kind: "ticket" })
      }) })
    ]);

    await expect(repository.update("event-1", {
      links: [{ id: "foreign-link", kind: "source", url: "https://example.com/source", sortOrder: 0 }]
    })).rejects.toThrow("hub_event_link_not_found");
  });

  it("persists synthesized legacy links as new rows when the admin echoes them back on save", async () => {
    const linkWrites: Array<{ method: string; args: { where?: unknown; data?: Record<string, unknown> } }> = [];
    let nextLinkId = 0;
    const client = {
      hubEvent: {
        async update() { return { ...record, scheduleItems: [], links: [] }; },
        async findFirst() { return { ...record, scheduleItems: [], links: [] }; }
      },
      hubEventScheduleItem: {
        async findMany() { return [{ id: "item-1" }]; },
        async update(args: unknown) { return args; },
        async create() { return { id: "created" }; },
        async updateMany() { return { count: 0 }; }
      },
      hubEventExternalLink: {
        async findMany() { return []; },
        async update(args: never) { linkWrites.push({ method: "update", args }); return args; },
        async create(args: never) { linkWrites.push({ method: "create", args }); return { id: `link-${++nextLinkId}` }; },
        async deleteMany(args: never) { linkWrites.push({ method: "deleteMany", args }); return { count: 0 }; }
      }
    };
    const repository = new HubEventRepository(client as never);

    // What the admin GET returns for an event and schedule item with no HubEventExternalLink rows.
    const eventLinks = resolvedEventLinks({
      id: "event-1",
      links: [],
      purchaseUrl: "https://example.com/purchase",
      ticketUrl: undefined,
      sourceUrl: "https://example.com/source",
      sourceLabel: "Stellive Official"
    });
    const scheduleLinks = resolvedScheduleLinks({
      id: "item-1",
      kind: "sales_open",
      links: [],
      actionUrl: "https://example.com/action",
      sourceUrl: "https://example.com/item-source",
      sourceLabel: undefined
    });
    expect(eventLinks.map((link) => link.id)).toEqual(["legacy:event-1:purchase", "legacy:event-1:source"]);
    expect(scheduleLinks.map((link) => link.id)).toEqual(["legacy:item-1:action", "legacy:item-1:source"]);

    await repository.update("event-1", {
      links: eventLinks,
      scheduleMode: "timeline",
      scheduleItems: [
        {
          id: "item-1",
          kind: "sales_open",
          label: "예약 판매 시작",
          startsAt: "2026-06-13T00:00:00.000Z",
          timePrecision: "datetime",
          timezone: "Asia/Seoul",
          notificationEligible: true,
          isPrimary: true,
          sortOrder: 0,
          links: scheduleLinks
        }
      ],
      actorId: "admin-1"
    });

    expect(linkWrites.map((write) => write.method)).toEqual(["create", "create", "create", "create"]);
    expect(linkWrites.map((write) => write.args.data)).toEqual([
      expect.objectContaining({ hubEventId: "event-1", scheduleItemId: null, kind: "purchase", url: "https://example.com/purchase" }),
      expect.objectContaining({ hubEventId: "event-1", scheduleItemId: null, kind: "source", url: "https://example.com/source", label: "Stellive Official" }),
      expect.objectContaining({ hubEventId: null, scheduleItemId: "item-1", kind: "purchase", url: "https://example.com/action" }),
      expect.objectContaining({ hubEventId: null, scheduleItemId: "item-1", kind: "source", url: "https://example.com/item-source" })
    ]);
    for (const write of linkWrites) {
      expect(write.args.data).not.toHaveProperty("id");
    }
  });

  it("passes explicit null dates through update writes", async () => {
    const calls: unknown[] = [];
    const repository = new HubEventRepository({
      hubEvent: {
        update: async (args: unknown) => {
          calls.push(args);
          return record;
        }
      }
    });

    await repository.update("event-1", {
      endsAt: null,
      actorId: "admin-2"
    });

    expect(calls).toEqual([
      expect.objectContaining({
        where: { id: "event-1" },
        data: expect.objectContaining({
          endsAt: null,
          updatedBy: "admin-2",
          revision: { increment: 1 }
        })
      })
    ]);
  });

  it("writes append-only audit log entries", async () => {
    const calls: unknown[] = [];
    const repository = new HubEventRepository({
      hubEventAuditLog: {
        create: async (args: unknown) => {
          calls.push(args);
          return args;
        }
      }
    });

    await repository.writeAuditLog({
      hubEventId: "event-1",
      action: "create",
      actorId: "admin",
      reason: "initial registration",
      before: null,
      after: { id: "event-1" }
    });

    expect(calls).toEqual([
      {
        data: {
          hubEventId: "event-1",
          action: "create",
          actorId: "admin",
          reason: "initial registration",
          before: null,
          after: { id: "event-1" }
        }
      }
    ]);
  });
});
