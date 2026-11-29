import type {
  BootstrapResponse,
  DeviceTokenStatus,
  MobilePlatform,
} from "../../../../shared/schemas/mobileApi.js";
import type { AdapterHealth } from "../admin/adminTypes.js";
import type { AnnouncementsSummary, LiveStatusHealth } from "../../../../shared/schemas/domain.js";
import type {
  Generation,
  HubEventsSummary,
  LiveStatus,
  Member,
  UserNotificationPreference,
} from "../types.js";
import { ShortTtlAsyncCache } from "../utils/shortTtlAsyncCache.js";
import { checkDeviceSecret, DeviceAuthFailedError } from "./deviceSecret.js";

type CatalogMember = Omit<Member, "activeStatus"> & { activeStatus: string };

interface CatalogLike {
  getGenerations(): Generation[];
  getMembers(): CatalogMember[];
}

interface DeviceLike {
  getDevice(
    deviceId: string,
  ): Promise<{ deviceId: string; tokenStatus: string; secretHash?: string | null } | undefined>;
}

interface PreferenceLike {
  listForDevice(deviceId: string): Promise<UserNotificationPreference[]>;
}

interface LiveStatusLike {
  listDiagnostics(): Promise<LiveStatus[]>;
}

interface LiveStatusHealthLike {
  getLatestAdapterHealth(source: "chzzk"): Promise<AdapterHealth | null>;
}

interface HubEventsLike {
  summary(): Promise<HubEventsSummary> | HubEventsSummary;
}

interface AnnouncementsLike {
  summary(input: { platform?: MobilePlatform; appVersion?: string }): Promise<AnnouncementsSummary>;
}

interface MemberProfileImageHydratorLike {
  hydrateMembers(members: Member[]): Promise<Member[]>;
}

interface BootstrapCacheTtlSeconds {
  catalog?: number;
  liveStatus?: number;
  hubEventsSummary?: number;
}

interface HydratedCatalog {
  generations: Generation[];
  members: Member[];
}

export interface BootstrapServiceDependencies {
  catalog: CatalogLike;
  devices: DeviceLike;
  preferences: PreferenceLike;
  liveStatus: LiveStatusLike;
  liveStatusHealth?: LiveStatusHealthLike;
  hubEvents: HubEventsLike;
  announcements?: AnnouncementsLike;
  memberProfileImages?: MemberProfileImageHydratorLike;
  clock?: () => Date;
  cacheTtlSeconds?: BootstrapCacheTtlSeconds;
}

function isCatalogVisible(member: CatalogMember): member is Member {
  return member.activeStatus === "active" || member.activeStatus === "upcoming";
}

function tokenStatus(value: string | undefined): DeviceTokenStatus | undefined {
  if (
    value === "missing" ||
    value === "active" ||
    value === "invalid" ||
    value === "expired"
  ) {
    return value;
  }
  return undefined;
}

function toMobileDisplayLiveStatus(status: LiveStatus): LiveStatus {
  if (status.sourceVerificationState === "verified") return status;
  return {
    ...status,
    isLive: false,
    title: undefined,
    liveCategory: undefined,
    viewerCount: undefined,
    startedAt: undefined,
  };
}

const liveStatusHealthStates = {
  enabled: "ok",
  rate_limited: "rate_limited",
  verify_required: "unavailable",
  disabled: "disabled",
} as const;

function toLiveStatusHealth(health: AdapterHealth | null): LiveStatusHealth {
  if (!health) return { state: "disabled" };
  return {
    state: liveStatusHealthStates[health.status],
    reason: health.reason,
    lastCheckedAt: health.lastCheckedAt,
    ...(health.lastSuccessfulAt ? { lastSuccessfulAt: health.lastSuccessfulAt } : {}),
  };
}

export default class BootstrapService {
  private readonly clock: () => Date;
  private readonly catalogCache: ShortTtlAsyncCache<HydratedCatalog>;
  private readonly liveStatusCache: ShortTtlAsyncCache<LiveStatus[]>;
  private readonly liveStatusHealthCache: ShortTtlAsyncCache<LiveStatusHealth | undefined>;
  private readonly hubEventsSummaryCache: ShortTtlAsyncCache<HubEventsSummary>;

