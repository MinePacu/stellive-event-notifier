import Foundation

private let builtInHubEventFilters: Set<String> = ["all", "goods", "album", "ticketing", "offline", "closing"]

struct MusicPageCollector {
    struct Result { let items: [SongCatalogItem]; let serverTime: String?; let complete: Bool }
    static let pageLimit = 100
    static let maxPages = 10
    static let maxItems = 1000

    static func collect(fetch: (String?, Int) async throws -> MusicListResponse) async throws -> Result {
        var cursor: String?
        var output: [SongCatalogItem] = []
        var seen = Set<String>()
        var serverTime: String?
        for _ in 0..<maxPages {
            let page = try await fetch(cursor, pageLimit)
            if serverTime == nil { serverTime = page.serverTime }
            for item in page.items {
                let key = item.youtubeVideoId.isEmpty ? item.id : item.youtubeVideoId
                if seen.insert(key).inserted {
                    output.append(item)
                }
            }
            guard let next = page.nextCursor, !next.isEmpty, output.count < maxItems else {
                return Result(
                    items: Array(output.prefix(maxItems)),
                    serverTime: serverTime,
                    complete: page.nextCursor?.isEmpty != false
                )
            }
            cursor = next
        }
        return Result(items: Array(output.prefix(maxItems)), serverTime: serverTime, complete: false)
    }
}

/// Outcome of one `ServerHubStore.updatePreferences` attempt. `conflict` and `staleUpdate` carry the
/// server's preferences re-fetched afterwards (nil when that fetch failed).
enum PreferenceSyncResult: Equatable {
    case synced
    /// No registered device id yet, so nothing can be sent.
    case skipped
    /// Network, rate-limit (429) or other non-conflict failure.
    case failed
    case conflict(server: PreferencesResponse?)
    case staleUpdate(server: PreferencesResponse?)
}

@MainActor
final class ServerHubStore: ObservableObject {
    private let api: HubAPIClient
    private let deviceIDStore: DeviceIDStore
    private let fallback: MockHubStore
    private let goodsChecklist: GoodsChecklistStore?
    @Published private(set) var serverHubEvents: [HubEvent] = []
    @Published private(set) var serverCalendarDays: [HubCalendarDay] = []
    @Published private(set) var serverSongs: [SongCatalogItem] = []
    @Published private(set) var songCatalogServerTime: String?
    @Published private(set) var hasAuthoritativeSongCatalog = false
    @Published private(set) var recentSongs: [SongCatalogItem] = []
    @Published private(set) var serverSongFacets: SongFacetsResponse?
    @Published private(set) var hubEventDetailCache: [String: HubEvent] = [:]
    @Published private(set) var songDetailCache: [String: SongCatalogItem] = [:]
    @Published private(set) var isRefreshingHubEvents = false
    @Published private(set) var isRefreshingCalendar = false
    @Published private(set) var hubEventsRefreshErrorMessage: String?
    @Published private(set) var isRefreshingSongs = false
    @Published private(set) var songRefreshErrorMessage: String?
    @Published private(set) var isRefreshingRecentSongs = false
    @Published private(set) var loadingHubEventDetailIds: Set<String> = []
    @Published private(set) var loadingSongDetailIds: Set<String> = []
    @Published private(set) var preferenceSyncErrorMessage: String?
    @Published private(set) var announcementsSummary: AnnouncementsSummaryResponse?
    @Published private(set) var serviceAnnouncements: [ServiceAnnouncement] = []
    @Published private(set) var announcementNextCursor: String?
    @Published private(set) var announcementDetailCache: [String: ServiceAnnouncement] = [:]
    @Published private(set) var announcementsErrorMessage: String?
    private(set) var calendarCachedRange: ClosedRange<Date>?
    private(set) var calendarLastModified: String?
    private(set) var calendarCachedAt: Date?
    private static let calendarCacheTTL: TimeInterval = 300
    private static let calendarChunkMonths = 6
    private static let preferenceSyncDebounce: Duration = .milliseconds(600)
    private let preferenceSyncSleep: @Sendable (Duration) async throws -> Void
    private var pendingPreferenceSettings: NotificationSettingsState?
    private var preferenceSendTask: Task<Void, Never>?
    private(set) var preferenceSyncTask: Task<Void, Never>?

