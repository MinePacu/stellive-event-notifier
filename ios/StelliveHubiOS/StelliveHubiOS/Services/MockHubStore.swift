import Foundation

/// Local persistence for `NotificationSettingsState` and the "synced settings not yet confirmed by the
/// server" flag. A missing or unreadable blob falls back to the defaults.
struct NotificationSettingsPersistence {
    static let settingsKey = "dev.minepacu.stelliveeventnotifier.notificationSettings"
    // The key keeps its original name so a flag stored by an older build still loads.
    static let serverSyncDirtyKey = "dev.minepacu.stelliveeventnotifier.notificationGlobalRuleDirty"
    static let standard = NotificationSettingsPersistence(defaults: .standard)

    let defaults: UserDefaults

    func loadSettings() -> NotificationSettingsState {
        guard let data = defaults.data(forKey: Self.settingsKey),
              let settings = try? JSONDecoder().decode(NotificationSettingsState.self, from: data)
        else { return NotificationSettingsState() }
        return settings
    }

    func saveSettings(_ settings: NotificationSettingsState) {
        guard let data = try? JSONEncoder().encode(settings) else { return }
        defaults.set(data, forKey: Self.settingsKey)
    }

    func loadServerSyncDirty() -> Bool {
        defaults.bool(forKey: Self.serverSyncDirtyKey)
    }

    func saveServerSyncDirty(_ isDirty: Bool) {
        defaults.set(isDirty, forKey: Self.serverSyncDirtyKey)
    }
}

