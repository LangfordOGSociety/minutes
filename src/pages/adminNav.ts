// Common to the dashboard and all standalone admin pages. Keep existing deep links.
export const ADMIN_HEADER = String.raw`
<header>
  <a class="brand" href="/admin">Minutes</a>
  <a class="public-link" href="/">Public site</a>
  <span class="me" id="me"></span>
</header>
<nav class="tabs" id="tabs" aria-label="Admin">
  <a href="/admin#overview" id="nav-today">Today</a>
  <a href="/admin#captures" id="nav-meetings">Meetings</a>
  <a href="/admin/flags" id="nav-review">Review<span class="badge" id="b-flags" hidden></span></a>
  <a href="/admin#settings" id="nav-settings">Settings</a>
</nav>
<nav class="subnav" id="meeting-nav" aria-label="Meetings" hidden>
  <a href="/admin#captures">Schedule</a>
  <a href="/admin/feeds#upcoming">Upcoming</a>
  <a href="/admin#recordings">Recordings</a>
</nav>
<nav class="subnav" id="review-nav" aria-label="Review" hidden>
  <a href="/admin/flags">Transcript reports</a>
  <a href="/admin/feeds#review">Approvals<span class="badge" id="b-review" hidden></span></a>
</nav>
`;

export const ADMIN_CSS = String.raw`
.public-link { font-size: 14px; }
.tabs, .subnav { display: flex; gap: 20px; padding: 0 24px; background: var(--panel); border-bottom: 1px solid var(--line); }
.tabs a, .subnav a { display: inline-flex; align-items: center; min-height: 44px; color: var(--muted); font-weight: 600; text-decoration: none; border-bottom: 3px solid transparent; padding: 3px 4px 0; }
.tabs a:hover, .subnav a:hover { color: var(--ink); }
.tabs [aria-current], .subnav [aria-current] { color: var(--accent); border-color: currentColor; }
.subnav { background: transparent; font-size: 14px; flex-wrap: wrap; }
.subnav[hidden], .badge[hidden] { display: none; }
.badge { background: var(--accent); color: var(--panel); border-radius: 99px; padding: 1px 5px; margin-left: 4px; font-size: 12px; font-variant-numeric: tabular-nums; }
.badge.bad { background: var(--bad); }
@media (max-width: 900px) {
  header { gap: 8px; }
  .public-link { order: 2; font-size: 12px; }
  .tabs, .subnav { padding: 0 12px; gap: 8px; }
}
@media (max-width: 480px) {
  .tabs, .subnav { justify-content: space-between; padding: 0 10px; font-size: clamp(12px, 3.65vw, 15px); gap: 2px; }
  .tabs a, .subnav a { padding-inline: 1px; }
}
`;

export const ADMIN_JS = String.raw`
function syncAdminNav() {
  var path = location.pathname, hash = location.hash;
  var feeds = path === "/admin/feeds";
  var area = "settings";
  if (path === "/admin/flags" || (feeds && hash === "#review")) area = "review";
  else if (feeds && hash === "#upcoming") area = "meetings";
  else if (path === "/admin") {
    if (hash === "#captures" || hash === "#recordings") area = "meetings";
    else if (!["#people", "#signins", "#webhooks", "#audit", "#settings"].includes(hash)) area = "today";
  }
  document.getElementById("meeting-nav").hidden = area !== "meetings";
  document.getElementById("review-nav").hidden = area !== "review";
  document.querySelectorAll("#tabs a, .subnav a").forEach(function (a) {
    if (a.id === "nav-" + area || (!a.id && a.pathname === path && a.hash === hash)) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
}
window.addEventListener("hashchange", syncAdminNav);
syncAdminNav();

function setBadge(c) {
  var b = document.getElementById("b-flags"), n = c.open + (c.suggestions || 0);
  b.hidden = !n;
  b.textContent = String(n);
  b.className = "badge" + (c.private ? " bad" : "");
  b.title = n + " open reports and suggestions" + (c.private ? " including " + c.private + " about private information" : "");
}
function loadFlagBadge() {
  return api("GET", "/api/admin/flags?status=open&limit=1", undefined, true).then(function (d) {
    setBadge(d.counts);
    return d.counts;
  });
}
if (location.pathname !== "/admin" && location.pathname !== "/admin/flags") loadFlagBadge().catch(function () {});
`;
