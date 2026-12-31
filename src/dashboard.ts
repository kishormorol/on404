export function renderDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>on404 — Mission Control</title>
  <style>
    :root {
      --bg: #09090b;
      --panel: #111114;
      --panel-2: #18181c;
      --border: #27272a;
      --text: #f4f4f5;
      --muted: #a1a1aa;
      --green: #10b981;
      --amber: #f59e0b;
      --purple: #a855f7;
      --red: #ef4444;
      --blue: #3b82f6;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: var(--sans);
      font-size: 14px;
      line-height: 1.45;
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 22px;
      border-bottom: 1px solid var(--border);
      background: var(--panel);
      position: sticky;
      top: 0;
      z-index: 10;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      font-weight: 700;
      letter-spacing: -0.02em;
      font-size: 16px;
    }
    .logo {
      font-family: var(--mono);
      background: linear-gradient(135deg, #f59e0b, #10b981);
      color: #09090b;
      padding: 3px 8px;
      border-radius: 6px;
      font-weight: 800;
      font-size: 13px;
    }
    .pills { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .pill {
      font-family: var(--mono);
      font-size: 11px;
      padding: 4px 9px;
      border-radius: 999px;
      background: var(--panel-2);
      border: 1px solid var(--border);
      color: var(--muted);
    }
    .pill strong { color: var(--text); font-weight: 600; }
    .pill.live { border-color: rgba(16, 185, 129, 0.4); color: var(--green); }
    a.pill { text-decoration: none; }
    a.pill:hover { border-color: var(--text); color: var(--text); }

    .firebar {
      display: flex;
      gap: 8px;
      padding: 12px 22px;
      background: #0d0d10;
      border-bottom: 1px solid var(--border);
      align-items: center;
    }
    .firebar select, .firebar input {
      background: var(--panel-2);
      border: 1px solid var(--border);
      color: var(--text);
      padding: 7px 10px;
      border-radius: 6px;
      font-family: var(--mono);
      font-size: 12px;
    }
    .firebar input { flex: 1; }
    button {
      background: var(--panel-2);
      color: var(--text);
      border: 1px solid var(--border);
      padding: 7px 12px;
      border-radius: 6px;
      cursor: pointer;
      font-size: 12px;
      font-weight: 600;
    }
    button:hover { border-color: #52525b; }
    button.primary {
      background: var(--green);
      color: #052e16;
      border-color: var(--green);
    }
    button.primary:hover { filter: brightness(1.08); }
    button.danger { color: var(--red); border-color: rgba(239,68,68,0.35); }

    .grid {
      display: grid;
      grid-template-columns: 320px 1fr;
      min-height: calc(100vh - 108px);
    }
    .sidebar {
      border-right: 1px solid var(--border);
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 18px;
      background: #0c0c0f;
    }
    .section-title {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--muted);
      margin: 0 0 8px 0;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .list { display: flex; flex-direction: column; gap: 6px; }
    .item {
      padding: 9px 11px;
      border-radius: 8px;
      background: var(--panel);
      border: 1px solid var(--border);
      cursor: pointer;
      transition: border-color 0.12s;
    }
    .item:hover, .item.active { border-color: var(--green); }
    .item-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-family: var(--mono);
      font-size: 12px;
      font-weight: 600;
    }
    .item-sub {
      font-size: 11px;
      color: var(--muted);
      margin-top: 3px;
      display: flex;
      justify-content: space-between;
    }
    .main {
      padding: 18px 22px;
      display: flex;
      flex-direction: column;
      gap: 16px;
      overflow-x: hidden;
    }
    .tabs {
      display: flex;
      gap: 6px;
      border-bottom: 1px solid var(--border);
      padding-bottom: 10px;
    }
    .tab {
      padding: 6px 12px;
      border-radius: 6px;
      background: transparent;
      border: 1px solid transparent;
      color: var(--muted);
    }
    .tab.active {
      background: var(--panel-2);
      border-color: var(--border);
      color: var(--text);
    }
    .card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px;
    }
    .event-row {
      display: grid;
      grid-template-columns: 62px 1fr 90px 85px 60px;
      gap: 10px;
      align-items: center;
      padding: 8px 10px;
      border-bottom: 1px solid #1d1d21;
      font-family: var(--mono);
      font-size: 12px;
    }
    .event-row:last-child { border-bottom: none; }
    .badge {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      text-align: center;
    }
    .badge.native { background: rgba(16,185,129,0.16); color: var(--green); }
    .badge.compiled { background: rgba(245,158,11,0.18); color: var(--amber); }
    .badge.healed { background: rgba(168,85,247,0.18); color: var(--purple); }
    .badge.system { background: rgba(239,68,68,0.18); color: var(--red); }

    textarea.code {
      width: 100%;
      min-height: 380px;
      background: #070709;
      color: #e4e4e7;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px;
      font-family: var(--mono);
      font-size: 12px;
      line-height: 1.5;
      resize: vertical;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-family: var(--mono);
      font-size: 12px;
    }
    th, td {
      text-align: left;
      padding: 8px 10px;
      border-bottom: 1px solid var(--border);
      max-width: 260px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    th { color: var(--muted); font-weight: 600; background: var(--panel-2); }
    .row-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 10px; }
    .empty { color: var(--muted); padding: 24px; text-align: center; font-family: var(--mono); font-size: 12px; }
    .toast {
      position: fixed;
      bottom: 18px;
      right: 18px;
      background: var(--panel-2);
      border: 1px solid var(--green);
      color: var(--text);
      padding: 10px 14px;
      border-radius: 8px;
      font-family: var(--mono);
      font-size: 12px;
      display: none;
    }
    @media (max-width: 820px) {
      .grid { grid-template-columns: 1fr; }
      .sidebar { border-right: none; border-bottom: 1px solid var(--border); }
    }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <span class="logo">on404</span>
      <span>Mission Control</span>
    </div>
    <div class="pills">
      <span class="pill live" id="pill-live">● LIVE</span>
      <span class="pill" id="pill-provider">Provider: ...</span>
      <span class="pill" id="pill-xray">X-Ray: off</span>
      <span class="pill" id="pill-sse">SSE: 0</span>
      <a class="pill" href="/_404/docs" target="_blank">API Explorer ↗</a>
      <a class="pill" href="/_404/openapi.json" target="_blank">OpenAPI JSON ↗</a>
    </div>
  </header>

  <div class="firebar">
    <span style="font-family:var(--mono);font-size:12px;color:var(--muted)">Fire 404 →</span>
    <select id="fire-method">
      <option>GET</option>
      <option>POST</option>
      <option>PATCH</option>
      <option>DELETE</option>
    </select>
    <input id="fire-path" value="/api/tasks" placeholder="/api/invoices" />
    <input id="fire-body" placeholder='Optional JSON body e.g. {"title":"Ship on404"}' />
    <button class="primary" onclick="fireRequest()">Send Request</button>
  </div>

  <div class="grid">
    <aside class="sidebar">
      <div>
        <div class="section-title">
          <span>Compiled Routes</span>
          <span id="route-count">0</span>
        </div>
        <div class="list" id="routes-list"></div>
      </div>
      <div>
        <div class="section-title">
          <span>SQLite Tables</span>
          <span id="table-count">0</span>
        </div>
        <div class="list" id="tables-list"></div>
      </div>
      <div>
        <div class="section-title">
          <span>Object Storage</span>
          <span id="object-count">0</span>
        </div>
        <div class="list" id="objects-list"></div>
      </div>
    </aside>

    <main class="main">
      <div class="tabs">
        <button class="tab active" data-tab="feed" onclick="switchTab('feed')">Live Compile Feed</button>
        <button class="tab" data-tab="code" onclick="switchTab('code')">Route Code</button>
        <button class="tab" data-tab="data" onclick="switchTab('data')">SQLite Data</button>
      </div>

      <section id="tab-feed" class="card">
        <div id="events-list" class="empty">No requests yet. Hit any /api/* URL above to watch on404 compile it live.</div>
      </section>

      <section id="tab-code" class="card" style="display:none">
        <div id="code-empty" class="empty">Select a compiled route on the left to inspect, edit, lock, or refine its TypeScript code.</div>
        <div id="code-pane" style="display:none">
          <div class="row-actions">
            <strong id="code-title" style="font-family:var(--mono)"></strong>
            <button id="btn-lock" onclick="toggleLock()">🔒 Lock</button>
            <button class="primary" onclick="saveCode()">Save & Hot-Reload</button>
            <button class="danger" onclick="deleteRoute()">Delete Route</button>
          </div>
          <div class="row-actions">
            <input id="refine-input" style="flex:1;background:var(--panel-2);border:1px solid var(--border);color:var(--text);padding:7px 10px;border-radius:6px;font-family:var(--mono);font-size:12px" placeholder='Refine route e.g. "add sorting by amount desc"' />
            <button onclick="refineRoute()">Refine</button>
          </div>
          <textarea id="code-editor" class="code" spellcheck="false"></textarea>
        </div>
      </section>

      <section id="tab-data" class="card" style="display:none;overflow-x:auto">
        <div id="table-view" class="empty">Select a SQLite table on the left to inspect its live rows.</div>
      </section>
    </main>
  </div>

  <div class="toast" id="toast"></div>

  <script>
    let state = { routes: [], tables: [], events: [] };
    let selectedRouteId = null;
    let selectedTable = null;

    function toast(msg) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.style.display = 'block';
      clearTimeout(window.__t);
      window.__t = setTimeout(() => { el.style.display = 'none'; }, 2800);
    }

    function switchTab(name) {
      document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
      ['feed', 'code', 'data'].forEach(t => {
        document.getElementById('tab-' + t).style.display = t === name ? 'block' : 'none';
      });
    }

    function esc(s) {
      return String(s ?? '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
    }

    async function refreshState() {
      const res = await fetch('/_404/api/state');
      state = await res.json();
      renderState();
    }

    function renderState() {
      document.getElementById('pill-provider').innerHTML =
        'Compiler: <strong>' + esc(state.provider?.name || 'unknown') + '</strong>';
      document.getElementById('pill-xray').innerHTML = state.frontend
        ? 'X-Ray: <strong>' + state.frontend.typeNames.length + ' types · ' + state.frontend.endpointCount + ' calls</strong>'
        : 'X-Ray: <strong>off</strong>';

      document.getElementById('route-count').textContent = state.routes.length;
      document.getElementById('table-count').textContent = state.tables.length;
      document.getElementById('object-count').textContent = (state.objects || []).length;
      const totalSubs = (state.realtimeChannels || []).reduce((acc, ch) => acc + ch.subscribers, 0);
      document.getElementById('pill-sse').innerHTML = 'SSE: <strong>' + totalSubs + ' sub(s)</strong>';

      const apiPrefix = (state.config?.apiPrefix || '/api').replace(/\/+$/, '');
      const oList = document.getElementById('objects-list');
      oList.innerHTML = !(state.objects && state.objects.length)
        ? '<div class="empty">0 uploaded files</div>'
        : state.objects.map(o =>
            '<a class="item" style="display:block;text-decoration:none;color:inherit" href="' + esc(apiPrefix) + '/' + esc(o.bucket) + '/' + esc(o.id) + '" target="_blank">' +
              '<div class="item-top"><span>' + esc(o.filename) + '</span><span>' + Math.max(1, Math.round(o.sizeBytes / 1024)) + 'KB</span></div>' +
              '<div class="item-sub"><span>' + esc(o.contentType) + '</span><span>' + esc(o.bucket) + '</span></div>' +
            '</a>'
          ).join('');

      const rList = document.getElementById('routes-list');
      rList.innerHTML = state.routes.length === 0
        ? '<div class="empty">0 routes compiled yet</div>'
        : state.routes.map(r =>
            '<div class="item ' + (r.id === selectedRouteId ? 'active' : '') + '" onclick="openRoute(\\'' + esc(r.id) + '\\')">' +
              '<div class="item-top"><span>' + esc(r.basePath) + '</span><span>' + (r.locked ? '🔒' : 'v' + r.version) + '</span></div>' +
              '<div class="item-sub"><span>' + esc(r.fileName) + '</span><span>' + r.compileMs + 'ms</span></div>' +
            '</div>'
          ).join('');

      const tList = document.getElementById('tables-list');
      tList.innerHTML = state.tables.length === 0
        ? '<div class="empty">0 tables yet</div>'
        : state.tables.map(t =>
            '<div class="item ' + (t.name === selectedTable ? 'active' : '') + '" onclick="openTable(\\'' + esc(t.name) + '\\')">' +
              '<div class="item-top"><span>' + esc(t.name) + '</span><span>' + t.rowCount + ' rows</span></div>' +
              '<div class="item-sub"><span>' + t.columns.length + ' columns</span></div>' +
            '</div>'
          ).join('');

      renderEvents();
    }

    function renderEvents() {
      const eList = document.getElementById('events-list');
      if (!state.events || state.events.length === 0) {
        eList.className = 'empty';
        eList.textContent = 'No requests yet. Hit any /api/* URL above to watch on404 compile it live.';
        return;
      }
      eList.className = '';
      eList.innerHTML = state.events.map(ev =>
        '<div class="event-row">' +
          '<strong>' + esc(ev.method) + '</strong>' +
          '<div><div>' + esc(ev.path) + '</div>' + (ev.note ? '<div style="color:var(--muted);font-size:11px">' + esc(ev.note) + '</div>' : '') + '</div>' +
          '<span class="badge ' + esc(ev.source) + '">' + esc(ev.source) + '</span>' +
          '<span style="color:var(--muted);text-align:right">' + ev.durationMs + 'ms</span>' +
          '<span style="text-align:right;color:' + (ev.status >= 400 ? 'var(--red)' : 'var(--green)') + '">' + ev.status + '</span>' +
        '</div>'
      ).join('');
    }

    async function openRoute(id) {
      selectedRouteId = id;
      const res = await fetch('/_404/api/routes/' + encodeURIComponent(id) + '/code');
      const data = await res.json();
      document.getElementById('code-empty').style.display = 'none';
      document.getElementById('code-pane').style.display = 'block';
      document.getElementById('code-title').textContent = data.record.basePath + '  →  .on404/routes/' + data.record.fileName;
      document.getElementById('btn-lock').textContent = data.record.locked ? '🔓 Unlock' : '🔒 Lock';
      document.getElementById('code-editor').value = data.code;
      switchTab('code');
      renderState();
    }

    async function saveCode() {
      if (!selectedRouteId) return;
      const code = document.getElementById('code-editor').value;
      const res = await fetch('/_404/api/routes/' + encodeURIComponent(selectedRouteId) + '/code', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (!res.ok) return toast('Error: ' + (data.violations?.join(', ') || data.error));
      toast('Saved & hot-reloaded!');
      refreshState();
    }

    async function toggleLock() {
      if (!selectedRouteId) return;
      const res = await fetch('/_404/api/routes/' + encodeURIComponent(selectedRouteId) + '/lock', { method: 'POST' });
      const data = await res.json();
      document.getElementById('btn-lock').textContent = data.locked ? '🔓 Unlock' : '🔒 Lock';
      toast(data.locked ? 'Route locked' : 'Route unlocked');
      refreshState();
    }

    async function refineRoute() {
      if (!selectedRouteId) return;
      const instruction = document.getElementById('refine-input').value.trim();
      if (!instruction) return;
      toast('Refining route...');
      const res = await fetch('/_404/api/routes/' + encodeURIComponent(selectedRouteId) + '/refine', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ instruction }),
      });
      const data = await res.json();
      if (!res.ok) return toast('Refine failed: ' + data.error);
      document.getElementById('refine-input').value = '';
      toast('Route refined & hot-reloaded!');
      await openRoute(selectedRouteId);
      await refreshState();
    }

    async function deleteRoute() {
      if (!selectedRouteId) return;
      await fetch('/_404/api/routes/' + encodeURIComponent(selectedRouteId), { method: 'DELETE' });
      selectedRouteId = null;
      document.getElementById('code-pane').style.display = 'none';
      document.getElementById('code-empty').style.display = 'block';
      toast('Route deleted');
      refreshState();
    }

    async function openTable(name) {
      selectedTable = name;
      const res = await fetch('/_404/api/tables/' + encodeURIComponent(name));
      const data = await res.json();
      const el = document.getElementById('table-view');
      if (!data.rows || data.rows.length === 0) {
        el.className = 'empty';
        el.textContent = 'Table "' + name + '" has 0 rows.';
      } else {
        const cols = Object.keys(data.rows[0]);
        el.className = '';
        el.innerHTML = '<table><thead><tr>' + cols.map(c => '<th>' + esc(c) + '</th>').join('') + '</tr></thead>' +
          '<tbody>' + data.rows.map(row => '<tr>' + cols.map(c => '<td>' + esc(row[c]) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
      }
      switchTab('data');
      renderState();
    }

    async function fireRequest() {
      const method = document.getElementById('fire-method').value;
      const reqPath = document.getElementById('fire-path').value.trim();
      const bodyStr = document.getElementById('fire-body').value.trim();
      if (!reqPath) return;
      const init = { method, headers: {} };
      if (bodyStr && method !== 'GET' && method !== 'HEAD') {
        init.headers['content-type'] = 'application/json';
        init.body = bodyStr;
      }
      const res = await fetch(reqPath, init);
      const src = res.headers.get('X-On404-Source') || 'http';
      const ms = res.headers.get('X-On404-Ms') || '?';
      toast(method + ' ' + reqPath + ' → ' + res.status + ' (' + src + ', ' + ms + 'ms)');
      await refreshState();
      if (selectedTable) openTable(selectedTable);
    }

    // Live SSE updates
    const sse = new EventSource('/_404/api/events');
    sse.onmessage = () => refreshState();
    refreshState();
  </script>
</body>
</html>`;
}

export function renderApiDocsHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>on404 — Interactive API Explorer</title>
  <style>
    :root { --bg:#09090b; --panel:#111114; --border:#27272a; --text:#f4f4f5; --muted:#a1a1aa; --green:#10b981; --amber:#f59e0b; --blue:#3b82f6; --red:#ef4444; --mono:ui-monospace,SFMono-Regular,Menlo,monospace; }
    * { box-sizing:border-box; }
    body { margin:0; background:var(--bg); color:var(--text); font-family:-apple-system,BlinkMacSystemFont,Inter,sans-serif; padding:24px; max-width:960px; margin:0 auto; }
    header { display:flex; justify-content:space-between; align-items:center; margin-bottom:20px; border-bottom:1px solid var(--border); padding-bottom:14px; }
    .ep { background:var(--panel); border:1px solid var(--border); border-radius:10px; padding:14px; margin-bottom:12px; }
    .ep-head { display:flex; gap:10px; align-items:center; font-family:var(--mono); font-size:13px; }
    .m { padding:3px 8px; border-radius:6px; font-weight:700; font-size:11px; text-transform:uppercase; }
    .m.get { background:rgba(59,130,246,0.2); color:var(--blue); }
    .m.post { background:rgba(16,185,129,0.2); color:var(--green); }
    .m.patch { background:rgba(245,158,11,0.2); color:var(--amber); }
    .m.delete { background:rgba(239,68,68,0.2); color:var(--red); }
    button { background:#18181c; color:var(--text); border:1px solid var(--border); padding:6px 11px; border-radius:6px; cursor:pointer; font-size:12px; font-weight:600; }
    button:hover { border-color:var(--green); }
    .try-row { display:flex; gap:8px; align-items:center; margin-top:10px; }
    .try-row input { flex:1; background:#070709; border:1px solid var(--border); color:var(--text); padding:6px 9px; border-radius:6px; font-family:var(--mono); font-size:12px; }
    textarea.body-in { width:100%; min-height:64px; margin-top:8px; background:#070709; border:1px solid var(--border); color:var(--text); padding:8px; border-radius:6px; font-family:var(--mono); font-size:12px; resize:vertical; }
    pre { background:#070709; border:1px solid var(--border); border-radius:8px; padding:10px; font-family:var(--mono); font-size:12px; overflow:auto; max-height:260px; display:none; margin:10px 0 0; }
    a { color:var(--green); text-decoration:none; font-family:var(--mono); font-size:12px; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1 style="margin:0;font-size:20px">on404 API Explorer</h1>
      <div style="color:var(--muted);font-size:13px">Auto-generated from live compiled routes (<a href="/_404/openapi.json" target="_blank">openapi.json</a>)</div>
    </div>
    <a href="/_404">← Mission Control</a>
  </header>
  <div id="ops">Loading OpenAPI spec...</div>
  <script>
    function esc(s) {
      return String(s ?? '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
    }
    async function load() {
      const spec = await (await fetch('/_404/openapi.json')).json();
      const root = document.getElementById('ops');
      const entries = Object.entries(spec.paths || {});
      if (!entries.length) {
        root.innerHTML = '<p style="color:var(--muted)">No routes compiled yet. Hit any /api/* endpoint first.</p>';
        return;
      }
      let html = '';
      let idx = 0;
      for (const [p, methods] of entries) {
        for (const [m, info] of Object.entries(methods)) {
          const i = idx++;
          const outId = 'out-' + i;
          const pathId = 'path-' + i;
          const bodyId = 'body-' + i;
          const samplePath = p.replace('{id}', '1');
          const upper = m.toUpperCase();
          const canTry = !p.endsWith('/stream');
          const hasBody = upper === 'POST' || upper === 'PATCH' || upper === 'PUT';
          html += '<div class="ep"><div class="ep-head">' +
            '<span class="m ' + esc(m) + '">' + esc(upper) + '</span>' +
            '<strong>' + esc(p) + '</strong>' +
            '<span style="color:var(--muted)">' + esc(info.summary || '') + '</span>' +
            '</div>' +
            (canTry
              ? '<div class="try-row">' +
                  '<input id="' + pathId + '" value="' + esc(samplePath) + '" />' +
                  '<button onclick="tryIt(\\'' + upper + '\\', \\'' + pathId + '\\', \\'' + (hasBody ? bodyId : '') + '\\', \\'' + outId + '\\')">Try ' + esc(upper) + '</button>' +
                '</div>' +
                (hasBody ? '<textarea class="body-in" id="' + bodyId + '" placeholder=\\'{"name":"Example","status":"active"}\\'></textarea>' : '')
              : '') +
            '<pre id="' + outId + '"></pre></div>';
        }
      }
      root.innerHTML = html;
    }
    async function tryIt(method, pathId, bodyId, outId) {
      const targetPath = document.getElementById(pathId).value.trim();
      const el = document.getElementById(outId);
      el.style.display = 'block';
      el.textContent = method + ' ' + targetPath + '...';
      const init = { method, headers: {} };
      if (bodyId) {
        const raw = document.getElementById(bodyId).value.trim();
        if (raw) {
          init.headers['content-type'] = 'application/json';
          init.body = raw;
        }
      }
      const res = await fetch(targetPath, init);
      const text = await res.text();
      let formatted = text;
      try { formatted = JSON.stringify(JSON.parse(text), null, 2); } catch {}
      el.textContent = 'HTTP ' + res.status + ' (' + (res.headers.get('X-On404-Source') || 'http') + ', ' + (res.headers.get('X-On404-Ms') || '?') + 'ms)\\n\\n' + formatted;
    }
    load();
  </script>
</body>
</html>`;
}
