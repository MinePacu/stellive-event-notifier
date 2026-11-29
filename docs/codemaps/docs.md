# Documentation CODEMAP

Read this file only for documentation, plans, or mockup work or when changed files are under `docs/**` or `mockups/**`.

Do not read this file for merge-only work unless a conflict or failed check directly references documentation or mockup files.

Archived and historical documents, including `docs/superpowers/**` and `docs/handoff/archive/**`, are not active context and must not be read by default.

## Recent Mobile Song Page And Discovery Planning

- `docs/superpowers/plans/2026-06-25-mobile-song-page-status-recent-cover-discovery-design-plan.md` - Feature design for Android song page UI fixes, compact server status, home recent covers, and hourly music channel discovery.
- `docs/superpowers/plans/2026-06-25-mobile-song-page-status-recent-cover-discovery-code-design-application-plan.md` - Code design/application plan with token-minimized investigation and focused test scope for the same work.

## Android Shared UI Chrome Planning

- `docs/superpowers/plans/2026-06-25-android-shared-ui-chrome-card-filter-design-plan.md` - Android root-screen header removal, shared card surfaces, fixed filter strip, song search navigation, and scroll-title behavior design.
- `docs/superpowers/plans/2026-06-25-android-shared-ui-chrome-card-filter-code-design-application-plan.md` - Serena-first implementation plan with focused changed-code tests and token-minimized investigation rules.


## Documentation