    init(
        api: HubAPIClient,
        deviceIDStore: DeviceIDStore = DeviceIDStore(),
        fallback: MockHubStore,
        preferenceSyncSleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
        goodsChecklist: GoodsChecklistStore? = nil
    ) {
        self.api = api
        self.deviceIDStore = deviceIDStore
        self.fallback = fallback
        self.preferenceSyncSleep = preferenceSyncSleep
        self.goodsChecklist = goodsChecklist
    }

    func bootstrap() async -> MockHubStore {
        do {
            let response: BootstrapResponse
            do {
                response = try await api.bootstrap(deviceId: deviceIDStore.loadDeviceID())
                // Registration is idempotent and refreshes the server-side app version
                // for existing devices. Keep it best-effort so a registration outage
                // does not discard an otherwise usable bootstrap response.
                try? await registerDevice()
            } catch HubAPIError.deviceAuthFailed {
                // Stale stored credentials would otherwise fail every bootstrap before
                // registration runs: re-register first, then retry once.
                try await registerDevice()
                response = try await api.bootstrap(deviceId: deviceIDStore.loadDeviceID())
            }
            fallback.applyBootstrap(response)
            announcementsSummary = response.announcementsSummary
            try? HubCalendarWidgetStore.saveToSharedContainer(fallback.calendarWidgetSnapshot())
            return fallback
        } catch {
            fallback.markBootstrapFailed()
            return fallback
        }
    }

    private func registerDevice() async throws {
        let response: RegisterDeviceResponse
        do {
            response = try await requestRegistration()
        } catch HubAPIError.deviceAuthFailed {
            // Stored id/secret no longer match the server: start over as a new device.
            deviceIDStore.clearCredentials()
            response = try await requestRegistration()
        }
        deviceIDStore.saveDeviceID(response.deviceId)
        if let secret = response.deviceSecret {
            deviceIDStore.saveDeviceSecret(secret)
        }
    }

    private func requestRegistration() async throws -> RegisterDeviceResponse {
        try await api.registerDevice(
            RegisterDeviceRequest(
                deviceId: deviceIDStore.loadDeviceID(),
                platform: "ios",
                appVersion: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
                locale: Locale.current.identifier,
                timezone: TimeZone.current.identifier,
                installationId: nil
            )
        )
    }

    /// Coalesces rapid settings changes into a single server write of the latest state.
    func schedulePreferenceSync(_ settings: NotificationSettingsState) {
        pendingPreferenceSettings = settings
        preferenceSyncTask?.cancel()
        preferenceSyncTask = Task { [preferenceSyncSleep] in
            try? await preferenceSyncSleep(Self.preferenceSyncDebounce)
            guard !Task.isCancelled else { return }
            await self.sendPendingPreferenceSync()
        }
    }

    /// Sends any debounced settings immediately, e.g. before the app is suspended.
    func flushPendingPreferenceSync() async {
        preferenceSyncTask?.cancel()
        preferenceSyncTask = nil
        await sendPendingPreferenceSync()
    }

    private func sendPendingPreferenceSync() async {
        guard let settings = pendingPreferenceSettings else { return }
        pendingPreferenceSettings = nil
        // Unstructured and chained so a newer schedule never cancels an in-flight write
        // and writes stay ordered.
        let previous = preferenceSendTask
        let task = Task {
            await previous?.value
            await self.syncPreferences(settings)
        }
        preferenceSendTask = task
        await task.value
    }

    /// Sends `settings` and reconciles the local dirty flag with the outcome: success confirms the
    /// sent settings; a conflict or stale update adopts the server's rules (only if the user
    /// has not changed them again meanwhile). Failures keep the local values and the dirty flag.
    private func syncPreferences(_ settings: NotificationSettingsState) async {
        let sent = settings.serverSyncedSettings
        switch await updatePreferences(settings) {
        case .synced:
            fallback.confirmServerSyncedSettings(sent: sent)
        case .conflict(let server?), .staleUpdate(let server?):
            if fallback.settings.serverSyncedSettings == sent {
                fallback.adoptServerSettings(from: server.preferences)
            }
        case .conflict(nil), .staleUpdate(nil), .skipped, .failed:
            break
        }
    }