@MainActor
final class MockHubStore: ObservableObject {
    private static let calendarTimeZone = TimeZone(identifier: "Asia/Seoul") ?? .current
    private static let calendarDateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = calendarTimeZone
        formatter.locale = Locale(identifier: "ko_KR")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()
    private static let calendarTimeFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = calendarTimeZone
        formatter.locale = Locale(identifier: "ko_KR")
        formatter.dateFormat = "HH:mm"
        return formatter
    }()

    @Published var selectedFilter = "all"
    @Published var settings: NotificationSettingsState {
        didSet { settingsDidChange(from: oldValue) }
    }
    /// True while the server-synced settings (`NotificationServerSyncedSettings`) were changed locally
    /// and the server has not confirmed them yet. Persisted so it survives a relaunch.
    private(set) var isServerSyncDirty: Bool {
        didSet {
            if isServerSyncDirty != oldValue { settingsPersistence?.saveServerSyncDirty(isServerSyncDirty) }
        }
    }
    private let settingsPersistence: NotificationSettingsPersistence?
    private var isApplyingServerSettings = false

    let filters: [GenerationFilter] = [
        .init(id: "all", displayName: "전체", notificationDefaultEnabled: true),
        .init(id: "gen1", displayName: "1기생", notificationDefaultEnabled: true),
        .init(id: "gen2", displayName: "2기생", notificationDefaultEnabled: true),
        .init(id: "gen3", displayName: "3기생", notificationDefaultEnabled: true),
        .init(id: "gen4", displayName: "4기생", notificationDefaultEnabled: true),
        .init(id: "gamja", displayName: "감자", notificationDefaultEnabled: true),
        .init(id: "official", displayName: "기타", notificationDefaultEnabled: true)
    ]

    private(set) var members: [HubMember] = [
        .init(id: "ayatsuno-yuni", koreanName: "아야츠노 유니", englishName: "Ayatsuno Yuni", generationId: "gen1", generationName: "1기생", unitName: "Everys", catalogRole: .member, roleLabel: nil, isPerson: true, chzzkChannelId: "45e71a76e949e16a34764deb962f9d9f", youtubeHandle: "@ayatsunoyuni", isLive: true, notificationEnabled: true, realtimeEnabled: true, liveStartedAt: Date(timeIntervalSince1970: 1_780_390_800), liveCategory: "Just Chatting"),
        .init(id: "sakihane-huya", koreanName: "사키하네 후야", englishName: "Sakihane Huya", generationId: "gen1", generationName: "1기생", unitName: "Everys", catalogRole: .member, roleLabel: nil, isPerson: true, chzzkChannelId: "36ddb9bb4f17593b60f1b63cec86611d", youtubeHandle: "@Sakihanechannel", isLive: false, notificationEnabled: true, realtimeEnabled: false),
        .init(id: "shirayuki-hina", koreanName: "시라유키 히나", englishName: "Shirayuki Hina", generationId: "gen2", generationName: "2기생", unitName: "Universe", catalogRole: .member, roleLabel: nil, isPerson: true, chzzkChannelId: "b044e3a3b9259246bc92e863e7d3f3b8", youtubeHandle: "verify_required", isLive: false, notificationEnabled: true, realtimeEnabled: false),
        .init(id: "neneko-mashiro", koreanName: "네네코 마시로", englishName: "Neneko Mashiro", generationId: "gen2", generationName: "2기생", unitName: "Universe", catalogRole: .member, roleLabel: nil, isPerson: true, chzzkChannelId: "4515b179f86b67b4981e16190817c580", youtubeHandle: "verify_required", isLive: false, notificationEnabled: true, realtimeEnabled: false),
        .init(id: "akane-lize", koreanName: "아카네 리제", englishName: "Akane Lize", generationId: "gen2", generationName: "2기생", unitName: "Universe", catalogRole: .member, roleLabel: nil, isPerson: true, chzzkChannelId: "4325b1d5bbc321fad3042306646e2e50", youtubeHandle: "verify_required", isLive: false, notificationEnabled: true, realtimeEnabled: false),
        .init(id: "arahashi-tabi", koreanName: "아라하시 타비", englishName: "Arahashi Tabi", generationId: "gen2", generationName: "2기생", unitName: "Universe", catalogRole: .member, roleLabel: nil, isPerson: true, chzzkChannelId: "a6c4ddb09cdb160478996007bff35296", youtubeHandle: "verify_required", isLive: false, notificationEnabled: true, realtimeEnabled: false),
        .init(id: "tenko-shibuki", koreanName: "텐코 시부키", englishName: "Tenko Shibuki", generationId: "gen3", generationName: "3기생", unitName: "Cliche", catalogRole: .member, roleLabel: nil, isPerson: true, chzzkChannelId: "64d76089fba26b180d9c9e48a32600d9", youtubeHandle: nil, isLive: false, notificationEnabled: true, realtimeEnabled: false),
        .init(id: "aokumo-rin", koreanName: "아오쿠모 린", englishName: "Aokumo Rin", generationId: "gen3", generationName: "3기생", unitName: "Cliche", catalogRole: .member, roleLabel: nil, isPerson: true, chzzkChannelId: "516937b5f85cbf2249ce31b0ad046b0f", youtubeHandle: nil, isLive: false, notificationEnabled: true, realtimeEnabled: false),
        .init(id: "hanako-nana", koreanName: "하나코 나나", englishName: "Hanako Nana", generationId: "gen3", generationName: "3기생", unitName: "Cliche", catalogRole: .member, roleLabel: nil, isPerson: true, chzzkChannelId: "4d812b586ff63f8a2946e64fa860bbf5", youtubeHandle: nil, isLive: false, notificationEnabled: true, realtimeEnabled: false),
        .init(id: "yuzuha-riko", koreanName: "유즈하 리코", englishName: "Yuzuha Riko", generationId: "gen3", generationName: "3기생", unitName: "Cliche", catalogRole: .member, roleLabel: nil, isPerson: true, chzzkChannelId: "8fd39bb8de623317de90654718638b10", youtubeHandle: nil, isLive: false, notificationEnabled: true, realtimeEnabled: false),
        .init(id: "shizuki-toa", koreanName: "시즈키 토아", englishName: "Shizuki Toa", generationId: "gen4", generationName: "4기생", unitName: "ABYSS", catalogRole: .member, roleLabel: nil, isPerson: true, chzzkChannelId: nil, youtubeHandle: nil, isLive: false, notificationEnabled: true, realtimeEnabled: false),
        .init(id: "cogane-rang", koreanName: "코가네 랑", englishName: "Cogane Rang", generationId: "gen4", generationName: "4기생", unitName: "ABYSS", catalogRole: .member, roleLabel: nil, isPerson: true, chzzkChannelId: nil, youtubeHandle: nil, isLive: false, notificationEnabled: true, realtimeEnabled: false),
        .init(id: "hanayo-hiyori", koreanName: "하나요 히요리", englishName: "Hanayo Hiyori", generationId: "gen4", generationName: "4기생", unitName: "ABYSS", catalogRole: .member, roleLabel: nil, isPerson: true, chzzkChannelId: nil, youtubeHandle: nil, isLive: false, notificationEnabled: true, realtimeEnabled: false),
        .init(id: "tokino-mary", koreanName: "토키노 메리", englishName: "Tokino Mary", generationId: "gen4", generationName: "4기생", unitName: "ABYSS", catalogRole: .member, roleLabel: nil, isPerson: true, chzzkChannelId: nil, youtubeHandle: nil, isLive: false, notificationEnabled: true, realtimeEnabled: false),
        .init(id: "gangzi", koreanName: "강지", englishName: "Gangzi", generationId: "gamja", generationName: "감자", unitName: "감자", catalogRole: .representative, roleLabel: "스텔라이브 대표", isPerson: true, chzzkChannelId: "b5ed5db484d04faf4d150aedd362f34b", youtubeHandle: "@GANGZI1", isLive: false, notificationEnabled: true, realtimeEnabled: false),
        .init(id: "stellive-official", koreanName: "스텔라이브 공식", englishName: "Stellive Official", generationId: "official", generationName: "기타", unitName: "공식 채널", catalogRole: .officialChannel, roleLabel: "스텔라이브 공식 채널", isPerson: false, chzzkChannelId: nil, youtubeHandle: "@stellive_official", isLive: false, notificationEnabled: true, realtimeEnabled: true)
    ]
    /// `settingsPersistence` is nil by default so previews and tests stay in memory; the app passes
    /// `.standard`.
    init(settingsPersistence: NotificationSettingsPersistence? = nil) {
        self.settingsPersistence = settingsPersistence
        settings = settingsPersistence?.loadSettings() ?? NotificationSettingsState()
        isServerSyncDirty = settingsPersistence?.loadServerSyncDirty() ?? false
    }

    private func settingsDidChange(from oldValue: NotificationSettingsState) {
        guard settings != oldValue else { return }
        settingsPersistence?.saveSettings(settings)
        if !isApplyingServerSettings, settings.serverSyncedSettings != oldValue.serverSyncedSettings {
            isServerSyncDirty = true
        }
    }

    /// Adopts the server's rules and clears the dirty flag. Only values the server actually carries
    /// replace local ones: a missing global field keeps the local value, and the generation/member/
    /// platform/event-type maps are overlaid key by key (an old build may have left only a global rule).
    func adoptServerSettings(from preferences: [PreferenceResponse]) {
        isApplyingServerSettings = true
        defer { isApplyingServerSettings = false }
        for preference in preferences {
            switch preference.scope {
            case "global":
                settings.globalEnabled = preference.enabled
                if let serviceAnnouncementsEnabled = preference.serviceAnnouncementsEnabled {
                    settings.serviceAnnouncementsEnabled = serviceAnnouncementsEnabled
                }
                settings.tapAction = preference.tapAction == "open_platform" ? .openPlatform : .openApp
                settings.realtimeEnabled = preference.deliveryMode == "realtime_best_effort"
                if let quietHours = preference.quietHours {
                    settings.quietHours = QuietHoursState(
                        enabled: quietHours.enabled, start: quietHours.start, end: quietHours.end, timezone: quietHours.timezone
                    )
                }
                if let allowlist = preference.keywordsAllowlist {
                    settings.keywordFilters.allowlistText = allowlist.joined(separator: ", ")
                }
                if let blocklist = preference.keywordsBlocklist {
                    settings.keywordFilters.blocklistText = blocklist.joined(separator: ", ")
                }
                if let maxNotificationsPerMinute = preference.maxNotificationsPerMinute {
                    settings.rateLimit.maxNotificationsPerMinute = maxNotificationsPerMinute
                }
            case "generation":
                if let id = preference.generationId { settings.generationEnabled[id] = preference.enabled }
            case "member":
                if let id = preference.memberId { settings.memberEnabled[id] = preference.enabled }
            case "platform":
                if let platform = preference.source.flatMap(NotificationPlatform.init(rawValue:)) {
                    settings.platformEnabled[platform] = preference.enabled
                }
            case "event_type":
                if let eventType = preference.eventType.flatMap(NotificationEventType.init(rawValue:)) {
                    settings.eventTypeEnabled[eventType] = preference.enabled
                }
            default:
                break
            }
        }
        isServerSyncDirty = false
    }

    /// Clears the dirty flag once the server accepted `sent`, unless the user has changed the synced
    /// settings again since it was sent (that newer value is still unconfirmed).
    func confirmServerSyncedSettings(sent: NotificationServerSyncedSettings) {
        if settings.serverSyncedSettings == sent { isServerSyncDirty = false }
    }

    @Published var liveMemberPriorityIDs: [String] = []
    @Published private(set) var liveStatusSourceLabel = "앱 내 목업"
    @Published private(set) var liveStatusNotice: String?
    @Published private(set) var serverConnectionDebugLogs = ["bootstrap: 대기 중"]

    func applyBootstrap(_ response: BootstrapResponse) {
        mergeProfileImages(response.effectiveCatalog.members)
        liveStatusNotice = LiveStatusHealthPolicy.notice(health: response.liveStatusHealth, serverTime: response.serverTime)
        guard response.liveStatus.isEmpty == false else {
            liveStatusSourceLabel = LiveStatusHealthPolicy.sourceLabel(isLiveListEmpty: true, health: response.liveStatusHealth, serverTime: response.serverTime)
            recordServerConnectionDebugLog("bootstrap: \(liveStatusSourceLabel)")
            return
        }
        liveStatusSourceLabel = LiveStatusHealthPolicy.sourceLabel(isLiveListEmpty: false, health: response.liveStatusHealth, serverTime: response.serverTime)
        recordServerConnectionDebugLog("bootstrap: \(liveStatusSourceLabel) · \(response.liveStatus.count)개")
        let liveStatusByMemberID = Dictionary(uniqueKeysWithValues: response.liveStatus.map { ($0.memberId, $0) })
        members = members.map { member in
            guard let status = liveStatusByMemberID[member.id] else {
                var offlineMember = member
                offlineMember.isLive = false
                offlineMember.liveStartedAt = nil
                offlineMember.liveTitle = nil
                offlineMember.liveCategory = nil
                offlineMember.liveViewerCount = nil
                offlineMember.channelImageURL = nil
                offlineMember.livePlatformURL = nil
                offlineMember.liveLastCheckedAt = nil
                return offlineMember
            }

            var updatedMember = member
            let displayLive = status.isLive && status.sourceVerificationState == "verified"
            updatedMember.isLive = displayLive
            updatedMember.liveStartedAt = displayLive ? status.startedAt.flatMap(Self.parseInstant) : nil
            updatedMember.liveTitle = displayLive ? status.title : nil
            updatedMember.liveCategory = displayLive ? LiveStatusFormatter.liveCategoryText(status.liveCategory) : nil
            updatedMember.liveViewerCount = displayLive ? status.viewerCount : nil
            updatedMember.channelImageURL = status.channelImageUrl.flatMap(URL.init(string:))
            updatedMember.livePlatformURL = displayLive ? HubEventLinkPolicy.httpsURL(from: status.platformUrl) : nil
            updatedMember.liveLastCheckedAt = Self.parseInstant(status.lastCheckedAt)
            return updatedMember
        }
    }

    private func mergeProfileImages(_ serverMembers: [MemberResponse]) {
        let profileImageByMemberID = Dictionary(uniqueKeysWithValues: serverMembers.map { ($0.id, $0.profileImageUrl) })
        members = members.map { member in
            var updatedMember = member
            if let rawURL = profileImageByMemberID[member.id] ?? nil,
               let url = URL(string: rawURL),
               url.scheme == "https" {
                updatedMember.profileImageURL = url
            }
            return updatedMember
        }
    }

    func markBootstrapFailed() {
        liveStatusSourceLabel = "서버 연결 실패 · 앱 내 목업"
        liveStatusNotice = nil
        recordServerConnectionDebugLog("bootstrap: \(liveStatusSourceLabel)")
    }

    private func recordServerConnectionDebugLog(_ message: String) {
        serverConnectionDebugLogs.append(message)
        if serverConnectionDebugLogs.count > 8 {
            serverConnectionDebugLogs.removeFirst(serverConnectionDebugLogs.count - 8)
        }
    }

    private static func parseInstant(_ value: String) -> Date? {
        let fractionalFormatter = ISO8601DateFormatter()
        fractionalFormatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractionalFormatter.date(from: value) {
            return date
        }
        return ISO8601DateFormatter().date(from: value)
    }

    let hubEvents: [HubEvent] = [
        .init(
            id: "closing-official-goods",
            category: .onlineGoods,
            participationMode: .online,
            status: .closingSoon,
            title: "스텔라이브 공식 굿즈 예약 마감 임박",
            summary: "공식 굿즈 예약이 곧 마감됩니다.",
            memberId: nil,
            generationId: "official",
            sourceUrl: "https://example.com/hub/closing-official-goods",
            sourceLabel: "Stellive Official",
            sourceType: .official,
            announcedAt: Date(timeIntervalSince1970: 1_780_300_000),
            startsAt: nil,
            endsAt: Date(timeIntervalSince1970: 1_780_560_000),
            purchaseUrl: "https://example.com/hub/closing-official-goods/buy",
            ticketUrl: nil,
            venueName: nil,
            venueAddress: nil,
            notificationEligible: true,
            updatedAt: Date(timeIntervalSince1970: 1_780_400_000)
        ),
        .init(
            id: "open-gen3-goods",
            category: .onlineCollab,
            participationMode: .online,
            status: .open,
            title: "3기생 콜라보 굿즈 판매 중",
            summary: "3기생 콜라보 굿즈가 판매 중입니다.",
            memberId: nil,
            generationId: "gen3",
            sourceUrl: "https://example.com/hub/open-gen3-goods",
            sourceLabel: "Stellive Official Collab",
            sourceType: .officialCollab,
            announcedAt: Date(timeIntervalSince1970: 1_780_200_000),
            startsAt: Date(timeIntervalSince1970: 1_780_340_000),
            endsAt: Date(timeIntervalSince1970: 1_780_660_000),
            purchaseUrl: "https://example.com/hub/open-gen3-goods/buy",
            ticketUrl: nil,
            venueName: nil,
            venueAddress: nil,
            notificationEligible: true,
            updatedAt: Date(timeIntervalSince1970: 1_780_350_000)
        ),
        .init(
            id: "upcoming-offline-popup",
            category: .offlinePopup,
            participationMode: .offline,
            status: .upcoming,
            title: "오프라인 팝업 스토어 예정",
            summary: "오프라인 팝업 스토어가 곧 열립니다.",
            memberId: nil,
            generationId: "official",
            sourceUrl: "https://example.com/hub/upcoming-offline-popup",
            sourceLabel: "Stellive Official Collab",
            sourceType: .officialCollab,
            announcedAt: Date(timeIntervalSince1970: 1_780_100_000),
            startsAt: Date(timeIntervalSince1970: 1_780_720_000),
            endsAt: nil,
            purchaseUrl: nil,
            ticketUrl: nil,
            venueName: "서울 팝업 스토어",
            venueAddress: nil,
            goodsItems: [
                .init(
                    id: "mock-popup-goods-1",
                    name: "아크릴 스탠드",
                    groupLabel: "스탠드",
                    memberIds: ["ayatsuno-yuni", "sakihane-huya", "shirayuki-hina", "neneko-mashiro"],
                    priceKrw: 12_000,
                    salesChannel: .both,
                    purchaseLimit: 3,
                    limitNote: "재고 소진 시 판매 종료",
                    sortOrder: 0
                ),
                .init(
                    id: "mock-popup-goods-2",
                    name: "포토카드 세트",
                    groupLabel: "스탠드",
                    memberIds: ["akane-lize"],
                    priceNote: "현장 공지 예정",
                    salesChannel: .onsite,
                    sortOrder: 1
                ),
                .init(
                    id: "mock-popup-goods-3",
                    name: "구매 특전 엽서",
                    memberIds: [],
                    salesChannel: .onsite,
                    isBonus: true,
                    sortOrder: 2
                ),
            ],
            goodsListImages: (1...3).map { number in
                HubEventGoodsListImage(image: HubEventImage(
                    policyState: .officialRuntimeUrl,
                    url: "https://stellive.me/placeholder/md-list-0\(number).png",
                    sourceLabel: "스텔라이브 공식 공지",
                    sourceUrl: nil,
                    altText: "MD 리스트 \(number)"
                ))
            },
            notificationEligible: true,
            updatedAt: Date(timeIntervalSince1970: 1_780_120_000)
        ),
        .init(
            id: "star-trail-festival-2025",
            category: .offlineConcert,
            participationMode: .offline,
            status: .ended,
            title: "2025 THE FIRST STELLIVE FESTIVAL <STAR TRAIL>",
            summary: "스텔라이브 9명이 함께한 첫 번째 단체 콘서트.",
            memberId: nil,
            generationId: "official",
            sourceUrl: "https://stellive.me/news/7624",
            sourceLabel: "Stellive Official",
            sourceType: .official,
            announcedAt: ISO8601DateFormatter().date(from: "2025-10-02T20:07:00+09:00"),
            startsAt: ISO8601DateFormatter().date(from: "2025-12-20T18:00:00+09:00"),
            endsAt: nil,
            purchaseUrl: nil,
            ticketUrl: "https://ticket.melon.com/performance/index.htm?prodId=211981",
            venueName: "일산 킨텍스 제2전시관 9홀",
            venueAddress: nil,
            notificationEligible: true,
            updatedAt: ISO8601DateFormatter().date(from: "2025-12-20T18:00:00+09:00") ?? Date(timeIntervalSince1970: 0)
        ),
        .init(
            id: "akane-lize-ovt-solo-concert",
            category: .offlineConcert,
            participationMode: .offline,
            status: .ended,
            title: "AKANE LIZE : OVT. FIRST SOLO CONCERT",
            summary: "아카네 리제의 첫 단독 콘서트.",
            memberId: "akane-lize",
            generationId: "gen2",
            sourceUrl: "https://stellive.me/news/11721",
            sourceLabel: "Stellive Official",
            sourceType: .official,
            announcedAt: nil,
            startsAt: ISO8601DateFormatter().date(from: "2026-07-11T18:00:00+09:00"),
            endsAt: nil,
            purchaseUrl: nil,
            ticketUrl: "https://ticket.melon.com/performance/index.htm?prodId=213346",
            venueName: "고려대학교 화정체육관",
            venueAddress: nil,
            notificationEligible: true,
            updatedAt: ISO8601DateFormatter().date(from: "2026-07-11T18:00:00+09:00") ?? Date(timeIntervalSince1970: 0)
        ),
        .init(
            id: "sakihane-huya-3d-debut",
            category: .onlineCollab,
            participationMode: .online,
            status: .upcoming,
            title: "사키하네 후야 3D 데뷔",
            summary: "사키하네 후야의 3D 데뷔 방송입니다.",
            memberId: "sakihane-huya",
            generationId: "gen1",
            sourceUrl: "https://x.com/StelLive_kr/status/2098335807962800467",
            sourceLabel: "Stellive Official",
            sourceType: .official,
            announcedAt: ISO8601DateFormatter().date(from: "2026-09-11T18:00:00+09:00"),
            startsAt: ISO8601DateFormatter().date(from: "2026-09-18T18:00:00+09:00"),
            endsAt: nil,
            purchaseUrl: nil,
            ticketUrl: nil,
            venueName: "사키하네 후야 CHZZK 채널",
            venueAddress: nil,
            notificationEligible: true,
            updatedAt: ISO8601DateFormatter().date(from: "2026-09-11T18:00:00+09:00") ?? Date(timeIntervalSince1970: 0)
        )
    ]

    let history: [NotificationHistoryItem] = [
        .init(id: "h3", title: "마감 임박", body: "스텔라이브 공식 굿즈 예약 마감 임박", memberId: "hub-event:closing-official-goods", memberName: "굿즈/행사", eventType: "event_deadline_soon", deliveryMode: .standard, deliveryLatencyMs: nil),
        .init(id: "h1", title: "방송 시작", body: "아야츠노 유니 CHZZK 방송 시작", memberId: "ayatsuno-yuni", memberName: "아야츠노 유니", eventType: "chzzk_live_started", deliveryMode: .realtimeBestEffort, deliveryLatencyMs: 1800),
        .init(id: "h2", title: "공식 업로드", body: "스텔라이브 공식 YouTube 업로드", memberId: "stellive-official", memberName: "스텔라이브 공식", eventType: "official_youtube_upload", deliveryMode: .realtimeBestEffort, deliveryLatencyMs: 2400)
    ]

    var historyEventTypeFilters: [HistoryFilterOption] {
        let filters = uniqueHistoryFilters { item in
            .init(
                id: item.eventType,
                displayName: NotificationEventType(rawValue: item.eventType)?.displayName ?? item.title
            )
        }

        return [.init(id: "all", displayName: "전체")] + filters
    }

    var historyMemberFilters: [HistoryFilterOption] {
        let filters = uniqueHistoryFilters { item in
            .init(id: item.memberId, displayName: item.memberName)
        }

        return [.init(id: "all", displayName: "전체")] + filters
    }

    var filteredMembers: [HubMember] {
        members.filter { selectedFilter == "all" || $0.generationId == selectedFilter }
    }

    var liveMembers: [HubMember] {
        LiveMemberOrderingPolicy.orderedLiveMembers(members, priorityMemberIDs: liveMemberPriorityIDs)
    }

    var homeLiveMembers: [HubMember] {
        LiveMemberOrderingPolicy.homeLivePreview(members, priorityMemberIDs: liveMemberPriorityIDs)
    }

    var hasHomeLiveOverflow: Bool {
        LiveMemberOrderingPolicy.hasHomeLiveOverflow(members)
    }

    var recentHistoryPreview: [NotificationHistoryItem] {
        Array(history.prefix(3))
    }

    var closingSoonHubEvents: [HubEvent] {
        orderedHubEvents(hubEvents.filter { $0.status == .closingSoon })
    }

    var liveMemberCount: Int {
        members.filter(\.isLive).count
    }

    var chzzkLiveTargets: [HubMember] {
        LiveMemberOrderingPolicy.orderedChzzkTargets(members, priorityMemberIDs: liveMemberPriorityIDs)
    }

    func moveLiveMember(_ member: HubMember, offset: Int) {
        guard let fromIndex = chzzkLiveTargets.firstIndex(where: { $0.id == member.id }) else { return }
        moveLiveMember(fromIndex: fromIndex, toIndex: fromIndex + offset)
    }

    func moveLiveMember(fromOffsets: IndexSet, toOffset: Int) {
        guard let fromIndex = fromOffsets.first else { return }
        let adjustedToIndex = toOffset > fromIndex ? toOffset - 1 : toOffset
        moveLiveMember(fromIndex: fromIndex, toIndex: adjustedToIndex)
    }

    func moveLiveMember(fromIndex: Int, toIndex: Int) {
        liveMemberPriorityIDs = LiveMemberOrderingPolicy.movedPriorityIDs(
            current: liveMemberPriorityIDs,
            orderedMembers: chzzkLiveTargets,
            fromIndex: fromIndex,
            toIndex: toIndex
        )
    }

    var chzzkLiveTargetCount: Int {
        chzzkLiveTargets.count
    }

    var offlineChzzkTargetCount: Int {
        chzzkLiveTargets.filter { !$0.isLive }.count
    }

    var recentNotificationCount: Int {
        history.count
    }

    var realtimeHistoryCount: Int {
        history.filter { $0.deliveryMode == .realtimeBestEffort }.count
    }

    var averageHistoryLatencySummary: String {
        let latencies = history.compactMap(\.deliveryLatencyMs)
        guard !latencies.isEmpty else { return "-" }

        let averageMilliseconds = Double(latencies.reduce(0, +)) / Double(latencies.count)
        return String(format: "%.1f초", averageMilliseconds / 1000)
    }

    var deliveryModeSummary: String {
        settings.realtimeEnabled ? "실시간" : "표준"
    }

    var hubEventsSummary: HubEventsSummary {
        let sortedEvents = orderedHubEvents(hubEvents)

        return HubEventsSummary(
            openCount: hubEvents.filter { $0.status == .open }.count,
            upcomingCount: hubEvents.filter { $0.status == .upcoming }.count,
            closingSoonCount: hubEvents.filter { $0.status == .closingSoon }.count,
            preview: Array(sortedEvents.prefix(3))
        )
    }

    let songs: [SongCatalogItem] = [
        SongCatalogItem(
            id: "mock-song-1",
            youtubeVideoId: "mock-video-1",
            title: "별빛 항로",
            type: .original,
            publishedAt: ISO8601DateFormatter().date(from: "2026-06-21T12:00:00Z") ?? Date(timeIntervalSince1970: 0),
            members: [
                MusicMemberSummary(id: "akane-lize", nameKo: "아카네 리제", nameEn: "Akane Lize", role: "MAIN")
            ],
            youtubeUrl: "https://www.youtube.com/watch?v=mock-video-1",
            memberId: "akane-lize",
            memberName: "아카네 리제",
            generationId: "gen2",
            generationName: "2기생",
            sourceUrl: "https://www.youtube.com/watch?v=mock-video-1",
            thumbnail: nil
        ),
        SongCatalogItem(
            id: "mock-song-2",
            youtubeVideoId: "mock-video-2",
            title: "커버 모음",
            type: .cover,
            publishedAt: ISO8601DateFormatter().date(from: "2026-06-20T12:00:00Z") ?? Date(timeIntervalSince1970: 0),
            members: [
                MusicMemberSummary(id: "yuzuha-riko", nameKo: "유즈하 리코", nameEn: "Yuzuha Riko", role: "MAIN"),
                MusicMemberSummary(id: "neneko-mashiro", nameKo: "네네코 마시로", nameEn: "Neneko Mashiro", role: "COLLAB")
            ],
            youtubeUrl: "https://www.youtube.com/watch?v=mock-video-2",
            memberId: "yuzuha-riko",
            memberName: "유즈하 리코",
            generationId: "gen3",
            generationName: "3기생",
            sourceUrl: "https://www.youtube.com/watch?v=mock-video-2",
            thumbnail: nil
        )
    ]

    func songs(generationId: String? = nil, memberId: String? = nil, type: String? = nil, query: String? = nil) -> SongListResponse {
        let filtered = songs.filter { song in
            let generationMatches = generationId == nil || generationId == "all" || song.generationId == generationId
            let memberMatches = memberId == nil || memberId == "all" || song.memberId == memberId
            let typeMatches = type == nil || type == "all" || song.type.rawValue == type
            let queryText = query ?? ""
            let queryMatches = queryText.isEmpty || song.title.localizedCaseInsensitiveContains(queryText) || IOSSongPagePolicy.memberDisplayText(song).localizedCaseInsensitiveContains(queryText)
            return generationMatches && memberMatches && typeMatches && queryMatches
        }
        return SongListResponse(items: filtered, nextCursor: nil)
    }

    func songFacets(generationId: String? = nil, memberId: String? = nil, type: String? = nil, query: String? = nil) -> SongFacetsResponse {
        let filtered = songs(generationId: generationId, memberId: memberId, type: type, query: query).items
        return SongFacetsResponse(
            summary: SongFacetSummary(
                total: filtered.count,
                original: filtered.filter { $0.type == .original }.count,
                cover: filtered.filter { $0.type == .cover }.count
            ),
            generationFilters: IOSSongPagePolicy.generationFilters.map { filter in
                SongFilterCount(
                    id: filter.id,
                    label: filter.label,
                    generationId: filter.id == "all" ? nil : filter.id,
                    count: filter.id == "all" ? songs.count : songs.filter { $0.generationId == filter.id }.count
                )
            },
            memberFilters: [SongFilterCount(id: "all", label: "전체", generationId: nil, count: songs.count)],
            typeFilters: IOSSongPagePolicy.typeFilters.map { filter in
                SongFilterCount(
                    id: filter.id,
                    label: filter.label,
                    generationId: nil,
                    count: filter.id == "all" ? songs.count : songs.filter { $0.type.rawValue == filter.id }.count
                )
            }
        )
    }

    func orderedHubEvents(_ events: [HubEvent]) -> [HubEvent] {
        events.sorted { lhs, rhs in
            let lhsRank = Self.hubEventStatusRank(lhs.status)
            let rhsRank = Self.hubEventStatusRank(rhs.status)
            if lhsRank != rhsRank {
                return lhsRank < rhsRank
            }

            let lhsDate = lhs.endsAt ?? lhs.startsAt ?? lhs.updatedAt
            let rhsDate = rhs.endsAt ?? rhs.startsAt ?? rhs.updatedAt
            if lhsDate != rhsDate {
                return lhsDate < rhsDate
            }

            return lhs.id < rhs.id
        }
    }

    func hubEvents(for filter: String) -> [HubEvent] {
        let filtered = hubEvents.filter { HubEventFilterPolicy.matches($0, filterId: filter) }
        return orderedHubEvents(filtered)
    }

    func calendarDays(for filter: String) -> [HubCalendarDay] {
        let entries = hubEvents(for: filter)
            .map(calendarEntry(for:))
            .sorted(by: HubCalendarPolicy.areInDisplayOrder)
        let grouped = Dictionary(grouping: entries, by: \.displayDate)

        return grouped.keys.sorted().map { date in
            HubCalendarDay(date: date, entries: grouped[date] ?? [])
        }
    }

    func calendarWidgetSnapshot(limit: Int = 5) -> HubCalendarWidgetSnapshot {
        let now = Date()
        let entries = hubEvents(for: "all")
            .map(calendarEntry(for:))
            .filter { $0.status != .ended && $0.status != .cancelled }
            .sorted(by: HubCalendarPolicy.areInDisplayOrder)
            .prefix(max(1, min(limit, 10)))

        return HubCalendarWidgetSnapshot(
            generatedAt: now,
            timezone: "Asia/Seoul",
            entries: Array(entries),
            staleAfter: now.addingTimeInterval(6 * 60 * 60)
        )
    }

    private func calendarEntry(for event: HubEvent) -> HubCalendarEntry {
        let displayDate = Self.calendarDateFormatter.string(from: event.startsAt ?? event.endsAt ?? event.updatedAt)

        return HubCalendarEntry(
            id: "\(event.id):\(displayDate)",
            eventId: event.id,
            entryKind: .hubEvent,
            specialDayKind: nil,
            specialDayLabel: nil,
            title: event.title,
            category: event.category,
            tags: event.tags,
            status: event.status,
            participationMode: event.participationMode,
            generationId: event.generationId,
            memberId: event.memberId,
            startsAt: event.startsAt,
            endsAt: event.endsAt,
            displayDate: displayDate,
            displayTimeText: calendarTimeText(for: event),
            sourceLabel: event.sourceLabel,
            appDeepLink: "stellivehub://hub-events/\(event.id)",
            platformUrl: event.purchaseUrl ?? event.ticketUrl ?? event.sourceUrl
        )
    }

    private func calendarTimeText(for event: HubEvent) -> String {
        if let startsAt = event.startsAt {
            return "\(Self.calendarTimeFormatter.string(from: startsAt)) 시작"
        }
        if let endsAt = event.endsAt {
            return "\(Self.calendarTimeFormatter.string(from: endsAt)) 마감"
        }
        return "종일"
    }

    func member(for historyItem: NotificationHistoryItem) -> HubMember? {
        members.first { $0.id == historyItem.memberId }
    }

    func filteredHistory(eventTypeFilterId: String, memberFilterId: String) -> [NotificationHistoryItem] {
        history.filter { item in
            let matchesEventType = eventTypeFilterId == "all" || item.eventType == eventTypeFilterId
            let matchesMember = memberFilterId == "all" || item.memberId == memberFilterId
            return matchesEventType && matchesMember
        }
    }

    private func uniqueHistoryFilters(
        map: (NotificationHistoryItem) -> HistoryFilterOption
    ) -> [HistoryFilterOption] {
        var seen = Set<String>()

        return history.compactMap { item in
            let option = map(item)
            guard seen.insert(option.id).inserted else { return nil }
            return option
        }
    }

    private static func hubEventStatusRank(_ status: HubEventStatus) -> Int {
        switch status {
        case .closingSoon:
            return 0
        case .open:
            return 1
        case .upcoming:
            return 2
        case .announced:
            return 3
        case .cancelled:
            return 4
        case .ended:
            return 5
        }
    }
}

