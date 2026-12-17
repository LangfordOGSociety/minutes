# Minutes UI assessment and redesign proposal

16 December 2026 · [Public site](https://minutes.opengovlangford.org/) · [Society style guide](https://opengovlangford.org/style-guide/) · [Public prototype](minutes-proposal.html) · [Admin prototype](admin-proposal.html)

**Make the meeting the organising unit.** A resident should be able to choose a municipality, find a discussion, check the recording and share the exact moment. An operator should be able to open that same meeting and see why it is listed, whether it will be recorded and what needs fixing.

Today the resident has to rebuild their search as they move between pages. The operator has to reconstruct one meeting from a feed, a capture, a recording and a public page. Changing the colours alone would leave both problems in place.

## Try the proposal

Open [minutes-proposal.html](minutes-proposal.html) in a browser. Select **Langford**, search for **housing**, open **44:14**, then return to the results. On a phone, use **Upcoming** to jump straight to the calendar. Open [the admin prototype](admin-proposal.html). Choose **Review reports → Speaker → Start review**. Change the example name and select **Save and continue**. Return to **Today** to see the count change. Try **Schedule recording**, then inspect **Settings → Audit log**. **Review → Approvals** contains a separate approval example.

The prototype uses selected public listings and short machine transcript excerpts. The full archive, documents and playback open on their original sites. Admin data is fictional and changes stay in memory. The sample shows the main decisions, with Admin exposed for review. It omits authentication, live processing and the full editor. It uses a stand-in civic icon and local font fallbacks. The production design should use the society's supplied mark and self-hosted Inter.

## What I checked

- I walked through the deployed public site at 1280 × 720 and 390 × 844, including browsing, filtering, transcript search, a timestamp link, an upcoming meeting, sign-in and developer information. Counts and positions below are observations from this visit. They will change with content, fonts and viewport.
- I ran the repository's test server on loopback with a temporary database, test recordings, a test admin and in-memory mail. I inspected the dashboard, scheduling, recordings, feed form, review tools and account screens. I then reviewed all 11 live admin destinations with the supplied account and checked a populated transcript editor. See [live findings](#live-admin-findings-16-december-2026). I did not run a real capture, send email, modify a public listing or validate live incident recovery.
- I traced the page templates in [src/pages](../src/pages), the public model, search, alerts, feed decisions, permissions, server routes and [browser tests](../test/pages.test.ts) on main at `e869225`. I compared [the November redesign](ui-redesign.md) and [follow-up](ui-review.md) with the current UI. This is an expert review, with no analytics, resident interviews, screen-reader certification or measured conversion claims.

**Keep** the public permalink for each meeting, timestamp links, transcript highlighting, keyboard search shortcuts, captions, official documents, change history, calendar files, public embeds and inline preview. The review queue, recorder health checks and audit trail all serve useful purposes. Keep the information available while reducing how much competes for attention at once.

## Priority findings

| Priority | What happens today | First change |
| --- | --- | --- |
| 1 · Trust | After choosing Langford on home, “housing” returned [374 passages across municipalities](https://minutes.opengovlangford.org/search?q=housing), starting with Saanich. Explicitly [filtering by Langford](https://minutes.opengovlangford.org/search?q=housing&source=Langford+Council) returned 95. | Carry the selected source through the form, navigation, login and return path. Show the applied scope with the results. |
| 1 · Trust | On switching from All to Langford I saw three upcoming rows and “1 to 5 of 24”. A direct reload of the filtered URL did not show that count. | Hide the old pager reliably, reset both page positions and ignore out-of-order responses. |
| 1 · Trust | The alert offered on a filtered search saves query and body only. A user can expect Langford email and receive matches elsewhere. | State the actual coverage before saving. Add source-aware alerts before promising local alerts. |
| 1 · Access | On the [14 December Saanich meeting](https://minutes.opengovlangford.org/m/saanich-special-council-meeting-2026-12-14?t=16326), 12,077 enabled buttons had layout and a tab index of zero. 8,047 buttons had zero opacity at rest. | Give users a way around the transcript, a simple way through it and one visible way to act on a selected line. |
| 1 · Operations | The live overview said “All clear” alongside 19 open reports. The local version also showed it while a Zoom check was outstanding. “Open” on a failed job goes to the entire Captures tab. | Distinguish unchecked, unavailable and healthy. Link each problem to the exact record or task. |
| 2 · Discovery | “Recent meetings” began around y=945 on desktop and y=1,058 on mobile. Five upcoming rows carried a film icon even when nothing could be played. Recent updates repeated announcements. | Give recordings and the upcoming calendar their own clearly visible paths. Reserve play imagery for playable media. |
| 2 · Navigation | The admin strip measured 1,095 px inside 390 px with the live badge. It has 11 destinations on the dashboard. Webhooks disappears on Feeds, Reports, Training and Words. | Use the same four destinations everywhere. Move configuration out of daily operations. |
| 2 · Orientation | The brand is the H1, account opens on API keys for eligible users, and developer links receive the same prominence as search. | Lead with the page task, identify the society and return signed-in users to their task. |

## 1. Public navigation and meeting discovery

Use **Minutes** as the project wordmark. Show **Meetings** and **Search** in the header, with **Sign in** or **Account** at the right. Show **Admin** only to permitted users. Put **For developers**, **Embed a meeting**, **API documentation**, contact and the society attribution in the footer. Keep developer links available from sharing and account settings. Use one H1 per page, starting with “Public meetings” on home.

### Home

1. Put a visibly labelled **Search transcripts** field and one municipality selection together. Use short display names (All, Langford, Colwood, Saanich) backed by the existing source values. A feed name is currently used as a municipality. Add an explicit display mapping before combining multiple feeds for one city. Preserve the original title, source and committee on the detail page.
2. When a meeting is in progress, put it first and say what people can do. The next section shows **Recent meetings** and **Upcoming** side by side. On narrow screens put a jump to Upcoming beside the recent heading. The prototype places the recent heading around y=368 at 390 px. Treat the choice to show recent first as a hypothesis to test with residents who regularly attend.
3. Show the three most recent entries with a path to the full archive. Use a date block for future dates, one compact title and time, and a text status when relevant. “Langford · Council meeting” replaces “Langford Council Council Meeting”. Avoid stripping meaningful qualifiers from special or closed meeting notices. Keep cancellations in chronological context.
4. Move the update stream below both lists, collapsed by default. Put a changed time or cancellation on the affected listing. Show both old and new times when available. Use “Added 9 hours ago” only in the change history. The date of the meeting is the date people plan around.
5. Use **Meeting type**, **From**, **To** and **Title contains** in a labelled archive filter panel. “All bodies” currently mixes organisations, meeting types and long one-off notices. Keep exact source distinctions until curated aliases exist. Show active filters and **Clear filters** even with the panel closed. Keep the chosen city when clearing secondary filters.

Use a single **Show more** per list with the next count, or a link to the complete dated list. Store scope, filters and position in the URL or history state. Announce the updated count and restore the invoking row on Back. Keep visible results on refresh failure and identify stale data. A blank response, no matches and a failed request need different messages.

### Search and alerts

Keep transcript search separate from the archive title filter. Do not imply that the service searches agenda PDFs, votes or official minutes. Keep examples on empty search, put phrase and prefix tips in **Search help**, and replace the pair of visually identical date fields with persistent labels.

Group passages by meeting. Show municipality, meeting title and date once, followed by two short highlighted excerpts with timestamp links and speaker labels when known. Let people expand the rest. Preserve relevance by using the best match per meeting for group order. Use **Back to results for “housing”** on the destination. Keep a shared `?t=2654` URL clean of personal search history. An anonymous visitor opening that URL should see [the same 44:14 moment](https://minutes.opengovlangford.org/m/langford-council-meeting-2026-12-08?t=2654).

The current API pages 20 passages at a time. Merge repeated meeting IDs as pages arrive and label totals as passages. A complete meeting count, stable grouping across pages or “all matches in this meeting” needs a grouped query or per-meeting search. Do not infer that total from one page.

Offer **Get email alerts** after the results summary. Before saving, show the phrase, covered municipalities and meeting type. Explain that alerts apply to future transcripts regardless of search dates. Until source filtering is implemented, explicitly offer **All municipalities** or let the reader cancel. If mail is disabled, omit the action. Preserve the current dedicated unsubscribe confirmation, including a clear outcome for an expired or already-used link.

## 2. One meeting page, different actions

Always show the municipality, title, local date, Pacific time, current status and a link to official sources near the top. Distinguish the society's automatic transcript from the municipality's minutes. On the [8 December Langford page](https://minutes.opengovlangford.org/m/langford-council-meeting-2026-12-08), Agenda and Meeting page led to the same URL. Collapse identical destinations, retain separate PDFs and label any stored copy with its document name.

| Condition | Lead action | Supporting information |
| --- | --- | --- |
| Upcoming | Add to calendar | Date, city page, agenda and published joining instructions. Promote Join near the start when available. |
| Live with public video | Watch live | Identify the provider. Offer a draft transcript only when available. |
| Recorder running without public video | Follow live transcript if available, otherwise open the city's page if available | “Recording now. Video will appear here after the meeting.” Never label a private recorder preview as public playback. |
| Processing | View agenda or city page when present | State what is being prepared. Update in place. A past video import is never “Live now”. |
| Video only | Watch recording | Give an accurate transcript status, including unavailable or failed. Avoid a permanent spinner. |
| Video and transcript | Watch or resume at the selected time | Find in transcript, copy this moment, captions, official documents. |
| Cancelled | View cancellation details | Suppress join actions. Preserve the change log and any existing recording. |
| No local recording | View city video if present, then city page or documents | “We don’t have a recording of this meeting.” Avoid claims about what exists elsewhere. |

**Playback and reading.** On wide screens, test a player and a readable transcript side by side. Put documents and downloads under the player. At narrow widths stack the player, **Copy link at 44:14**, **Documents**, then the transcript. Put quality and file formats under labelled controls. “Download captions (.srt)” explains more than “SRT”. Keep plain link sharing separate from embedding.

On a timestamp visit, seek and highlight without scrolling the meeting identity and player out of view. The Saanich link sought correctly but moved the title above the viewport and left only the bottom of the video visible. Scroll the transcript pane independently. Pause following on manual scroll, search, text selection or editing, with an explicit **Follow playback** control.

**Transcript access.** Put the accuracy notice before the text. Provide **Skip transcript**, **Find in transcript**, previous/next match, and a clear match count. Group continuous speech into readable paragraphs. In the phone layout, the current 11 em reservation for invisible actions leaves about half a line for words. Use the full text width. Give each active timestamp a visible **Line actions** control for copying, reporting and suggesting a speaker. Include time and speaker in the accessible name. Retain the report privacy guidance.

Use a labelled transcript region with keyboard instructions. Prototype one active timestamp in the tab order, arrow keys between timestamps, Enter to play, and Tab to actions or out. Keep ordinary selectable text available to assistive technology. Test with screen readers before adopting custom keyboard behaviour. Provide a plain-text reading option. Keep edits in an explicit admin editing mode and preserve existing single-line, whole-voice and bulk operations.

## 3. Admin organised around work

### Live admin findings, 16 December 2026

**First change the review workflow and scheduling entry point.** The live site had a concentrated editing workload and a large difference between calendar coverage and recording coverage. These issues were much harder to see with the test fixtures. Open the [dedicated admin prototype](admin-proposal.html) to try the revised flows.

I signed in with the supplied temporary account, inspected all 11 destinations and opened an existing speaker report's transcript link. I then signed out. I left records, settings, jobs and report decisions unchanged. The figures below are a snapshot. I measured rendered controls and page geometry in the browser. Page heights include the header and the full scrollable document. Loading observations describe visible transitions and DOM counts. They are not network benchmarks or evidence of server latency.

| Live destination | Observed workload | Change to make |
| --- | --- | --- |
| [Overview](https://minutes.opengovlangford.org/admin) | “All clear” appeared with 19 reports in the tab strip and one recording without a smaller copy. Three healthy feeds, three scheduled jobs and eight audit entries filled 2,386 px on mobile. | Separate recording readiness, processing and editorial work. Replace the activity column with actionable items. Show only exceptional events and a link to the audit log. |
| [Captures](https://minutes.opengovlangford.org/admin#captures) | Three scheduled, six done, three stopped and one failed. All ten past rows offered Record again. At 390 px the scheduling panel started at y=2,623, after all 13 rows. | Keep **Schedule recording** at the top of Today and Meetings. Separate past attempts from upcoming work. Put retry inside the affected meeting with a time and consequence. |
| [Recordings](https://minutes.opengovlangford.org/admin#recordings) | 13 rows, 13 Play buttons and 13 Transcribe again buttons. One recording was non-public and one showed a gap. | Lead with play and the meeting name. Elevate hidden status and recording gaps. Put reprocessing in the detail view. Keep failed attempts and recordings distinct within the same meeting. |
| [Feeds](https://minutes.opengovlangford.org/admin/feeds) | Three healthy sources, zero approvals, 24 upcoming entries, 64 visible buttons. 21 entries had no join link yet. Only three showed scheduled captures. The phone page was 4,666 px high. | Move meetings out of source configuration. Give operators separate counts for listed, scheduled and awaiting link. Never infer that each missing link is a failure. Keep approval policy and link availability distinct. |
| [Reports](https://minutes.opengovlangford.org/admin/flags) | 19 open cards for **one meeting**. Nine incorrect speaker, four incorrect transcription and six other. 57 buttons and nine additional speaker-edit links. 5,118 px on desktop, 7,350 px on mobile. | Group by meeting, then timestamp and reason. Give the relevant edit first. Provide **Save and continue** and keep the current filter. Reserve a separate urgent view for sensitive reports. |
| [Training](https://minutes.opengovlangford.org/admin/training) | Four clips, each with Play and Remove. Review count disappeared from navigation. | Put training clips with transcript tools. Keep audio inspection and the impact of removal visible. Use the shared Review badge. |
| [Words](https://minutes.opengovlangford.org/admin/words) | The default scope showed a correction form and no removal buttons. The persistent Review count was absent here too. | Show municipality and scope before a replacement. Preview examples before a change affecting other meetings. |
| [People & access](https://minutes.opengovlangford.org/admin#people) | Three users and two active keys. Role changes, disabling accounts and revocation sit directly on rows. | Lead with identity, role, last activity and key usage. Move consequential actions to a selected user or key with a named confirmation. |
| [Sign-ins](https://minutes.opengovlangford.org/admin#signins) | Both recorder accounts showed signed in. The dashboard banner focused on Zoom alone. | Show both providers together as **Recorder accounts**. Surface an alert only when a required account affects a scheduled job. Explain optional guest access. |
| [Webhooks](https://minutes.opengovlangford.org/admin#webhooks) | No configured entries visible after loading. A technical introduction, creation form and ten event choices precede the list. | Start with configured integrations or an empty state. Reveal a setup form on request. Move signing instructions into help. |
| [Audit log](https://minutes.opengovlangford.org/admin#audit) | First page displayed 50 rows, 5,172 px desktop and 6,612 px mobile. The Older control follows them all. | Use persistent labelled filters, summaries grouped by date and a compact older-page control at both ends. Preserve the exact events behind each summary. |

The full admin navigation occupied **1,095 px inside a 390 px viewport** with the live Reports badge. The shared shell in the prototype fits four visible destinations at 320 px. At 390 px, the scheduling action starts about 217 px down on Today and the form opens on its own page. The active review editor opens to one reported line. Example content is synthetic, including dates, transcript text, people and decisions. The observed counts guide the examples. They are not a copy of production records.

### Loading and interaction changes

1. **Avoid false empty states.** On first entering Overview, Recent activity populated before the schedule, source list and review count. A global “Loading” string was gone while those regions still changed. Render a reserved area with independent loading, success, empty, stale and failed states for each section. Keep previous data during refresh and show the last successful check. Do not derive “All clear” from initial empty arrays.
2. **Load detail when opened.** A settled phone Overview had 1,095 document elements with 86 visible elements inside the active main region. Audit alone had 532 visible descendants when selected. [Dashboard refresh](../src/pages/admin.ts) rebuilds jobs and recordings and normally loads the audit list every five seconds. It also loads users and keys on separate timers. Keep lightweight operational checks active. Fetch the full audit, people, key usage and recording rows only on demand. Update changed rows by ID to preserve keyboard focus, playback and drafts.
3. **Keep the editor close to the report.** The speaker link loaded 2,530 lines, 2,530 editable speaker labels, 5,194 buttons and 13,596 elements. The active row began around y=778 on a phone and y=685 on desktop, near the bottom of both viewports. Show a short audio or video excerpt and surrounding lines first. Keep the full timestamped transcript one link away. Reuse existing media and speaker tools. Render edit controls for the selected line only. Test seeking, resizing and correcting against a long meeting.
4. **Count the right thing.** [Reports](../src/pages/flags.ts) groups submissions on a line, while [flag resolution](../src/flags.ts) can resolve several submissions together. Show counts for reports and affected lines separately when they differ. Speaker suggestions and approvals also need their own labels. Paginate or aggregate on the server before claiming a global grouping. The [flags route](../src/serve.ts) currently defaults to 200 records.
5. **Keep edits and decisions independent.** For speaker reports, preselect editing this line. Require an explicit choice to rename a voice throughout a meeting. Use the existing speaker edit, then resolve as fixed only after a successful save. If the second operation fails, show “Speaker saved. Report still open” with a retry for the decision alone. For text reports use the correction operation. Preserve the distinction between fixed, dismissed and reopened. Warn that reopening a report does not by itself undo the edit.
6. **Use verified state.** The [backlog handler](../src/serve.ts) uses the oldest scheduled start among recordings without renditions. It does not measure time in the encoder queue. Say “Dec 9 recording has no smaller copy” until an actual queue timestamp and processing result are available. Provide a recording identifier in the response for a reliable direct link.

### Admin release checks

- Recreate 24 upcoming entries, 21 without a join link, three scheduled jobs, 13 recordings, 19 open reports and 50 audit rows using fixtures. Include a second meeting with a repeated title, a duplicate report on a line, an unavailable provider and a separate pending approval.
- At phone width, open scheduling without scrolling. Review one speaker report and one word report without leaving the filtered queue. Reopen a resolved report and verify the existing correction remains. Check the count on all four destinations.
- Delay the source and report responses separately. Fail one update. The UI must distinguish unknown status from zero outstanding tasks and retain edits across the five-second poll. Verify hidden pages do not continually fetch full account and audit lists.
- Keep the existing read and manage capability checks. Preserve admin deep links and public visibility rules. Validate production-like loads locally before changing any live workflow.

### Proposed navigation and screen design

Use one shared admin navigation component. On desktop place it in a compact row or left column. On phones show all four labels without horizontal scrolling. Replace the redundant public header links inside the workspace with **Public site** and **Account**. The prototype keeps a public navigation switch to facilitate comparison.

| Destination | What belongs here | Replaces or connects |
| --- | --- | --- |
| **Today** | Problems that could prevent a recording, current work, next scheduled meetings and links to outstanding reviews | Overview, Zoom banner, live recorder and progress |
| **Meetings** | Schedule or import, find a meeting, see its public status, attempts, recording, documents, transcript and changes | Captures, Recordings, upcoming list on Feeds and public admin box |
| **Review** | Meeting approvals, possible duplicates, transcript reports and speaker suggestions. Give private-information reports an explicit priority label. | Review queue on Feeds, Reports and their separate counts |
| **Settings** | Meeting sources, recorder accounts, transcript tools, people and access, integrations, audit log | Feed configuration and runs, Sign-ins, Training, Words, People & access, Webhooks, Audit log |

**Today.** Start with blocking issues, then live work and the next meeting. Show last successful check per source. Replace “All clear” with scoped language such as “No recording failures found” and “Zoom status unknown · Check now”. Show an inline retry when checks fail. Keep audit entries and server details one step away. Leave a healthy recorder sign-in out of the way. Let a failed check link directly to the affected recorder account.

**Meetings.** Present one row per meeting with date, municipality, title and plain-language states. A meeting can be public while its video is still processing. Keep visibility, recording and transcript status distinct. Open the same record from every alert, review row, feed run and **Manage this meeting** link. Give a recording without a linked meeting an explicit **Unlinked recordings** view. Never discard attempts when collapsing the lists.

| Situation | Primary action | Separate or disclose |
| --- | --- | --- |
| Add a meeting | Schedule recording | Ask for a link first. Detect the provider, then show relevant instructions, local time and advanced options. For an archived clip say **Import recording** and ask for the original meeting date. |
| Scheduled | Edit schedule | Explain which dates come from the source. **Cancel recording** must say what happens to the public listing. |
| Running | Watch recorder | Put **Stop recording** behind confirmation. Name the meeting and explain that captured material is kept. |
| Recording failed | Inspect failure | Offer retry when possible. State whether it starts now. Preserve the earlier attempt and log. |
| Transcript failed | Retry transcription | Keep video available. Keep “Record again” separate from reprocessing an existing file. |
| Finished | View public page or preview privately | Expose edit, reprocess, hide, merge and delete via named secondary actions with consequences. |

**Review.** Show source, title, start, recording link availability, public visibility and the expected result before a decision. Use **Approve and schedule** only when scheduling will occur. Without a link, explain that approval can list the meeting while the recorder waits. Confirm the actual server effect after saving. Distinguish rejecting a listing from hiding it or cancelling a recording. Compare two records side by side before a merge and retain Split. Keep a dismissed or resolved item accessible through filters.

For a reported line, put audio or video context, timestamp, original words and proposed correction together. Distinguish **Correct this line**, **Rename this speaker** and **Change a word across this municipality**. Show the affected scope and preview before the broader actions. Keep speaker suggestions unverified until reviewed. Explain when naming lines contributes audio to training. Put training clip review and removal under **Settings → Transcript tools**, linked from the editor.

**Settings.** Rename Feeds to **Meeting sources**. Use a short setup sequence covering the source and URL, previewed meetings and changes, then the recording policy. Keep manual review the default for new feeds. Move parser settings and run logs into details. Standalone **Recorder accounts** should name Zoom or Teams, the last check and recovery action. Distinguish them from human users. Preserve role controls, token usage, webhook delivery diagnostics and audit filters. Confirm irreversible actions with a named target and focus the result or error.

## 4. Account, publishing and embeds

- **Sign-in and recovery.** Use a single focused form. Label email, password and codes persistently. Explain the reason for confirmation and allow correction of the address. Preserve forced password changes. Announce errors beside their fields and return to the original search or timestamp after successful sign-in. The header currently keeps only the path, while the alert link keeps the query.
- **Account.** Default to **Email alerts** for verified readers when mail is available. Otherwise lead with verification or account details as applicable. Keep **Password** and **Developer tools** available. Honour explicit links to keys and embeds, and show a reason when a capability is unavailable. Use “API key” consistently in the UI, with the bearer token terminology in technical examples.
- **Share and publish.** Offer the public link and the timestamp first. Direct **Embed** to one shared builder with **Meeting** or **Upcoming list**, live preview, accessible iframe title and copy feedback. Keep the existing account builder reachable. The basic public snippet already exists on the meeting page. A public builder can use public data without exposing account keys.
- **Developers.** Lead with “Embed a meeting”, “Read public data” and “Connect an app”. Show which operations require a key next to the example. Replace `YOUR-HOST` with the configured public origin when available. Preserve links to OpenAPI, MCP and webhooks. Separate publisher instructions from administrator setup.
- **Embedded surfaces.** Keep compact chrome, parent-site escape link, title, theme, start time, chapter and transcript options. Test narrow and short frames, empty lists, unavailable media, captions and keyboard exit. Keep the framing rules for the rest of the site intact.

## 5. Applying the society style guide

Use the [live guide](https://opengovlangford.org/style-guide/) as the source of truth. The existing warm neutrals, blue primary controls, individually coloured municipality badges, system type and 7–10 px corners give the app a different identity. Introduce common design tokens and shared components before styling each template.

| Element | Production direction |
| --- | --- |
| Identity | Use the supplied civic mark with its original clear space. Name the Langford Open Governance Society in full on first reference. Explain independence from municipal government. Avoid municipal crests. |
| Type | Self-host Inter. Use 48/30/24 px headings at 900 weight and −0.025 em tracking, responsive down to 32 px for the phone H1. Use 16 px reading text, 14 px bold controls, 12 px minimum for secondary labels and tabular figures for time. |
| Layout | Sticky translucent white header, zinc 200 border, wide layout up to 1280 px. Use 896 px content cards and roughly 70 characters per reading line. Use the teal 700 → 900 → 950 gradient on home. Use the guide's zinc title band and 40 px overlap for explanatory pages. Keep operational and playback headers compact. |
| Surface | Zinc 50 `#fafafa` page, white panels, zinc 200 `#e4e4e7` borders. Use flat rows, 18 px cards, 22 px large panels, 24 px gaps. Reserve shadows for elevation. Avoid a card inside another card for every section. |
| Action | Zinc 900 `#18181b` primary pill with white text, zinc 800 hover. Outlined secondary pills. Goldstream teal `#00747a` links, darkening to `#005e64` with underline on hover. One primary action per section. |
| Status | Use words first. Brand 50 background and brand 800 text for tags. Reserve amber for attention. Use labelled 20 px Lucide icons with 2 px strokes. Treat municipality as text, with optional secondary colour only after contrast checks. |
| Accessibility | Target WCAG 2.2 AA. Restore 2 px `#009398` outlines offset 2 px with sufficient contrast on every surface. Keep sticky controls clear of focused content. Use 44 px as a design target for common touch controls. Support reduced motion, zoom, keyboard access and non-colour cues. |
| Dark mode | Preserve system preference and explicit embed overrides. The guide specifies dark bands but does not fully specify dark application surfaces. Derive zinc surfaces and lighter teal links, then measure contrast for text, borders, selected lines and focus in both themes. |

Use direct Canadian English. Prefer “Search transcripts”, “Meeting type”, “Recorder accounts”, “Speaker training clips” and “Word corrections”. Use the exact official title in details. Never infer a council decision from a transcript snippet. Link readers to the relevant source.

## 6. Implementation sequence and acceptance checks

After the live review, I would start the admin overhaul alongside the public fixes. Move scheduling to the header, show the true review workload and build the focused line editor first. The two tracks can share the new shell without waiting for the public redesign to finish.

| Order | Work and source files | Ready when |
| --- | --- | --- |
| 1. Repair context and trust | [public.ts](../src/pages/public.ts), [search.ts](../src/pages/search.ts), [common.ts](../src/pages/common.ts), [meeting.ts](../src/pages/meeting.ts), [admin.ts](../src/pages/admin.ts) | Selecting Langford and searching “housing” submits `source=Langford Council`. Returning retains filters. A short list never shows another list's count. A failed or incomplete operational check never reports a healthy result. |
| 2. Shared shell and discovery | Extract shared tokens, header, footer, filters and admin navigation from [page templates](../src/pages). Replace the duplicate header in [login.ts](../src/pages/login.ts). Include [API documentation](../src/apidocs.ts) and both embed themes. | At 390 × 844 a recent meeting and a calendar shortcut are visible without scrolling. At 320 px all primary destinations are reachable without horizontal menu scrolling. |
| 3. Meeting and transcript | Update the shared player, reader and sharing controls in [common.ts](../src/pages/common.ts), [meeting.ts](../src/pages/meeting.ts) and [embed.ts](../src/pages/embed.ts). Use [site.ts](../src/site.ts) for state and public eligibility. | A deep link preserves time, visible context and return navigation. A keyboard user can bypass or enter the transcript, play a line, report it and reach documents without tabbing through thousands of controls. |
| 4. Operational navigation | Generate the same four links for [admin](../src/pages/admin.ts), [feeds](../src/pages/feeds.ts), [reports](../src/pages/flags.ts), [training](../src/pages/training.ts) and [words](../src/pages/words.ts). Join records by meeting ID and retain [review semantics](../src/feeds/sync.ts). | Every alert opens its exact target. Approval with and without a recording link shows a truthful outcome. Hidden, duplicate, retried and unlinked recordings stay distinguishable. |
| 5. Account and data work | Update [alerts.ts](../src/alerts.ts), [search.ts](../src/search.ts), [database](../src/db.ts), [routes](../src/serve.ts), [account](../src/pages/login.ts), [developers](../src/pages/developers.ts) and [unsubscribe](../src/pages/stop.ts). | Existing alerts keep their coverage. New scoped alerts match only the selected source, including identical meeting types across cities. Count and pagination tests cover repeated meetings. Both builders agree with the rendered embeds. |

### Engineering notes

- `setMuni` stores `m` but the home form sends only `q`. Map `m` to `source` on submit and in navigation. Still accept existing links. Update `aria-pressed` in place so a filter click keeps focus. Reset `upPage` and invalidate slow earlier responses. Fetch beyond the current 50-item upcoming cap before claiming the entire calendar is represented.
- `drawPager` sets `hidden` but `.pager { display: flex }` wins in the browser. Add `.pager[hidden] { display: none }` and clear obsolete contents. Test switching from a paged list to three and zero entries, then back. The existing 12-row paging test misses this transition.
- The home script interprets every fragment as an old recording slug. Reserve real anchors such as `#main` and `#upcoming` before introducing skip and jump links. Preserve old recording redirects.
- Keep the admin model separate from public payloads. Preserve public `/m/:slug?t=`, existing admin hashes, `?watch=`, account hashes and embed parameters. Map old links to the equivalent selected view. Add a scoped admin detail query if existing bounded lists lack the item. Never match records by display title or coincident time.
- The dashboard polls jobs every five seconds and extra data every 15. Keep the selected row, focus, drafts and playback intact across updates. Pause work on hidden views. Expose the freshness of a failed check instead of silently swallowing it.
- Retain the project's TypeScript templates, content security policy and capability checks. Share a small set of helpers. The proposed navigation and visual changes do not require a framework migration.

### Validation before release

Extend [the Chromium suite](../test/pages.test.ts) with the transitions above. Keep current tests for public visibility, forced password changes, reporting, embeds and one-time key display. Replace exact tab-order assertions with task outcomes where the navigation intentionally changes. Check 320, 390, 768 and 1280 px widths, 200% text zoom, light and dark, keyboard, VoiceOver and a real touch device. Include a long recording, a failed check, empty feeds, a cancelled meeting, mail disabled and a slow network.

Run three short observed tasks with residents and operators. Ask a resident to share the Langford housing discussion, another to find the next meeting and its official agenda when available, and an operator to approve a listing then diagnose a failed recording. Record completion without prompting, wrong-city selections, lost position, missed warnings and uncertainty about public visibility. Use those observations to decide whether the home page should favour recent meetings or the next scheduled date.