    /// Call once per launch after the device is registered. Pushes unconfirmed local values;
    /// otherwise adopts the server's rules, or pushes the local ones when the server holds no detailed
    /// rules yet. Offline or without a device id the local values stay.
    func reconcileNotificationSettingsOnLaunch() async {
        guard let deviceId = deviceIDStore.loadDeviceID() else { return }
        if fallback.isServerSyncDirty {
            pendingPreferenceSettings = fallback.settings
            await flushPendingPreferenceSync()
            return
        }
        guard let response = try? await api.preferences(deviceId: deviceId),
              !fallback.isServerSyncDirty
        else { return }
        // Only a global rule (or nothing) means an older build or a new device: the detailed local
        // settings were never uploaded, so push them instead of adopting the server's defaults.
        if !response.preferences.contains(where: { Self.detailedPreferenceScopes.contains($0.scope) }) {
            // Preserve existing global opt-outs while adding previously local detailed settings.
            fallback.adoptServerSettings(from: response.preferences)
            pendingPreferenceSettings = fallback.settings
            await flushPendingPreferenceSync()
            return
        }
        fallback.adoptServerSettings(from: response.preferences)
    }

    @discardableResult
    func updatePreferences(_ settings: NotificationSettingsState) async -> PreferenceSyncResult {
        guard let deviceId = deviceIDStore.loadDeviceID() else { return .skipped }
        preferenceSyncErrorMessage = nil
        do {
            var current = try await api.preferences(deviceId: deviceId)
            let clientUpdatedAt = ISO8601DateFormatter().string(from: Date())
            for attempt in 0..<2 {
                do {
                    _ = try await api.updatePreferences(
                        preferenceUpdateRequest(deviceId: deviceId, settings: settings, current: current, clientUpdatedAt: clientUpdatedAt)
                    )
                    return .synced
                } catch HubAPIError.httpStatus(409) where attempt == 0 {
                    current = try await api.preferences(deviceId: deviceId)
                } catch HubAPIError.httpStatus(409) {
                    preferenceSyncErrorMessage = "설정 동기화가 충돌했습니다. 다시 시도해 주세요."
                    return .conflict(server: try? await api.preferences(deviceId: deviceId))
                } catch HubAPIError.preferenceStaleUpdate {
                    return .staleUpdate(server: try? await api.preferences(deviceId: deviceId))
                }
            }
        } catch {
            // Local settings remain usable while the next change retries server synchronization.
        }
        return .failed
    }

    /// Scopes whose rules the app generates from local settings; the server's rules for any other
    /// scope (e.g. combination scopes) are sent back untouched.
    private static let clientOwnedPreferenceScopes: Set<String> = ["global", "generation", "member", "platform", "event_type"]

    private static let detailedPreferenceScopes: Set<String> = ["generation", "member", "platform", "event_type"]

    /// Comma-separated keyword text as a trimmed term list, nil when it has no terms.
    static func keywordTerms(_ text: String) -> [String]? {
        let terms = text.split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        return terms.isEmpty ? nil : terms
    }