enum LiveMemberOrderingPolicy {
    private static let homePreviewLimit = 3

    static func orderedLiveMembers(_ members: [HubMember], priorityMemberIDs: [String]) -> [HubMember] {
        orderedMembers(
            members.filter { $0.catalogRole != .officialChannel && $0.isLive },
            priorityMemberIDs: priorityMemberIDs
        )
    }

    static func orderedChzzkTargets(_ members: [HubMember], priorityMemberIDs: [String]) -> [HubMember] {
        orderedMembers(
            members.filter { $0.catalogRole != .officialChannel && $0.chzzkChannelId != nil },
            priorityMemberIDs: priorityMemberIDs
        )
    }

    static func homeLivePreview(_ members: [HubMember], priorityMemberIDs: [String]) -> [HubMember] {
        Array(orderedLiveMembers(members, priorityMemberIDs: priorityMemberIDs).prefix(homePreviewLimit))
    }

    static func hasHomeLiveOverflow(_ members: [HubMember]) -> Bool {
        members.filter { $0.catalogRole != .officialChannel && $0.isLive }.count > homePreviewLimit
    }

    static func movedPriorityIDs(
        current priorityMemberIDs: [String],
        orderedMembers: [HubMember],
        memberID: String,
        offset: Int
    ) -> [String] {
        guard let fromIndex = orderedMembers.map(\.id).firstIndex(of: memberID) else { return priorityMemberIDs }
        return movedPriorityIDs(
            current: priorityMemberIDs,
            orderedMembers: orderedMembers,
            fromIndex: fromIndex,
            toIndex: fromIndex + offset
        )
    }