- `docs/AI_HANDOFF.md` - Current project handoff notes, implementation state, verification history, and next-step context.
- `docs/API_FIRST_LIGHTWEIGHT_PLAN.md` - Lightweight API-first architecture plan for server-mediated notification delivery.
- `docs/API_IMPLEMENTATION_PLAN.md` - Backend implementation plan for official API ingestion, normalization, dedupe, preferences, and push fan-out.
- `docs/API_SETUP.md` - Backend API setup, environment variables, and local operation notes.
- `docs/API_SETUP_KO.md` - Korean setup guide for backend API configuration.
- `docs/ARCHITECTURE.md` - High-level architecture boundaries for mobile apps, backend, storage, external APIs, and push delivery.
- `docs/CHZZK_LIVE_API_STATUS.md` - CHZZK live API verification state and current integration constraints.
- `docs/CHZZK_LIVE_STATUS_REFRESH_DESIGN.md` - Design for refreshing and caching CHZZK live status.
- `docs/FCM_TOPIC_AUDIT_DESIGN.md` - Design (not implemented) for FCM topic send and subscription audit records, retention, and admin lookup.
- `docs/FIREBASE_FCM_BOUNDARY_DESIGN.md` - Boundary design for Firebase Cloud Messaging ownership and safety rules.
- `docs/FIREBASE_FCM_CODE_DESIGN.md` - Implementation design for FCM client, payloads, push sender, and tests.
- `docs/HUB_EVENTS_LIST_DATE_NAVIGATION_DESIGN.md` - Design notes for hub event list date navigation.
- `docs/HUB_EVENTS_READ_API_DESIGN.md` - Public hub event read API design and DTO behavior.
- `docs/HUB_EVENT_ANNIVERSARY_CALENDAR_CODE_DESIGN.md` - Code design for projecting member birthdays and generation anniversaries into the calendar.
- `docs/HUB_EVENT_ANNIVERSARY_CALENDAR_DESIGN.md` - Product design for special-day calendar entries.
- `docs/HUB_EVENT_GOODS_ITEMS_DESIGN.md` - Goods-item lists, purchase checklist, and official MD list gallery for hub events, collection path, and official store (Fanding) ToS/robots review.
- `docs/NOTIFICATION_LOAD_REDUCTION_POLICY.md` - Notification throttling, spike downgrade, collapse, and delivery reduction policy.
- `docs/NOTIFICATION_POLICY.md` - Authoritative notification preference, delivery, and event-type policy.
- `docs/PRIVACY_AND_TERMS.md` - Privacy, platform terms, asset, and data handling constraints.
- `docs/PROJECT_RULES.md` - Non-negotiable catalog, API, asset, UI, and notification rules.
- `docs/REALTIME_DELIVERY.md` - Best-effort realtime delivery policy and user disclosure language.
- `docs/UI_GUIDELINES.md` - Original UI direction and platform design constraints.
- `docs/mockups/live-page-mobile-preview.html` - Static local preview mockup for the live page.
- `docs/mockups/song-page-mobile-preview.html` - Static local preview mockup for the song page proposed by GitLab #23 and GitHub #45.
- `docs/superpowers/plans/2026-06-02-chzzk-live-elapsed-time.md` - Implementation plan for CHZZK live elapsed-time display.
- `docs/superpowers/plans/2026-06-03-hub-events-ui-rework.md` - Implementation plan for hub events UI rework.
- `docs/superpowers/plans/2026-06-03-hub-events.md` - Implementation plan for hub events feature work.
- `docs/superpowers/plans/2026-06-04-settings-navigation.md` - Implementation plan for settings navigation changes.
- `docs/superpowers/plans/2026-06-07-admin-browser-login.md` - Implementation plan for admin browser login work.
- `docs/superpowers/plans/2026-06-07-oci-server-admin-console.md` - Implementation plan for OCI-hosted admin console work.
- `docs/superpowers/plans/2026-06-08-admin-console-dark-mode.md` - Implementation plan for admin console dark mode.
- `docs/superpowers/plans/2026-06-09-admin-console-auto-refresh.md` - Implementation plan for admin console auto refresh.
- `docs/superpowers/plans/2026-06-10-goods-events-calendar-code-implementation.md` - Implementation plan for goods/events calendar code.
- `docs/superpowers/plans/2026-06-10-goods-events-calendar-widgets.md` - Implementation plan for goods/events calendar widgets.
- `docs/superpowers/plans/2026-06-11-chzzk-open-api-adapter.md` - Implementation plan for CHZZK Open API adapter behavior.
- `docs/superpowers/plans/2026-06-11-chzzk-open-api-code-writing-plan.md` - Code-writing plan for CHZZK Open API integration.
- `docs/superpowers/plans/2026-06-11-mobile-server-communication-code-design.md` - Code design for mobile-to-server communication.
- `docs/superpowers/plans/2026-06-12-hub-event-image-policy-code-implementation.md` - Implementation plan for hub event image policy.
- `docs/superpowers/plans/2026-06-12-hub-event-image-policy.md` - Feature plan for hub event image policy.
- `docs/superpowers/plans/2026-06-12-hub-event-notification-code-design.md` - Code design for hub event notifications.
- `docs/superpowers/plans/2026-06-12-hub-event-notification-jobs.md` - Implementation plan for hub event notification jobs.
- `docs/superpowers/plans/2026-06-12-hub-events-admin-crud-code-implementation.md` - Implementation plan for admin hub event CRUD.
- `docs/superpowers/plans/2026-06-12-hub-events-read-api-code-plan.md` - Code plan for hub events read APIs.
- `docs/superpowers/plans/2026-06-13-goods-events-calendar-confirmed-ui-code-design.md` - Code design for confirmed goods/events calendar UI.
- `docs/superpowers/plans/2026-06-13-goods-events-calendar-confirmed-ui.md` - Feature plan for confirmed goods/events calendar UI.
- `docs/superpowers/plans/2026-06-14-bootstrap-contract-fix.md` - Plan for bootstrap API contract fixes.
- `docs/superpowers/plans/2026-06-14-chzzk-live-api-code-design.md` - Code design for CHZZK live API work.
- `docs/superpowers/plans/2026-06-14-ios-date-navigation-titlebar-alignment.md` - Plan for iOS date navigation and title bar alignment.
- `docs/superpowers/plans/2026-06-15-chzzk-client-auth-live-polling-fix.md` - Plan for CHZZK client-auth live polling fixes.
- `docs/superpowers/plans/2026-06-15-chzzk-live-api-verify-required-resolution.md` - Plan for resolving CHZZK live API verification-required state.
- `docs/superpowers/plans/2026-06-15-live-page-server-ui-implementation.md` - Plan for live page server-backed UI implementation.
- `docs/superpowers/plans/2026-06-15-mobile-live-status-end-to-end-fix.md` - Plan for mobile live-status end-to-end fixes.
- `docs/superpowers/plans/2026-06-16-android-live-topbar-fade-gradient-code-plan.md` - Code plan for Android live top bar fade gradient.
- `docs/superpowers/plans/2026-06-16-android-live-topbar-glass-guarded-code-plan.md` - Code plan for guarded Android live top bar glass behavior.
- `docs/superpowers/plans/2026-06-16-android-live-topbar-overlay-glass-code-plan.md` - Code plan for Android top bar overlay glass.
- `docs/superpowers/plans/2026-06-16-android-live-transparent-blur-top-bar-code-design.md` - Code design for Android transparent blur top bar.
- `docs/superpowers/plans/2026-06-16-android-live-transparent-blur-top-bar-feature-design.md` - Feature design for Android transparent blur top bar.
- `docs/superpowers/plans/2026-06-16-chzzk-offline-channel-image-code-design.md` - Code design for CHZZK offline channel image handling.
- `docs/superpowers/plans/2026-06-16-chzzk-offline-channel-image-url.md` - Plan for CHZZK offline channel image URL behavior.
- `docs/superpowers/plans/2026-06-16-live-member-drag-reorder-code-design.md` - Code design for live member drag reorder.
- `docs/superpowers/plans/2026-06-16-live-member-drag-reorder-feature-design.md` - Feature design for live member drag reorder.
- `docs/superpowers/plans/2026-06-17-admin-hub-event-image-form-code-design.md` - Code design for admin hub event image form.
- `docs/superpowers/plans/2026-06-17-admin-hub-event-validation-alignment-code-design.md` - Code design for admin hub event validation alignment.
- `docs/superpowers/plans/2026-06-17-admin-hub-event-validation-alignment-feature-design.md` - Feature design for admin hub event validation alignment.
- `docs/superpowers/plans/2026-06-17-admin-hub-events-console-redesign-code-plan.md` - Code plan for admin hub events console redesign.
- `docs/superpowers/plans/2026-06-17-admin-hub-events-field-layout-code-plan.md` - Untracked local implementation plan for admin hub event field layout work.
- `docs/superpowers/plans/2026-06-17-hub-event-thumbnail-code-design.md` - Code design for hub event thumbnail support.
- `docs/superpowers/plans/2026-06-17-hub-event-thumbnail-feature-design.md` - Feature design for hub event thumbnail support.
- `docs/superpowers/plans/2026-06-22-song-page-code-design-application-plan.md` - Code design and implementation plan for server-backed song page API communication, including token-minimized execution guidance.
- `docs/superpowers/plans/2026-06-22-song-page-ui-api-communication-plan.md` - Product/API communication plan connecting the song page mockup to backend song APIs and mobile client behavior.
- `docs/superpowers/plans/2026-06-22-youtube-song-page-ingestion-plan.md` - Implementation plan for low-load YouTube song ingestion, song mobile APIs, and unified Android/iOS song page UI.
- `docs/superpowers/specs/2026-06-03-hub-events-design.md` - Feature specification for hub events.
- `docs/superpowers/specs/2026-06-03-hub-events-ui-rework-design.md` - Feature specification for hub events UI rework.
- `docs/superpowers/specs/2026-06-04-settings-navigation-design.md` - Feature specification for settings navigation.
- `docs/superpowers/specs/2026-06-07-oci-server-admin-console-design.md` - Feature specification for OCI server admin console work.
- `docs/superpowers/specs/2026-06-08-admin-console-dark-mode-design.md` - Feature specification for admin console dark mode.
- `docs/superpowers/specs/2026-06-09-admin-console-auto-refresh-design.md` - Feature specification for admin console auto refresh.
- `docs/superpowers/specs/2026-06-11-hub-events-admin-crud-design.md` - Feature specification for admin hub event CRUD.
- `docs/superpowers/specs/2026-06-11-mobile-server-communication-design.md` - Feature specification for mobile-server communication.
- `docs/superpowers/specs/android-live-topbar-glass-browser-mockup.html` - Browser mockup for Android live top bar glass behavior.

## Mockups

- `mockups/admin-hub-events-console-redesign-mockup.html` - Standalone admin hub events console redesign mockup.
- `mockups/android-policy-ui-mockup.html` - Standalone Android policy UI mockup.
- `mockups/goods-events-calendar-mobile-mockup.html` - Standalone mobile goods/events calendar mockup.
- `mockups/goods-events-list-date-navigation-mockup.html` - Standalone goods/events list date navigation mockup.
- `mockups/ios-date-navigation-redesign-mockup.html` - Standalone iOS date navigation redesign mockup.
- `mockups/issue-30-16-goods-events-calendar-menu-mockup.html` - Standalone goods/events calendar menu mockup for issue planning.


## Codemap Index

- `docs/codemaps/README.md` - Explains how to select the smallest relevant codemap.
- `docs/codemaps/*.md` - Area-specific routing maps; these files are not application source context.