    func preferenceUpdateRequest(
        deviceId: String,
        settings: NotificationSettingsState,
        current: PreferencesResponse,
        clientUpdatedAt: String
    ) -> UpdatePreferencesRequest {
        let updatedAt = ISO8601DateFormatter().string(from: Date())
        let preserved = current.preferences.filter { !Self.clientOwnedPreferenceScopes.contains($0.scope) }
        // Scoped rules override the global tapAction/deliveryMode while resolving, so they must repeat them.
        let tapAction = settings.tapAction == .openApp ? "open_app" : "open_platform"
        let deliveryMode = settings.realtimeEnabled ? "realtime_best_effort" : "standard"
        func rule(
            _ scope: String,
            generationId: String? = nil,
            memberId: String? = nil,
            source: String? = nil,
            eventType: String? = nil,
            enabled: Bool
        ) -> PreferenceResponse {
            PreferenceResponse(
                deviceId: deviceId,
                scope: scope,
                generationId: generationId,
                memberId: memberId,
                source: source,
                eventType: eventType,
                enabled: enabled,
                explicitOverride: true,
                tapAction: tapAction,
                deliveryMode: deliveryMode,
                realtimePreference: nil,
                quietHours: nil,
                keywordsAllowlist: nil,
                keywordsBlocklist: nil,
                maxNotificationsPerMinute: nil,
                serviceAnnouncementsEnabled: nil,
                updatedAt: updatedAt
            )
        }
        // Built step by step with explicit types: one chained expression timed out the CI type checker.
        var unsorted: [PreferenceResponse] = []
        unsorted += settings.generationEnabled.map { rule("generation", generationId: $0.key, enabled: $0.value) }
        unsorted += settings.memberEnabled.map { rule("member", memberId: $0.key, enabled: $0.value) }
        unsorted += settings.platformEnabled.map { rule("platform", source: $0.key.rawValue, enabled: $0.value) }
        unsorted += settings.eventTypeEnabled.map { rule("event_type", eventType: $0.key.rawValue, enabled: $0.value) }
        func sortKey(_ rule: PreferenceResponse) -> String {
            let target: String = rule.generationId ?? rule.memberId ?? rule.source ?? rule.eventType ?? ""
            return rule.scope + "\u{0}" + target
        }
        let scoped: [PreferenceResponse] = unsorted.sorted { sortKey($0) < sortKey($1) }
        let global = PreferenceResponse(
            deviceId: deviceId,
            scope: "global",
            generationId: nil,
            memberId: nil,
            source: nil,
            eventType: nil,
            enabled: settings.globalEnabled,
            explicitOverride: true,
            tapAction: tapAction,
            deliveryMode: deliveryMode,
            realtimePreference: nil,
            quietHours: PreferenceQuietHoursResponse(
                enabled: settings.quietHours.enabled,
                start: settings.quietHours.start,
                end: settings.quietHours.end,
                timezone: settings.quietHours.timezone
            ),
            keywordsAllowlist: Self.keywordTerms(settings.keywordFilters.allowlistText),
            keywordsBlocklist: Self.keywordTerms(settings.keywordFilters.blocklistText),
            maxNotificationsPerMinute: settings.rateLimit.maxNotificationsPerMinute,
            serviceAnnouncementsEnabled: settings.serviceAnnouncementsEnabled,
            updatedAt: updatedAt
        )
        return UpdatePreferencesRequest(
            deviceId: deviceId,
            preferences: preserved + scoped + [global],
            expectedRevision: current.revision,
            clientUpdatedAt: clientUpdatedAt
        )
    }

    func refreshHubEvents(filter: String = "all", from: Date? = nil, to: Date? = nil) async {
        isRefreshingHubEvents = true
        hubEventsRefreshErrorMessage = nil
        defer { isRefreshingHubEvents = false }
        let formatter = Self.calendarDateFormatter
        do {
            let generationId = builtInHubEventFilters.contains(filter) ? nil : filter
            let response = try await api.hubEvents(
                generationId: generationId,
                from: from.map { formatter.string(from: $0) },
                to: to.map { formatter.string(from: $0) },
                limit: 100
            )
            let events = response.items.map { $0.toHubEvent() }
            serverHubEvents = events
            for event in events {
                hubEventDetailCache[event.id] = event
            }
        } catch {
            // A superseded refresh (rapid filter taps) is not a failure; stay silent.
            if Self.isCancellation(error) { return }
            hubEventsRefreshErrorMessage = Self.hubEventsRefreshFailureMessage
            if serverHubEvents.isEmpty {
                serverHubEvents = fallback.hubEvents(for: filter)
            }
        }
    }

    func clearHubEventsRefreshError() {
        hubEventsRefreshErrorMessage = nil
    }

    private static let hubEventsRefreshFailureMessage = "굿즈/행사를 새로고침하지 못했습니다. 기존 목록을 유지합니다."

    private static func isCancellation(_ error: Error) -> Bool {
        error is CancellationError || (error as? URLError)?.code == .cancelled
    }

