# UI review

28 Nov 2026. Looked at http://localhost:8080 in Firefox, public pages first, then the account, admin, feeds, and a meeting page after signing in. Desktop is 1280 px wide. The phone check is 390 px.

## What already works

One header, municipality chips, and a meeting page that puts the player, the transcript, the city's documents, then share and history. Search has example chips, a hit highlight, and the municipality on each result. Admin opens on what is happening now: the Zoom banner, a transcription with its percent, and one meeting waiting for review. On People, Disable is red text, and your own account has no disable button. A phone-width meeting page does not scroll sideways.

The Alerts tab is absent on this server because sign-up mail is off, which is what the account page is written to do. Placeholder videos and repeated meeting ids are the local data, not the layout.

## Findings

### Fix: the phone overview

At 390 px the line "Times in America/Vancouver, tzdata, joins 15 min early, up to 2 at once" sits above the cards, one fact per line. The stylesheet means it to be last (`order: 6` on `.ovmeta` in `src/pages/admin.ts`). The rule `.ov > div { display: contents }` also matches that settings div, so Firefox lays out its spans as grid items with the default order, which sorts before every card. Needs attention then correctly comes before Right now. The settings line does not.

Do not apply `display: contents` to `.ovmeta`. Keep it one flex row, and keep `order: 6` so it stays under the cards. Reload `/admin` at 390 px and confirm the line is under the cards, on one wrapping row.

### Fix: the nav label

The nav item is "For developers" on the public pages and on admin. On `/login` and `/account` it is still "Embed & API" (`src/pages/login.ts`), and that item is the account page itself. While you are creating a key or changing a password, the nav says you are in Embed & API. The account tabs are API keys, Embed, and Password, so the name is also wrong for two of the three tabs.

Use "For developers" in `login.ts`, the same string as the other pages. Point it at `/account#embed` only as the destination, not as the label for the whole account.

### Fix: the meeting page for an admin

For an admin the dashed Admin box sits between the title and the player: Edit details, Delete meeting, Open in admin. Opening Edit details pushes the video below the fold on a phone. Delete is a red button in the public reading order. The form itself is clear, including the note that a feed's start time cannot be edited. One sentence has a doubled period: "5:30 p.m.. The start".

Keep the box closed until asked, with Open in admin as the visible action. Put Edit and Delete inside it. Fix the doubled period.

### Change: capture and recording rows

Each capture row is a status pill, a title, then one grey line: time, an ungrouped meeting id (`84342909811`), "joins as Recorder", and the folder slug. Record again sits on every finished row. Each recording row does the same: "transcribing 42% (transcribing)..." repeats the state, while the pill still says recorded. The replay header offers "Video · manifest", which is an internal file name.

Show the state once. Group the meeting id the way the feeds page already does (`843 4290 9811`). Put the folder name in the small text, not the same sentence as the time. Name the manifest link for what it is, or drop it from the player chrome.

### Change: feeds

Every feed row has Run now, Preview, Runs, Edit, and Delete at the same size, including feeds marked disabled. The review badge on the Feeds tab is doing its job (one meeting waiting). The queue titles that meeting "Council", which is the committee, not a name you can approve with confidence. The overview Feeds card says all three are off and never checked, while the public site is full of their meetings, and nothing on the card explains that.

Title the queue row with the meeting name, and keep Council as the badge. On a disabled feed, lead with Edit and leave Run now and Delete quieter. If a disabled feed is not the source of the meetings on the site, say so.

### Change: home and the meeting page

A meeting's length is written "1:00" in the same line as "5:30 p.m.", so it reads as another clock time. The transcript footnote says "Times in America/Vancouver". Recent updates is a stack of "Transcript ready" lines, and long titles break before the colon ("Council Meeting and In-camera Notice: Transcript ready").

Write the length as "1 hour" or "1 min". Say "Pacific time" instead of the zone id. Let a long update title wrap as a whole, with the event ("Transcript ready") kept on one line.

### Change: the embed builder

The builder is the right tool: pick a meeting, toggle transcript, chapters, and title, copy the iframe. Preview is a link that leaves the builder for `/embed/...`, so you lose the options you just set. The last line reads "/oembed?url=" with nothing after the equals.

Open Preview in the page, under the code. Finish the oEmbed example with a real meeting URL.

### Later: admin tabs on a phone

The tab bar scrolls (the row is 658 px in a 390 px screen) and does not overflow the page. "People" is cut flush at the right edge. Nothing shows that Audit log and Feeds continue off screen. Above that, a signed-in admin already has three rows: brand and email, the site nav, then these tabs, then the Zoom banner.

Fade or pad the end of the tab row so the cut-off tab is obviously scrollable.

## Order of work

1. **The phone overview.** Stop `.ovmeta` from becoming `display: contents`. Reload `/admin` at 390 px and confirm the settings line is under the cards, on one wrapping row.
2. **One nav label.** Change `login.ts` so the third item says For developers, matching the public site and admin.
3. **Quieter admin rows.** Collapse the meeting-page admin box. Shorten a capture row and a recording row to state, title, and time, with the folder and the meeting id in the small text.

Sources: the running site, `src/pages/admin.ts`, `src/pages/login.ts`.

## Status

Worked through on 28 Nov 2026.

**Done**
- Phone overview: `.ov > div:not(.ovmeta)` is the only div that becomes `display: contents`, so the settings line stays one wrapping flex row under the cards (tested at 390 px).
- Nav: the account and sign-in pages say "For developers", like every other page.
- Meeting page for an admin: the box shows Admin and Open in admin; Edit details and Delete meeting are behind "Edit or delete" (closed). The doubled period is gone.
- Captures and recordings: the state is shown once (the pill), the line under the title is the time and what became of it, and the meeting number (grouped, `843 4290 9811`), the recorder's name and the folder are a smaller second line. "transcribing 42% (transcribing)" is now "transcribing 42%". Record again is a quiet button. The replay no longer offers the manifest, which the server now refuses (security review).
- Feeds: a disabled feed leads with Edit; Run now and Delete are quiet. The review queue titles a meeting "Municipality: Title". The overview Feeds card says a feed that is off is not checked and what that means for meetings already on the site.
- Home and meeting page: lengths read "1 hour 5 min", the zone reads "Pacific Time (Canada)", and a recent update's event is one unbroken phrase after the title.
- Embed builder: "Preview here" shows the embed under the code with the options as set (the account page's CSP allows frames of its own site, nothing else); the oEmbed line is a full example for the chosen meeting.
- Admin tabs on a phone fade at the right edge, with room to scroll the last tab clear.

**Not changed**
- The three header rows an admin sees on a phone (brand, site nav, tabs) are as they were.