    static func movedPriorityIDs(
        current priorityMemberIDs: [String],
        orderedMembers: [HubMember],
        fromIndex: Int,
        toIndex: Int
    ) -> [String] {
        guard !orderedMembers.isEmpty else { return priorityMemberIDs }
        let visibleIDs = orderedMembers.map(\.id)
        let safeFromIndex = min(max(fromIndex, 0), visibleIDs.count - 1)
        let safeToIndex = min(max(toIndex, 0), visibleIDs.count - 1)
        guard safeFromIndex != safeToIndex else { return priorityMemberIDs }

        var reorderedVisibleIDs = visibleIDs
        let movedID = reorderedVisibleIDs.remove(at: safeFromIndex)
        reorderedVisibleIDs.insert(movedID, at: safeToIndex)

        let visibleIDSet = Set(visibleIDs)
        let hiddenIDs = priorityMemberIDs.filter { !visibleIDSet.contains($0) }
        return reorderedVisibleIDs + hiddenIDs
    }

    private static func orderedMembers(_ members: [HubMember], priorityMemberIDs: [String]) -> [HubMember] {
        guard !priorityMemberIDs.isEmpty else { return members }
        let fallbackOrder = Dictionary(uniqueKeysWithValues: members.enumerated().map { ($0.element.id, $0.offset) })
        let priorityOrder = Dictionary(uniqueKeysWithValues: priorityMemberIDs.enumerated().map { ($0.element, $0.offset) })
        return members.sorted {
            let lhsPriority = priorityOrder[$0.id] ?? Int.max
            let rhsPriority = priorityOrder[$1.id] ?? Int.max
            if lhsPriority != rhsPriority { return lhsPriority < rhsPriority }
            return (fallbackOrder[$0.id] ?? Int.max) < (fallbackOrder[$1.id] ?? Int.max)
        }
    }
}