    func refreshCalendar(from: Date, to: Date, timezone: TimeZone = .current) async {
        await fetchAndMergeCalendar(range: from...to, timezone: timezone, ifModifiedSince: nil, reportsFailure: true)
    }

    /// Ensures calendar data for `month` is loaded and reasonably fresh, fetching only
    /// when the cache is missing that month or has gone stale (TTL-based conditional
    /// revalidation), so month navigation doesn't require a full re-fetch of everything.
    func ensureCalendarLoaded(
        covering month: Date,
        timezone: TimeZone = TimeZone(identifier: "Asia/Seoul") ?? .current
    ) async {
        if let cachedRange = calendarCachedRange, cachedRange.contains(month) {
            let age = Date().timeIntervalSince(calendarCachedAt ?? .distantPast)
            guard age >= Self.calendarCacheTTL else { return }
            await fetchAndMergeCalendar(
                range: cachedRange,
                timezone: timezone,
                ifModifiedSince: calendarLastModified,
                reportsFailure: false
            )
            return
        }

        var utilityCalendar = Calendar(identifier: .gregorian)
        utilityCalendar.timeZone = timezone
        let chunkLower = utilityCalendar.date(byAdding: .month, value: -Self.calendarChunkMonths, to: month) ?? month
        let chunkUpper = utilityCalendar.date(byAdding: .month, value: Self.calendarChunkMonths, to: month) ?? month
        let lowerBound = calendarCachedRange.map { min($0.lowerBound, chunkLower) } ?? chunkLower
        let upperBound = calendarCachedRange.map { max($0.upperBound, chunkUpper) } ?? chunkUpper
        await fetchAndMergeCalendar(
            range: lowerBound...upperBound,
            timezone: timezone,
            ifModifiedSince: nil,
            reportsFailure: false
        )
    }

    /// `reportsFailure` is false for background window fetches triggered by month navigation, so an
    /// unreachable server doesn't re-raise the refresh alert on every month change; the cached/fallback
    /// calendar simply stays as is.
    private func fetchAndMergeCalendar(
        range: ClosedRange<Date>,
        timezone: TimeZone,
        ifModifiedSince: String?,
        reportsFailure: Bool
    ) async {
        isRefreshingCalendar = true
        defer { isRefreshingCalendar = false }
        let formatter = Self.calendarDateFormatter
        do {
            let result = try await api.hubEventsCalendar(
                from: formatter.string(from: range.lowerBound),
                to: formatter.string(from: range.upperBound),
                timezone: timezone.identifier,
                ifModifiedSince: ifModifiedSince
            )
            switch result {
            case .notModified:
                calendarCachedAt = Date()
            case let .fresh(response, lastModified):
                mergeCalendarDays(response.days, coveringRange: range)
                calendarCachedRange = range
                calendarLastModified = lastModified
                calendarCachedAt = Date()
                let missingEventIDs = Set(
                    response.days
                        .flatMap(\.entries)
                        .filter { $0.entryKind == .hubEvent && cachedHubEvent(id: $0.eventId) == nil }
                        .map(\.eventId)
                )
                for eventID in missingEventIDs.sorted() {
                    _ = await loadHubEventDetail(id: eventID)
                }
            }
        } catch {
            if Self.isCancellation(error) { return }
            if reportsFailure {
                hubEventsRefreshErrorMessage = Self.hubEventsRefreshFailureMessage
            }
            if serverCalendarDays.isEmpty {
                serverCalendarDays = fallback.calendarDays(for: "all")
            }
        }
    }

    /// Merges freshly-fetched days into `serverCalendarDays`, keeping any existing days
    /// whose date falls outside `range` untouched and replacing/adding days inside it.
    private func mergeCalendarDays(_ newDays: [HubCalendarDay], coveringRange range: ClosedRange<Date>) {
        let formatter = Self.calendarDateFormatter
        var byDateKey = Dictionary(uniqueKeysWithValues: serverCalendarDays.map { ($0.date, $0) })
        byDateKey = byDateKey.filter { dateKey, _ in
            guard let date = formatter.date(from: dateKey) else { return true }
            return !range.contains(date)
        }
        for day in newDays {
            byDateKey[day.date] = day
        }
        serverCalendarDays = byDateKey.values.sorted { $0.date < $1.date }
    }