  constructor(private readonly dependencies: BootstrapServiceDependencies) {
    this.clock = dependencies.clock ?? (() => new Date());
    const now = () => this.clock().getTime();
    this.catalogCache = new ShortTtlAsyncCache({
      ttlMs: (dependencies.cacheTtlSeconds?.catalog ?? 30) * 1_000,
      now,
    });
    this.liveStatusCache = new ShortTtlAsyncCache({
      ttlMs: (dependencies.cacheTtlSeconds?.liveStatus ?? 10) * 1_000,
      now,
    });
    this.liveStatusHealthCache = new ShortTtlAsyncCache({
      ttlMs: (dependencies.cacheTtlSeconds?.liveStatus ?? 10) * 1_000,
      now,
    });
    this.hubEventsSummaryCache = new ShortTtlAsyncCache({
      ttlMs: (dependencies.cacheTtlSeconds?.hubEventsSummary ?? 30) * 1_000,
      now,
    });
  }

  async getBootstrap(input: {
    deviceId?: string;
    platform?: MobilePlatform;
    appVersion?: string;
    locale?: string;
    timezone?: string;
    deviceSecret?: string;
  }): Promise<BootstrapResponse> {
    const device = input.deviceId
      ? await this.dependencies.devices.getDevice(input.deviceId)
      : undefined;
    // Checked before preferences load so a wrong secret never reads another device's rules.
    if (device && checkDeviceSecret(device.secretHash, input.deviceSecret) === "mismatch") {
      throw new DeviceAuthFailedError();
    }
    const preferences = input.deviceId
      ? await this.dependencies.preferences.listForDevice(input.deviceId)
      : [];
    const liveStatus = await this.liveStatusCache.getOrLoad(() =>
      this.dependencies.liveStatus.listDiagnostics(),
    );
    // Additive hint: a health read failure must not fail bootstrap.
    const liveStatusHealth = this.dependencies.liveStatusHealth
      ? await this.liveStatusHealthCache.getOrLoad(() =>
          this.dependencies.liveStatusHealth!
            .getLatestAdapterHealth("chzzk")
            .then(toLiveStatusHealth)
            .catch(() => undefined),
        )
      : undefined;
    const catalog = await this.catalogCache.getOrLoad(async () => {
      const members = this.dependencies.catalog.getMembers().filter(isCatalogVisible);
      const hydratedMembers = this.dependencies.memberProfileImages
        ? await this.dependencies.memberProfileImages.hydrateMembers(members)
        : members;
      return {
        generations: this.dependencies.catalog.getGenerations(),
        members: hydratedMembers,
      };
    });
    const hubEventsSummary = await this.hubEventsSummaryCache.getOrLoad(() =>
      this.dependencies.hubEvents.summary(),
    );
    // Announcements are an additive bootstrap hint. Keep the core bootstrap
    // available during announcement-store startup/outage and let the dedicated
    // endpoints surface their own availability independently.
    const announcementsSummary = this.dependencies.announcements
      ? await this.dependencies.announcements
          .summary({ platform: input.platform, appVersion: input.appVersion })
          .catch(() => ({ activeCount: 0, items: [], pinned: undefined, generatedAt: new Date().toISOString() }))
      : undefined;

    return {
      config: {
        unofficialProject: true,
        catalogVersion: "seed-2026-06-01",
        officialYoutubeLiveExcluded: true,
        hubCalendarEnabled: true,
        foregroundRealtimeEnabled: false,
      },
      device: device
        ? {
            deviceId: device.deviceId,
            registered: true,
            tokenStatus: tokenStatus(device.tokenStatus),
          }
        : undefined,
      catalog: {
        generations: catalog.generations,
        members: catalog.members,
      },
      preferences,
      liveStatus: liveStatus.map(toMobileDisplayLiveStatus),
      liveStatusHealth,
      hubEventsSummary,
      announcementsSummary,
      serverTime: this.clock().toISOString(),
    };
  }
}
