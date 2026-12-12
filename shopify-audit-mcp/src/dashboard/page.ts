// The dashboard is one self-contained page: no build step, no CDN, no external
// requests. All data comes from the same-origin /api endpoints in server.ts.
// Every value from the API is inserted with textContent, never innerHTML,
// because search queries are text typed by strangers.

export const DASHBOARD_HTML = /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SEO dashboard</title>
<style>
  :root {
    --bg: #f6f7f9; --surface: #ffffff; --border: #e3e6ea; --text: #1b1f24; --muted: #5f6873;
    --accent: #2457d6; --accent-ink: #ffffff; --good: #1d7a46; --bad: #b42318; --warn: #a15c00;
    --high-bg: #fde8e7; --med-bg: #fff3dc; --low-bg: #eef1f4; --chip: #eef1f4;
    font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #111418; --surface: #1a1e24; --border: #2c323a; --text: #e8ebef; --muted: #9aa4af;
      --accent: #6c95ff; --accent-ink: #0b1020; --good: #4cc38a; --bad: #ff7b72; --warn: #e3a64a;
      --high-bg: #3a1d1b; --med-bg: #3a2d14; --low-bg: #262b32; --chip: #262b32;
    }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font-size: 14px; line-height: 1.45; }
  header { background: var(--surface); border-bottom: 1px solid var(--border); padding: 14px 24px;
    display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
  header h1 { font-size: 18px; margin: 0; }
  header .meta { color: var(--muted); font-size: 13px; display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
  header .spacer { flex: 1; }
  .badge { border-radius: 999px; padding: 2px 9px; font-size: 12px; background: var(--chip); }
  .badge.live { color: var(--good); } .badge.mock { color: var(--warn); }
  main { max-width: 1280px; margin: 0 auto; padding: 20px 24px 48px; }
  .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 20px; }
  .tile { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
  .tile .label { color: var(--muted); font-size: 12px; }
  .tile .value { font-size: 26px; font-weight: 600; margin-top: 2px; font-variant-numeric: tabular-nums; }
  .tile .delta { font-size: 12px; margin-top: 2px; color: var(--muted); }
  .delta.up { color: var(--good); } .delta.down { color: var(--bad); }
  .grid { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 20px; align-items: start; }
  @media (max-width: 960px) { .grid { grid-template-columns: 1fr; } }
  section.card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 16px; margin-bottom: 20px; }
  section.card h2 { font-size: 15px; margin: 0 0 12px; display: flex; align-items: center; gap: 8px; }
  section.card h2 .count { color: var(--muted); font-weight: 400; }
  .tabs { display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: 12px; align-items: center; }
  .tabs button { border: 1px solid var(--border); background: transparent; color: var(--text); border-radius: 999px;
    padding: 4px 12px; cursor: pointer; font: inherit; font-size: 13px; }
  .tabs button[aria-pressed="true"] { background: var(--text); color: var(--surface); border-color: var(--text); }
  .tabs select { margin-left: auto; }
  select, input[type=text], textarea { font: inherit; color: var(--text); background: var(--surface);
    border: 1px solid var(--border); border-radius: 6px; padding: 5px 8px; }
  button.primary, button.secondary, button.danger { font: inherit; border-radius: 6px; padding: 6px 14px; cursor: pointer; border: 1px solid transparent; }
  button.primary { background: var(--accent); color: var(--accent-ink); }
  button.secondary { background: transparent; color: var(--text); border-color: var(--border); }
  button.danger { background: transparent; color: var(--bad); border-color: var(--border); }
  button:disabled { opacity: .55; cursor: default; }
  .task { border: 1px solid var(--border); border-radius: 8px; padding: 12px 14px; margin-bottom: 10px; }
  .task .top { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; font-size: 12px; color: var(--muted); }
  .pill { border-radius: 4px; padding: 1px 7px; font-size: 12px; font-weight: 600; color: var(--text); }
  .pill.high { background: var(--high-bg); } .pill.medium { background: var(--med-bg); } .pill.low { background: var(--low-bg); }
  .chip { background: var(--chip); border-radius: 4px; padding: 1px 7px; color: var(--text); }
  .task h3 { font-size: 14px; margin: 6px 0 4px; }
  .task .path { font-family: ui-monospace, Menlo, monospace; font-size: 12px; color: var(--muted); }
  .task details { margin-top: 8px; }
  .task summary { cursor: pointer; color: var(--accent); font-size: 13px; }
  .task .brief { margin: 8px 0; white-space: pre-wrap; }
  .task ul { margin: 4px 0 8px 18px; padding: 0; color: var(--muted); }
  .task .actions { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; align-items: center; }
  .task .actions input { flex: 1; min-width: 180px; }
  .task .result { margin-top: 8px; font-size: 13px; }
  .empty { color: var(--muted); padding: 18px 4px; text-align: center; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th { text-align: left; color: var(--muted); font-weight: 500; padding: 4px 6px; border-bottom: 1px solid var(--border); }
  td { padding: 6px; border-bottom: 1px solid var(--border); vertical-align: top; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  td .sub { display: block; color: var(--muted); font-size: 12px; font-family: ui-monospace, Menlo, monospace; word-break: break-all; }
  .buckets { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .buckets div { background: var(--chip); border-radius: 8px; padding: 8px 10px; }
  .buckets b { display: block; font-size: 18px; font-variant-numeric: tabular-nums; }
  .buckets span { font-size: 12px; color: var(--muted); }
  textarea { width: 100%; min-height: 120px; font-family: ui-monospace, Menlo, monospace; font-size: 12px; }
  .hint { color: var(--muted); font-size: 12px; margin: 6px 0; }
  #toast { position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); background: var(--text); color: var(--surface);
    padding: 8px 16px; border-radius: 8px; font-size: 13px; opacity: 0; transition: opacity .2s; pointer-events: none; }
  #toast.show { opacity: 1; }
  .reviewer { display: flex; gap: 6px; align-items: center; color: var(--muted); font-size: 13px; }
  .reviewer input { width: 120px; }
</style>
</head>
<body>
<header>
  <h1 id="store">SEO dashboard</h1>
  <div class="meta" id="meta"></div>
  <div class="spacer"></div>
  <label class="reviewer">Reviewing as <input type="text" id="reviewer" placeholder="your name"></label>
  <button class="primary" id="run-audit">Run SEO audit</button>
</header>
<main>
  <div class="tiles" id="tiles"></div>
  <div class="grid">
    <div>
      <section class="card">
        <h2>Agent tasks <span class="count" id="task-count"></span></h2>
        <div class="tabs" id="status-tabs"></div>
        <div id="tasks"></div>
      </section>
    </div>
    <div>
      <section class="card">
        <h2>Where you rank</h2>
        <div class="buckets" id="buckets"></div>
      </section>
      <section class="card">
        <h2>Close to page one <span class="count">positions 8–20</span></h2>
        <div id="striking"></div>
      </section>
      <section class="card">
        <h2>Biggest moves <span class="count" id="moves-note"></span></h2>
        <div id="moves"></div>
      </section>
      <section class="card">
        <h2>Top keywords by clicks</h2>
        <div id="top"></div>
      </section>
      <section class="card">
        <h2>Target keywords</h2>
        <p class="hint">One per line. Add a page after a pipe to pin it, e.g. <code>car show sign | /products/custom-car-show-board</code></p>
        <textarea id="targets" spellcheck="false"></textarea>
        <div style="margin-top:8px"><button class="secondary" id="save-targets">Save targets</button></div>
      </section>
    </div>
  </div>
</main>
<div id="toast" role="status" aria-live="polite"></div>
<script>
(() => {
  const STATUSES = [
    ["pending", "Needs review"], ["approved", "Approved"], ["claimed", "In progress"],
    ["done", "Done"], ["failed", "Failed"], ["rejected", "Rejected"],
  ];
  const TYPES = { "product-feed": "Product feed", content: "Content", backlinks: "Backlinks", "on-page": "On-page", technical: "Technical" };
  const token = new URLSearchParams(location.hash.slice(1)).get("token") || sessionStorage.getItem("dashToken") || "";
  if (token) { sessionStorage.setItem("dashToken", token); history.replaceState(null, "", location.pathname); }

  const state = { status: "pending", type: "", tasks: [] };
  const $ = (id) => document.getElementById(id);
  const reviewer = $("reviewer");
  reviewer.value = localStorage.getItem("dashReviewer") || "";
  reviewer.addEventListener("change", () => localStorage.setItem("dashReviewer", reviewer.value.trim()));

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }
  const fmt = (n) => Number(n).toLocaleString();
  const pct = (n) => (n * 100).toFixed(1) + "%";

  let toastTimer;
  function toast(msg) {
    const t = $("toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 3000);
  }

  async function api(method, path, body) {
    const headers = {};
    if (token) headers["x-dashboard-token"] = token;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data;
  }

  function delta(current, previous, { lowerIsBetter = false, digits = 0 } = {}) {
    if (previous === undefined || previous === null) return el("div", { class: "delta" }, "No earlier snapshot yet");
    const d = current - previous;
    if (Math.abs(d) < Math.pow(10, -digits) / 2) return el("div", { class: "delta" }, "No change vs last snapshot");
    const better = lowerIsBetter ? d < 0 : d > 0;
    const sign = d > 0 ? "+" : "−";
    return el("div", { class: "delta " + (better ? "up" : "down") },
      sign + Math.abs(d).toFixed(digits) + " vs last snapshot");
  }

  function renderSummary(s) {
    $("store").textContent = s.store;
    document.title = "SEO · " + s.store;
    const meta = $("meta"); meta.replaceChildren(
      el("span", { class: "badge " + s.dataSource.searchConsole }, "Search Console: " + s.dataSource.searchConsole),
      el("span", { class: "badge " + s.dataSource.shopify }, "Shopify: " + s.dataSource.shopify),
      el("span", {}, s.lastAudit
        ? "Last audit " + new Date(s.lastAudit.createdAt).toLocaleString() + " · data " + s.lastAudit.startDate + " to " + s.lastAudit.endDate
        : "No audit yet. Run one to load rankings."),
    );

    const r = s.report, t = r.totals, p = t && t.previous;
    const tile = (label, value, d) => el("div", { class: "tile" }, el("div", { class: "label" }, label), el("div", { class: "value" }, value), d);
    $("tiles").replaceChildren(...(t ? [
      tile("Clicks", fmt(t.clicks), delta(t.clicks, p && p.clicks)),
      tile("Impressions", fmt(t.impressions), delta(t.impressions, p && p.impressions)),
      tile("Click-through rate", pct(t.ctr), el("div", { class: "delta" }, "Clicks ÷ impressions")),
      tile("Avg position", t.averagePosition.toFixed(1), delta(t.averagePosition, p && p.averagePosition, { lowerIsBetter: true, digits: 1 })),
      tile("Keywords", fmt(t.keywords), el("div", { class: "delta" }, "Queries with impressions")),
      tile("Tasks to review", fmt(r.tasks.byStatus.pending || 0), el("div", { class: "delta" }, fmt(r.tasks.byStatus.approved || 0) + " approved, waiting for an agent")),
    ] : [tile("Tasks to review", fmt(r.tasks.byStatus.pending || 0), el("div", { class: "delta" }, "Run an audit to see rankings"))]));

    const b = r.positionBuckets;
    $("buckets").replaceChildren(...(b ? [
      ["Top 3", b.top3], ["4–10", b.top10], ["11–20", b.top20], ["Past 20", b.beyond20],
    ].map(([label, n]) => el("div", {}, el("b", {}, fmt(n)), el("span", {}, label))) : [el("div", { class: "empty" }, "No data")]));

    $("striking").replaceChildren(keywordTable(r.strikingDistance, "Nothing in positions 8–20 right now."));
    $("top").replaceChildren(keywordTable(r.topKeywords, "No keyword data yet."));

    const moves = [...r.biggestGains.slice(0, 5), ...r.biggestDrops.slice(0, 5)];
    $("moves-note").textContent = r.comparedTo ? "vs " + r.comparedTo.startDate + " to " + r.comparedTo.endDate : "";
    $("moves").replaceChildren(moves.length ? el("table", {},
      el("thead", {}, el("tr", {}, el("th", {}, "Keyword"), el("th", { class: "num" }, "Was"), el("th", { class: "num" }, "Now"), el("th", { class: "num" }, "Change"))),
      el("tbody", {}, moves.map((m) => el("tr", {},
        el("td", {}, m.query, el("span", { class: "sub" }, m.path)),
        el("td", { class: "num" }, m.previousPosition.toFixed(1)),
        el("td", { class: "num" }, m.position.toFixed(1)),
        el("td", { class: "num" }, el("span", { class: "delta " + (m.change > 0 ? "up" : "down") }, (m.change > 0 ? "▲ " : "▼ ") + Math.abs(m.change).toFixed(1))),
      ))),
    ) : el("div", { class: "empty" }, r.comparedTo ? "No keyword moved much." : "Movement shows after the second audit."));
  }

  function keywordTable(rows, emptyText) {
    if (!rows.length) return el("div", { class: "empty" }, emptyText);
    return el("table", {},
      el("thead", {}, el("tr", {}, el("th", {}, "Keyword"), el("th", { class: "num" }, "Position"), el("th", { class: "num" }, "Clicks"), el("th", { class: "num" }, "Impr."), el("th", { class: "num" }, "CTR"))),
      el("tbody", {}, rows.map((k) => el("tr", {},
        el("td", {}, k.query, el("span", { class: "sub" }, k.path)),
        el("td", { class: "num" }, k.position.toFixed(1)),
        el("td", { class: "num" }, fmt(k.clicks)),
        el("td", { class: "num" }, fmt(k.impressions)),
        el("td", { class: "num" }, pct(k.ctr)),
      ))));
  }

  function renderTabs(counts) {
    const typeSelect = el("select", { "aria-label": "Task type", onchange: (e) => { state.type = e.target.value; loadTasks(); } },
      el("option", { value: "" }, "All types"),
      Object.entries(TYPES).map(([v, label]) => el("option", { value: v, selected: state.type === v }, label)));
    $("status-tabs").replaceChildren(
      ...STATUSES.map(([s, label]) => el("button", {
        "aria-pressed": String(state.status === s),
        onclick: () => { state.status = s; loadTasks(); },
      }, label + (counts[s] ? " (" + counts[s] + ")" : ""))),
      typeSelect,
    );
  }

  function safeLink(url) {
    try { const u = new URL(url); return u.protocol === "https:" || u.protocol === "http:" ? u.href : null; } catch { return null; }
  }

  function taskCard(t) {
    const card = el("div", { class: "task" });
    const note = el("input", { type: "text", placeholder: "Why? (optional, saved with the task)", hidden: true, "aria-label": "Rejection note" });
    let rejecting = false;

    async function act(action) {
      for (const b of card.querySelectorAll("button")) b.disabled = true;
      try {
        await api("POST", "/api/tasks/" + encodeURIComponent(t.id) + "/" + action, {
          reviewedBy: reviewer.value.trim() || undefined,
          note: action === "reject" ? note.value.trim() || undefined : undefined,
        });
        toast(action === "approve" ? "Approved. An agent can pick it up now." : "Rejected. It won't come back for 30 days.");
        await refresh();
      } catch (e) {
        toast("Couldn't " + action + ": " + e.message);
        for (const b of card.querySelectorAll("button")) b.disabled = false;
      }
    }

    const actions = [];
    if (t.status === "pending" || t.status === "failed") {
      actions.push(el("button", { class: "primary", onclick: () => act("approve") }, t.status === "failed" ? "Approve again" : "Approve"));
    }
    if (t.status === "pending" || t.status === "approved" || t.status === "failed") {
      const rejectBtn = el("button", { class: "danger", onclick: () => {
        if (!rejecting) { rejecting = true; note.hidden = false; note.focus(); rejectBtn.textContent = "Confirm reject"; return; }
        act("reject");
      } }, "Reject");
      actions.push(rejectBtn, note);
    }

    const link = t.resultUrl && safeLink(t.resultUrl);
    // append() would print null as text, so drop empty parts first.
    card.append(...[
      el("div", { class: "top" },
        el("span", { class: "pill " + t.priority }, t.priority[0].toUpperCase() + t.priority.slice(1)),
        el("span", { class: "chip" }, TYPES[t.type] || t.type),
        el("span", {}, "~" + fmt(t.estimatedMonthlyClicks) + " clicks/mo"),
        el("span", {}, "· " + new Date(t.createdAt).toLocaleDateString()),
        t.claimedBy ? el("span", {}, "· claimed by " + t.claimedBy) : null,
        t.reviewedBy ? el("span", {}, "· reviewed by " + t.reviewedBy) : null,
      ),
      el("h3", {}, t.title),
      el("div", { class: "path" }, t.targetPath),
      el("details", {},
        el("summary", {}, "Brief and evidence"),
        el("p", { class: "brief" }, t.brief),
        el("div", {}, el("b", {}, "Keywords: "), t.keywords.join(", ")),
        el("ul", {}, t.evidence.map((e) => el("li", {}, e))),
      ),
      t.reviewNote ? el("div", { class: "result" }, el("b", {}, "Review note: "), t.reviewNote) : null,
      t.resultSummary ? el("div", { class: "result" }, el("b", {}, "Result: "), t.resultSummary, link ? " " : null,
        link ? el("a", { href: link, target: "_blank", rel: "noopener noreferrer" }, "Open") : null) : null,
      actions.length ? el("div", { class: "actions" }, actions) : null,
    ].filter(Boolean));
    return card;
  }

  async function loadTasks() {
    const all = await api("GET", "/api/tasks");
    const counts = {};
    for (const t of all) counts[t.status] = (counts[t.status] || 0) + 1;
    renderTabs(counts);
    const shown = all.filter((t) => t.status === state.status && (!state.type || t.type === state.type));
    $("task-count").textContent = all.length ? fmt(all.length) + " total" : "";
    $("tasks").replaceChildren(...(shown.length ? shown.map(taskCard)
      : [el("div", { class: "empty" }, state.status === "pending" ? "Nothing waiting for review." : "No tasks here.")]));
  }

  async function loadTargets() {
    const targets = await api("GET", "/api/targets");
    $("targets").value = targets.map((t) => t.path ? t.keyword + " | " + t.path : t.keyword).join("\\n");
  }

  async function refresh() {
    const [summary] = await Promise.all([api("GET", "/api/summary"), loadTasks()]);
    renderSummary(summary);
  }

  $("run-audit").addEventListener("click", async (e) => {
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = "Running…";
    try {
      const r = await api("POST", "/api/audit", {});
      toast(r.newTasks + " new task" + (r.newTasks === 1 ? "" : "s") + " drafted, " + r.report.skippedDuplicates + " already queued.");
      state.status = "pending";
      await refresh();
    } catch (err) { toast("Audit failed: " + err.message); }
    btn.disabled = false; btn.textContent = "Run SEO audit";
  });

  $("save-targets").addEventListener("click", async () => {
    const targets = $("targets").value.split("\\n").map((line) => line.trim()).filter(Boolean).map((line) => {
      const [keyword, path] = line.split("|").map((x) => x.trim());
      return path ? { keyword, path } : { keyword };
    });
    try { await api("PUT", "/api/targets", { targets }); toast("Saved " + targets.length + " target keywords. They apply from the next audit."); await loadTargets(); }
    catch (err) { toast("Couldn't save: " + err.message); }
  });

  Promise.all([refresh(), loadTargets()]).catch((err) => {
    $("tasks").replaceChildren(el("div", { class: "empty" }, "Couldn't load: " + err.message));
  });
})();
</script>
</body>
</html>
`;