    func refreshSongs(
        generationId: String? = nil,
        memberId: String? = nil,
        type: String? = nil,
        query: String? = nil,
        cursor: String? = nil,
        force: Bool = false
    ) async {
        guard !isRefreshingSongs else { return }
        guard force || serverSongs.isEmpty else { return }
        isRefreshingSongs = true
        songRefreshErrorMessage = nil
        defer { isRefreshingSongs = false }
        do {
            let normalizedType = type == "all" ? nil : type
            let result = try await MusicPageCollector.collect { pageCursor, pageLimit in
                if let memberId, !memberId.isEmpty, memberId != "all" {
                    return try await api.memberMusic(
                        memberId: memberId,
                        type: normalizedType,
                        cursor: pageCursor,
                        limit: pageLimit,
                        refresh: force
                    )
                }
                return try await api.music(
                    type: normalizedType,
                    cursor: pageCursor,
                    limit: pageLimit,
                    refresh: force
                )
            }
            if serverSongs != result.items { serverSongs = result.items }
            if songCatalogServerTime != result.serverTime { songCatalogServerTime = result.serverTime }
            if hasAuthoritativeSongCatalog != result.complete { hasAuthoritativeSongCatalog = result.complete }
        } catch {
            songRefreshErrorMessage = "노래 목록을 새로고침하지 못했습니다. 기존 목록을 유지합니다."
        }
    }

    func clearSongRefreshError() {
        songRefreshErrorMessage = nil
    }

    func refreshRecentSongs(limit: Int = 5) async {
        isRefreshingRecentSongs = true
        defer { isRefreshingRecentSongs = false }
        do {
            let result = try await MusicPageCollector.collect { pageCursor, pageLimit in
                try await api.music(type: nil, cursor: pageCursor, limit: pageLimit, sort: "publishedAt_desc")
            }
            if serverSongs != result.items { serverSongs = result.items }
            if songCatalogServerTime != result.serverTime { songCatalogServerTime = result.serverTime }
            if hasAuthoritativeSongCatalog != result.complete { hasAuthoritativeSongCatalog = result.complete }
            let refreshedRecentSongs = IOSSongPagePolicy.recentSongs(result.items, limit: limit)
            if recentSongs != refreshedRecentSongs { recentSongs = refreshedRecentSongs }
        } catch {
            recentSongs = IOSSongPagePolicy.recentSongs(
                serverSongs.isEmpty ? fallback.songs().items : serverSongs,
                limit: limit
            )
        }
    }

    func refreshSongFacets(
        generationId: String? = nil,
        memberId: String? = nil,
        type: String? = nil,
        query: String? = nil
    ) async {
        do {
            serverSongFacets = try await api.songFacets(generationId: generationId, memberId: memberId, type: type, q: query)
        } catch {
            if serverSongFacets == nil {
                serverSongFacets = fallback.songFacets(generationId: generationId, memberId: memberId, type: type, query: query)
            }
        }
    }

    func loadHubEventDetail(id: String) async -> HubEvent? {
        loadingHubEventDetailIds.insert(id)
        defer { loadingHubEventDetailIds.remove(id) }
        do {
            let event = try await api.hubEvent(id: id).toHubEvent()
            hubEventDetailCache[id] = event
            // Only a successful (HTTP 2xx, decoded) detail fetch is authoritative enough to prune the local checklist.
            goodsChecklist?.prune(eventId: event.id, freshItems: event.goodsItems)
            return event
        } catch HubAPIError.httpStatus(404) {
            return nil
        } catch {
            return hubEventDetailCache[id]
        }
    }

    func refreshAnnouncements(reset: Bool) async {
        announcementsErrorMessage = nil
        do {
            let response = try await api.announcements(cursor: reset ? nil : announcementNextCursor)
            serviceAnnouncements = reset ? response.items : Array(Dictionary(uniqueKeysWithValues: (serviceAnnouncements + response.items).map { ($0.id, $0) }).values)
            serviceAnnouncements.sort { $0.publishedAt > $1.publishedAt }
            announcementNextCursor = response.nextCursor
            response.items.forEach { announcementDetailCache[$0.id] = $0 }
        } catch {
            announcementsErrorMessage = "공지사항을 새로고침하지 못했습니다. 기존 목록을 유지합니다."
        }
    }

    func clearAnnouncementsError() {
        announcementsErrorMessage = nil
    }

    func loadAnnouncementDetail(id: String) async -> ServiceAnnouncement? {
        do {
            let announcement = try await api.announcement(id: id)
            announcementDetailCache[id] = announcement
            if !serviceAnnouncements.contains(where: { $0.id == id }) { serviceAnnouncements.append(announcement) }
            return announcement
        } catch { return announcementDetailCache[id] }
    }

    func cachedAnnouncement(id: String) -> ServiceAnnouncement? {
        announcementDetailCache[id] ?? serviceAnnouncements.first(where: { $0.id == id }) ?? announcementsSummary?.pinned.flatMap { $0.id == id ? $0 : nil }
    }

    func loadSongDetail(id: String, fallback: SongCatalogItem) async -> SongCatalogItem {
        loadingSongDetailIds.insert(id)
        defer { loadingSongDetailIds.remove(id) }
        do {
            let detail = try await api.musicDetail(id: id)
            songDetailCache[id] = detail
            return detail
        } catch {
            return songDetailCache[id] ?? fallback
        }
    }

    func cachedSongDetail(id: String) -> SongCatalogItem? {
        songDetailCache[id]
    }

    func isLoadingSongDetail(id: String) -> Bool {
        loadingSongDetailIds.contains(id)
    }

    func hubEvents(for filter: String) -> [HubEvent] {
        let events = serverHubEvents.isEmpty ? fallback.hubEvents(for: filter) : filteredServerHubEvents(for: filter)
        return events
    }

    func calendarDays(for filter: String) -> [HubCalendarDay] {
        let days = serverCalendarDays.isEmpty ? fallback.calendarDays(for: filter) : serverCalendarDays
        guard filter != "all" else { return days }
        return days.compactMap { day in
            let entries = day.entries.filter { entry in
                HubEventFilterPolicy.matches(calendarEntry: entry, filterId: filter)
            }
            return entries.isEmpty ? nil : HubCalendarDay(date: day.date, entries: entries)
        }
    }

    func cachedHubEvent(id: String) -> HubEvent? {
        hubEventDetailCache[id] ?? serverHubEvents.first(where: { $0.id == id })
    }

    func isLoadingHubEventDetail(id: String) -> Bool {
        loadingHubEventDetailIds.contains(id)
    }

    func songs(generationId: String? = nil, memberId: String? = nil, type: String? = nil, query: String? = nil) -> SongListResponse {
        let source = serverSongs.isEmpty ? fallback.songs(generationId: generationId, memberId: memberId, type: type, query: query).items : serverSongs
        let memberGenerationById = Dictionary(uniqueKeysWithValues: fallback.members.map { ($0.id, $0.generationId) })
        let filtered = source.filter { song in
            let generationMatches = generationId == nil || generationId == "all" || IOSSongPagePolicy.matchesGeneration(song, selectedGenerationId: generationId ?? "all", memberGenerationById: memberGenerationById)
            let memberMatches = IOSSongPagePolicy.matchesMember(song, selectedMemberId: memberId ?? "all")
            let typeMatches = type == nil || type == "all" || song.type.rawValue == type
            let queryText = query ?? ""
            let queryMatches = queryText.isEmpty || song.title.localizedCaseInsensitiveContains(queryText) || IOSSongPagePolicy.memberDisplayText(song).localizedCaseInsensitiveContains(queryText)
            return generationMatches && memberMatches && typeMatches && queryMatches
        }
        return SongListResponse(items: filtered, nextCursor: nil)
    }

    var songCatalogItems: [SongCatalogItem] {
        serverSongs.isEmpty ? fallback.songs().items : serverSongs
    }

    func songFacets(generationId: String? = nil, memberId: String? = nil, type: String? = nil, query: String? = nil) -> SongFacetsResponse {
        serverSongFacets ?? fallback.songFacets(generationId: generationId, memberId: memberId, type: type, query: query)
    }

    private func filteredServerHubEvents(for filter: String) -> [HubEvent] {
        serverHubEvents.filter { HubEventFilterPolicy.matches($0, filterId: filter) }
    }

    private static let calendarDateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()
}

private extension HubEventResponse {
    func toHubEvent() -> HubEvent {
        HubEvent(
            id: id,
            category: category,
            tags: Set(tags.compactMap(HubEventTag.init(rawValue:))),
            participationMode: participationMode,
            status: status,
            title: title,
            summary: summary,
            memberId: memberId,
            generationId: generationId,
            sourceUrl: sourceUrl,
            sourceLabel: sourceLabel,
            sourceType: sourceType,
            scheduleMode: scheduleMode ?? .singleWindow,
            scheduleItems: (scheduleItems ?? []).compactMap { item in
                guard let startsAt = Self.parseScheduleDate(item.startsAt) else { return nil }
                let title = item.title?.trimmingCharacters(in: .whitespacesAndNewlines)
                let description = item.description?.trimmingCharacters(in: .whitespacesAndNewlines)
                return HubEventScheduleItem(
                    id: item.id,
                    kind: item.kind,
                    title: title?.isEmpty == false ? title : nil,
                    label: item.label,
                    description: description?.isEmpty == false ? description : nil,
                    startsAt: startsAt,
                    endsAt: item.endsAt.flatMap(Self.parseScheduleDate),
                    timePrecision: item.timePrecision,
                    timezone: item.timezone,
                    actionUrl: item.actionUrl,
                    sourceUrl: item.sourceUrl,
                    sourceLabel: item.sourceLabel,
                    links: (item.links ?? []).enumerated().map { index, link in
                        HubEventLink(
                            id: link.id ?? "schedule:\(item.id):link:\(index)",
                            kind: link.kind,
                            label: link.label,
                            url: link.url,
                            sortOrder: link.sortOrder,
                            createdAt: link.createdAt.flatMap(Self.parseDate),
                            updatedAt: link.updatedAt.flatMap(Self.parseDate)
                        )
                    },
                    notificationEligible: item.notificationEligible,
                    isPrimary: item.isPrimary,
                    sortOrder: item.sortOrder,
                    cancelledAt: item.cancelledAt.flatMap(Self.parseDate),
                    createdAt: item.createdAt.flatMap(Self.parseDate)
                )
            }.sorted { left, right in
                left.startsAt == right.startsAt ? left.sortOrder < right.sortOrder : left.startsAt < right.startsAt
            },
            links: (links ?? []).enumerated().map { index, link in
                HubEventLink(
                    id: link.id ?? "event:\(id):link:\(index)",
                    kind: link.kind,
                    label: link.label,
                    url: link.url,
                    sortOrder: link.sortOrder,
                    createdAt: link.createdAt.flatMap(Self.parseDate),
                    updatedAt: link.updatedAt.flatMap(Self.parseDate)
                )
            },
            announcedAt: announcedAt.flatMap(Self.parseDate),
            startsAt: startsAt.flatMap(Self.parseDate),
            endsAt: endsAt.flatMap(Self.parseDate),
            purchaseUrl: purchaseUrl,
            ticketUrl: ticketUrl,
            venueName: venueName,
            venueAddress: venueAddress,
            image: image,
            goodsItems: HubEventGoodsPolicy.sorted((goodsItems?.items ?? []).map { $0.toDomain() }),
            goodsCount: goodsCount.flatMap { $0 > 0 ? $0 : nil },
            goodsListImages: HubEventGoodsGalleryPolicy.domainImages(from: goodsListImages),
            goodsListLayout: goodsListLayout?.layout ?? .split,
            notificationEligible: notificationEligible,
            updatedAt: Self.parseDate(updatedAt) ?? Date(timeIntervalSince1970: 0)
        )
    }

    static func parseDate(_ value: String) -> Date? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractional.date(from: value) {
            return date
        }
        return ISO8601DateFormatter().date(from: value)
    }

    static func parseScheduleDate(_ value: String) -> Date? {
        if let date = parseDate(value) { return date }
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.date(from: value)
    }
}
