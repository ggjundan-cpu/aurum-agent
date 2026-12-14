/* Dazxneltraz Agent — klien chat publik. Semua permintaan AI lewat proxy server (/api/chat, /api/media).
   Tidak ada Base URL/API key di sisi klien; konfigurasi provider hanya di /admin.html. */
(() => {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const LS = { sessions: "dz.sessions.v2", current: "dz.current.v2", settings: "dz.settings.v2", draft: "dz.draft.v2" };
  const MAX_CTX = 40;
  const MAX_IMAGES = 6;
  const MAX_FILES = 8;
  const MAX_FILE_CHARS = 200000;
  const IMG_MAX_DIM = 1600;
  const POLL_MS = 5000;
  const POLL_MAX_MS = 20 * 60 * 1000;
  const MODES = {
    chat: { label: "Chat", icon: '<path d="M4 5h16v11H8l-4 4z"/>', ph: "Tanya apa saja, kirim foto atau file…" },
    image: { label: "Foto", icon: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-8 8"/>', ph: "Deskripsikan foto yang ingin dibuat…" },
    video: { label: "Video", icon: '<rect x="3" y="6" width="13" height="12" rx="2.5"/><path d="m16 10 5-3v10l-5-3"/>', ph: "Deskripsikan video yang ingin dibuat…" },
    audio: { label: "Lagu", icon: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>', ph: "Deskripsikan lagu/audio (genre, mood, lirik)…" },
  };

  const el = {
    app: $("#app"), side: $("#side"), scrim: $("#scrim"), sessions: $("#sessions"), search: $("#searchSessions"),
    newChat: $("#newChat"), newChatTop: $("#newChatTop"), openSide: $("#openSide"), closeSide: $("#closeSide"),
    title: $("#chatTitle"), conn: $("#connBadge"), thread: $("#thread"), messages: $("#messages"), toBottom: $("#toBottom"),
    composer: $("#composer"), input: $("#input"), send: $("#sendBtn"), pending: $("#pending"),
    photoBtn: $("#photoBtn"), fileBtn: $("#fileBtn"), photoInput: $("#photoInput"), fileInput: $("#fileInput"),
    modeBtn: $("#modeBtn"), modePop: $("#modePop"), modeList: $("#modeList"), modeLabel: $("#modeLabel"), modeIcon: $("#modeIcon"),
    modelBtn: $("#modelBtn"), modelPop: $("#modelPop"), modelList: $("#modelList"), modelSearch: $("#modelSearch"), modelLabel: $("#modelLabel"),
    think: $("#thinkToggle"), settingsBtn: $("#settingsBtn"), settings: $("#settings"), settingsForm: $("#settingsForm"),
    setSystem: $("#setSystem"), setThink: $("#setThink"), storageInfo: $("#storageInfo"), wipeAll: $("#wipeAll"),
    closeSettings: $("#closeSettings"), cancelSettings: $("#cancelSettings"),
    lb: $("#lightbox"), lbImg: $("#lbImg"), lbZoom: $("#lbZoom"), lbClose: $("#lbClose"), lbDownload: $("#lbDownload"),
    toasts: $("#toasts"),
  };

  // ------------------------------------------------------------------ state
  let sessions = [];
  let currentId = null;
  let settings = { system: "", deepDefault: false, models: { chat: "", image: "", video: "", audio: "" } };
  let deep = false;
  let mode = "chat";
  let pending = [];
  let busy = false;
  let controller = null;
  let models = [];
  let modelsError = "";
  const pollers = new Map();

  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtSize = (n) => (n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(1) + " MB");
  const icon = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
  const I = {
    copy: icon('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>'),
    check: icon('<path d="m5 12 5 5 9-11"/>'),
    down: icon('<path d="M12 4v11m0 0-4-4m4 4 4-4M5 19h14"/>'),
    redo: icon('<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>'),
    trash: icon('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
    edit: icon('<path d="M4 20h4L19 9l-4-4L4 16z"/>'),
    x: icon('<path d="M6 6l12 12M18 6 6 18"/>'),
    file: icon('<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/>'),
    bulb: icon('<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1.1 2V16h5v-.2c.1-.8.5-1.5 1.1-2A6 6 0 0 0 12 3z"/>'),
    chev: icon('<path d="m7 10 5 5 5-5"/>'),
    zoom: icon('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2M11 8v6M8 11h6"/>'),
  };

  function toast(msg, type = "") {
    const t = document.createElement("div");
    t.className = "toast " + type;
    t.textContent = msg;
    el.toasts.appendChild(t);
    setTimeout(() => t.remove(), type === "err" ? 6000 : 3200);
  }

  // ------------------------------------------------------------------ storage
  function load() {
    try { sessions = JSON.parse(localStorage.getItem(LS.sessions) || "[]"); } catch { sessions = []; }
    if (!Array.isArray(sessions)) sessions = [];
    sessions = sessions.filter((s) => s && s.id && Array.isArray(s.messages));
    try { settings = { ...settings, ...JSON.parse(localStorage.getItem(LS.settings) || "{}") }; } catch { /* default */ }
    settings.models = { chat: "", image: "", video: "", audio: "", ...(settings.models || {}) };
    currentId = localStorage.getItem(LS.current) || null;
    if (!sessions.find((s) => s.id === currentId)) currentId = sessions[0] ? sessions[0].id : null;
    deep = !!settings.deepDefault;
  }

  // Jika kuota penuh: buang data gambar dari pesan terlama (selain sesi aktif lebih dulu) lalu coba lagi.
  function shrinkOnce() {
    const order = [...sessions].sort((a, b) => (a.id === currentId) - (b.id === currentId) || a.updatedAt - b.updatedAt);
    for (const s of order) {
      for (const m of s.messages) {
        if (Array.isArray(m.images) && m.images.some(Boolean)) {
          m.images = m.images.map(() => null);
          m.imagesDropped = true;
          return true;
        }
      }
    }
    for (const s of order) {
      for (const m of s.messages) {
        if (Array.isArray(m.files) && m.files.some((f) => f.text && f.text.length > 2000)) {
          m.files = m.files.map((f) => ({ ...f, text: f.text ? f.text.slice(0, 2000) : "", truncated: true }));
          return true;
        }
      }
    }
    if (sessions.length > 1) {
      const oldest = order[0];
      if (oldest.id !== currentId) {
        sessions = sessions.filter((s) => s.id !== oldest.id);
        return true;
      }
    }
    return false;
  }
  let saveTimer = null;
  function persistNow() {
    clearTimeout(saveTimer);
    for (let i = 0; i < 200; i++) {
      try {
        localStorage.setItem(LS.sessions, JSON.stringify(sessions));
        localStorage.setItem(LS.current, currentId || "");
        return;
      } catch (e) {
        if (!shrinkOnce()) { toast("Penyimpanan lokal penuh; sebagian riwayat tidak tersimpan.", "err"); return; }
      }
    }
  }
  const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(persistNow, 250); };
  function saveSettings() {
    try { localStorage.setItem(LS.settings, JSON.stringify(settings)); } catch { toast("Gagal menyimpan preferensi.", "err"); }
  }
  window.addEventListener("beforeunload", persistNow);
  document.addEventListener("visibilitychange", () => { if (document.hidden) persistNow(); });

  const current = () => sessions.find((s) => s.id === currentId) || null;
  function ensureSession() {
    let s = current();
    if (!s) {
      s = { id: uid(), title: "Chat baru", messages: [], createdAt: Date.now(), updatedAt: Date.now() };
      sessions.unshift(s);
      currentId = s.id;
    }
    return s;
  }

  // ------------------------------------------------------------------ sidebar
  function renderSessions() {
    const q = el.search.value.trim().toLowerCase();
    const list = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)
      .filter((s) => !q || s.title.toLowerCase().includes(q) || s.messages.some((m) => (m.content || "").toLowerCase().includes(q)));
    el.sessions.innerHTML = "";
    if (!list.length) {
      el.sessions.innerHTML = `<div class="sess-empty">${q ? "Tidak ada chat yang cocok." : "Belum ada riwayat chat."}</div>`;
      return;
    }
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const groups = [["Hari ini", (t) => t >= startToday], ["7 hari terakhir", (t) => t >= startToday - 6 * 864e5], ["Lebih lama", () => true]];
    const used = new Set();
    for (const [name, test] of groups) {
      const items = list.filter((s) => !used.has(s.id) && test(s.updatedAt));
      if (!items.length) continue;
      const h = document.createElement("div");
      h.className = "sess-group";
      h.textContent = name;
      el.sessions.appendChild(h);
      for (const s of items) {
        used.add(s.id);
        const row = document.createElement("div");
        row.className = "sess" + (s.id === currentId ? " on" : "");
        const t = document.createElement("button");
        t.className = "sess-t";
        t.textContent = s.title || "Chat baru";
        t.title = s.title;
        t.onclick = () => { switchSession(s.id); closeSide(); };
        const a = document.createElement("div");
        a.className = "sess-a";
        a.innerHTML = `<button title="Ganti nama" aria-label="Ganti nama">${I.edit}</button><button title="Hapus" aria-label="Hapus">${I.trash}</button>`;
        a.children[0].onclick = () => {
          const v = prompt("Nama chat:", s.title);
          if (v && v.trim()) { s.title = v.trim().slice(0, 80); persist(); renderSessions(); if (s.id === currentId) el.title.textContent = s.title; }
        };
        a.children[1].onclick = () => {
          if (!confirm(`Hapus chat "${s.title}"?`)) return;
          sessions = sessions.filter((x) => x.id !== s.id);
          if (currentId === s.id) currentId = sessions[0] ? sessions[0].id : null;
          persistNow();
          renderAll();
        };
        row.append(t, a);
        el.sessions.appendChild(row);
      }
    }
  }
  function switchSession(id) {
    if (busy) stop();
    currentId = id;
    persist();
    renderAll();
  }
  function newChat() {
    if (busy) stop();
    const s = current();
    if (s && !s.messages.length) { el.input.focus(); closeSide(); return; }
    currentId = null;
    renderAll();
    closeSide();
    el.input.focus();
  }
  const openSide = () => el.app.classList.add("side-open");
  const closeSide = () => el.app.classList.remove("side-open");

  // ------------------------------------------------------------------ markdown & code
  const LANG_EXT = {
    javascript: "js", js: "js", mjs: "mjs", cjs: "cjs", jsx: "jsx", typescript: "ts", ts: "ts", tsx: "tsx", python: "py", py: "py",
    html: "html", xml: "xml", svg: "svg", css: "css", scss: "scss", sass: "sass", less: "less", json: "json", jsonc: "json",
    bash: "sh", sh: "sh", shell: "sh", zsh: "sh", console: "sh", powershell: "ps1", ps1: "ps1", bat: "bat", cmd: "bat",
    java: "java", c: "c", h: "h", cpp: "cpp", "c++": "cpp", hpp: "hpp", csharp: "cs", cs: "cs", go: "go", golang: "go",
    rust: "rs", rs: "rs", php: "php", ruby: "rb", rb: "rb", kotlin: "kt", kt: "kt", swift: "swift", sql: "sql", yaml: "yml",
    yml: "yml", toml: "toml", ini: "ini", markdown: "md", md: "md", dart: "dart", lua: "lua", r: "r", perl: "pl", scala: "scala",
    vue: "vue", svelte: "svelte", graphql: "graphql", env: "env", text: "txt", plaintext: "txt", txt: "txt", csv: "csv",
    dockerfile: "Dockerfile", docker: "Dockerfile", makefile: "Makefile", make: "Makefile", nginx: "conf", elixir: "ex", haskell: "hs",
  };
  const FILE_RE = /^[\w@][\w.\-\/@]*\.[A-Za-z0-9]{1,10}$|^(Dockerfile|Makefile|Procfile|\.env(\.\w+)?|\.gitignore)$/;

  function detectFilename(pre, code, lang, idx) {
    const firstLine = code.split("\n", 1)[0].trim();
    const m = firstLine.match(/^(?:\/\/|#|--|;|\/\*|<!--)\s*(?:file(?:name)?\s*[:=]\s*)?([\w.\-\/@]+\.[A-Za-z0-9]{1,10})\s*(?:\*\/|-->)?$/i);
    if (m && FILE_RE.test(m[1])) return m[1].split("/").pop();
    let prev = pre.parentElement && pre.parentElement.classList.contains("code") ? pre.parentElement.previousElementSibling : pre.previousElementSibling;
    if (prev && /^(P|H\d|LI|STRONG)$/.test(prev.tagName)) {
      const cands = [...prev.querySelectorAll("code, strong, em")].map((x) => x.textContent.trim().replace(/[:：]$/, ""));
      const txt = prev.textContent.trim().replace(/[:：]\s*$/, "");
      cands.push(txt.split(/\s+/).pop());
      for (const c of cands.reverse()) if (c && c.length < 120 && FILE_RE.test(c)) return c.split("/").pop();
    }
    const ext = LANG_EXT[(lang || "").toLowerCase()] || "txt";
    if (ext === "Dockerfile" || ext === "Makefile") return ext;
    return `dazxneltraz-${idx + 1}.${ext}`;
  }

  function downloadText(name, text, type = "text/plain") {
    const blob = new Blob([text], { type: type + ";charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  async function copyText(text, btn) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch { /* abaikan */ }
      ta.remove();
    }
    if (btn) {
      const old = btn.innerHTML;
      btn.innerHTML = I.check + (btn.dataset.label ? "<span>Tersalin</span>" : "");
      setTimeout(() => { btn.innerHTML = old; }, 1400);
    }
  }

  function renderMarkdown(target, text, live) {
    let html;
    if (window.marked && window.DOMPurify) {
      try {
        html = DOMPurify.sanitize(marked.parse(text, { gfm: true, breaks: false }), { ADD_ATTR: ["target"] });
      } catch {
        html = "<p>" + esc(text).replace(/\n/g, "<br>") + "</p>";
      }
    } else {
      html = "<p>" + esc(text).replace(/\n/g, "<br>") + "</p>";
    }
    target.innerHTML = html;
    target.querySelectorAll("a[href]").forEach((a) => { a.target = "_blank"; a.rel = "noopener noreferrer"; });
    target.querySelectorAll("pre > code").forEach((code, idx) => {
      const pre = code.parentElement;
      const lang = ((code.className.match(/language-([\w+#.-]+)/) || [])[1] || "").toLowerCase();
      const raw = code.textContent.replace(/\n$/, "");
      const name = detectFilename(pre, raw, lang, idx);
      const wrap = document.createElement("div");
      wrap.className = "code";
      const head = document.createElement("div");
      head.className = "code-head";
      head.innerHTML = `<span class="lang"><b>${esc(name)}</b>${lang ? " · " + esc(lang) : ""}</span>`;
      const cBtn = document.createElement("button");
      cBtn.type = "button";
      cBtn.className = "code-btn";
      cBtn.dataset.label = "1";
      cBtn.innerHTML = I.copy + "<span>Salin</span>";
      cBtn.onclick = () => copyText(raw, cBtn);
      const dBtn = document.createElement("button");
      dBtn.type = "button";
      dBtn.className = "code-btn";
      dBtn.innerHTML = I.down + "<span>Unduh File</span>";
      dBtn.title = "Unduh sebagai " + name;
      dBtn.onclick = () => downloadText(name, raw + "\n");
      head.append(cBtn, dBtn);
      pre.replaceWith(wrap);
      wrap.append(head, pre);
      if (!live && window.hljs) {
        try {
          if (lang && hljs.getLanguage(lang)) code.innerHTML = hljs.highlight(raw, { language: lang, ignoreIllegals: true }).value;
          else if (raw.length < 20000) code.innerHTML = hljs.highlightAuto(raw).value;
          code.classList.add("hljs");
        } catch { /* biarkan polos */ }
      }
    });
  }

  // Pisahkan <think>…</think> dari jawaban akhir (mendukung tag yang belum ditutup saat streaming).
  function splitThink(raw) {
    let think = "";
    let answer = "";
    let open = false;
    let rest = String(raw || "");
    const re = /<think(?:ing)?>/i;
    while (rest) {
      const m = rest.match(re);
      if (!m) { answer += rest; break; }
      answer += rest.slice(0, m.index);
      rest = rest.slice(m.index + m[0].length);
      const c = rest.match(/<\/think(?:ing)?>/i);
      if (!c) { think += rest; open = true; break; }
      think += rest.slice(0, c.index) + "\n";
      rest = rest.slice(c.index + c[0].length);
    }
    return { think: think.trim(), answer: answer.replace(/^\s+/, ""), open };
  }

  // ------------------------------------------------------------------ render messages
  function renderWelcome() {
    el.messages.innerHTML = `
      <div class="welcome">
        <div class="mark">D</div>
        <h2>Halo, saya <span>Dazxneltraz Agent</span></h2>
        <p>Asisten AI untuk menulis kode, menganalisis foto & file, berpikir mendalam, hingga membuat foto, video, dan lagu.</p>
        <div class="starters">
          <button class="starter" data-p="Buatkan landing page HTML + CSS modern untuk toko kopi, lengkap dalam satu file index.html."><b>Buat landing page</b>HTML + CSS siap unduh</button>
          <button class="starter" data-p="Jelaskan perbedaan async/await dan Promise di JavaScript beserta contoh kode yang jelas."><b>Jelaskan konsep</b>async/await vs Promise</button>
          <button class="starter" data-mode="image" data-p="Ilustrasi kota futuristik saat senja dengan nuansa emas, sinematik, detail tinggi."><b>Generate foto</b>Kota futuristik senja</button>
          <button class="starter" data-deep="1" data-p="Rancang arsitektur backend untuk aplikasi chat real-time skala 1 juta pengguna. Jelaskan trade-off-nya."><b>Deep Thinking</b>Rancang arsitektur sistem</button>
        </div>
      </div>`;
    el.messages.querySelectorAll(".starter").forEach((b) => {
      b.onclick = () => {
        if (b.dataset.mode) setMode(b.dataset.mode);
        if (b.dataset.deep) setDeep(true);
        el.input.value = b.dataset.p;
        autoGrow();
        el.input.focus();
      };
    });
  }

  function renderAll() {
    const s = current();
    el.title.textContent = s ? s.title : "Chat baru";
    document.title = (s && s.messages.length ? s.title + " · " : "") + "Dazxneltraz Agent";
    renderSessions();
    if (!s || !s.messages.length) { renderWelcome(); return; }
    el.messages.innerHTML = "";
    s.messages.forEach((m, i) => el.messages.appendChild(renderMessage(m, i === s.messages.length - 1)));
    scrollBottom(true);
    s.messages.forEach((m) => { if (m.media && m.media.status === "pending") startPolling(s.id, m); });
  }

  function attachmentsNode(m) {
    const imgs = (m.images || []);
    const files = (m.files || []);
    if (!imgs.length && !files.length) return null;
    const row = document.createElement("div");
    row.className = "attach-row";
    imgs.forEach((src, i) => {
      if (!src) {
        const c = document.createElement("span");
        c.className = "file-chip";
        c.innerHTML = `<span class="fi">${icon('<rect x="3" y="5" width="18" height="14" rx="2.5"/>')}</span><span><span class="fn">Gambar ${i + 1}</span><small>tidak disimpan (memori penuh)</small></span>`;
        row.appendChild(c);
        return;
      }
      const img = document.createElement("img");
      img.className = "attach-img";
      img.src = src;
      img.alt = "Foto lampiran " + (i + 1);
      img.loading = "lazy";
      img.onclick = () => openLightbox(src, `foto-${i + 1}.jpg`);
      row.appendChild(img);
    });
    files.forEach((f) => row.appendChild(fileChip(f)));
    return row;
  }
  function fileChip(f) {
    const c = document.createElement("span");
    c.className = "file-chip";
    c.title = f.name;
    c.innerHTML = `<span class="fi">${I.file}</span><span style="min-width:0"><span class="fn">${esc(f.name)}</span><small>${esc(fmtSize(f.size || 0))}${f.truncated ? " · dipotong" : ""}</small></span>`;
    return c;
  }

  function renderMessage(m, isLast) {
    const wrap = document.createElement("div");
    wrap.className = "msg " + m.role;
    wrap.dataset.id = m.id;
    if (m.role === "user") {
      const body = document.createElement("div");
      body.className = "msg-body";
      const att = attachmentsNode(m);
      if (att) body.appendChild(att);
      if (m.content) {
        const b = document.createElement("div");
        b.className = "bubble";
        b.textContent = m.content;
        body.appendChild(b);
      }
      const meta = document.createElement("div");
      meta.className = "meta";
      if (m.mediaReq) meta.innerHTML = `<span class="tag">Generate ${esc(MODES[m.mediaReq] ? MODES[m.mediaReq].label.toLowerCase() : m.mediaReq)}</span>`;
      const cp = document.createElement("button");
      cp.title = "Salin";
      cp.innerHTML = I.copy;
      cp.onclick = () => copyText(m.content || "", cp);
      meta.appendChild(cp);
      body.appendChild(meta);
      wrap.appendChild(body);
      return wrap;
    }
    const av = document.createElement("div");
    av.className = "avatar";
    av.textContent = "D";
    const body = document.createElement("div");
    body.className = "msg-body";
    wrap.append(av, body);
    fillAssistant(body, m, false, isLast);
    return wrap;
  }

  function fillAssistant(body, m, live, isLast) {
    body.innerHTML = "";
    if (m.media) {
      body.appendChild(renderMedia(m));
    } else {
      const split = splitThink(m.content || "");
      const thinking = [m.reasoning || "", split.think].filter(Boolean).join("\n\n").trim();
      const thinkingLive = live && (split.open || (!!m.reasoning && !split.answer));
      if (thinking || (live && m.deep && !split.answer)) {
        const d = document.createElement("details");
        d.className = "think" + (thinkingLive || (live && !thinking) ? " live" : "");
        const prev = body.dataset.thinkOpen;
        d.open = prev != null ? prev === "1" : !!thinkingLive;
        const secs = m.thinkMs ? ` · ${Math.max(1, Math.round(m.thinkMs / 1000))} dtk` : "";
        d.innerHTML = `<summary><span class="bulb">${I.bulb}</span><span class="label">Proses Berpikir${thinkingLive || (live && !thinking) ? "" : secs}</span><span class="chev">${I.chev}</span></summary><div class="think-body md"></div>`;
        d.addEventListener("toggle", () => { body.dataset.thinkOpen = d.open ? "1" : "0"; });
        const tb = d.querySelector(".think-body");
        if (thinking) renderMarkdown(tb, thinking, live); else tb.innerHTML = '<p>Menganalisis…</p>';
        body.appendChild(d);
      }
      if (split.answer) {
        const md = document.createElement("div");
        md.className = "md" + (live ? " caret" : "");
        renderMarkdown(md, split.answer, live);
        body.appendChild(md);
      } else if (live && !thinking && !m.deep) {
        body.insertAdjacentHTML("beforeend", '<div class="typing"><i></i><i></i><i></i></div>');
      }
    }
    if (m.error) {
      const e = document.createElement("div");
      e.className = "err-box";
      e.innerHTML = "<b>Gagal:</b> ";
      e.appendChild(document.createTextNode(m.error));
      body.appendChild(e);
    }
    if (live) return;
    const meta = document.createElement("div");
    meta.className = "meta";
    const text = splitThink(m.content || "").answer;
    if (text) {
      const cp = document.createElement("button");
      cp.title = "Salin jawaban";
      cp.innerHTML = I.copy;
      cp.onclick = () => copyText(text, cp);
      meta.appendChild(cp);
    }
    if (isLast && !m.media) {
      const rg = document.createElement("button");
      rg.title = "Buat ulang jawaban";
      rg.innerHTML = I.redo;
      rg.onclick = regenerate;
      meta.appendChild(rg);
    }
    if (m.model || m.provider) {
      const t = document.createElement("span");
      t.className = "tag";
      t.textContent = [m.model, m.fallback ? `fallback ×${m.fallback}` : ""].filter(Boolean).join(" · ");
      meta.appendChild(t);
    }
    body.appendChild(meta);
  }

  const safeUrl = (u) => (typeof u === "string" && (/^\/api\/file\//.test(u) || /^https:\/\//i.test(u) || /^data:(image|video|audio)\//i.test(u)) ? u : "");

  function renderMedia(m) {
    const md = m.media;
    const box = document.createElement("div");
    box.className = "media";
    const label = MODES[md.type] ? MODES[md.type].label : md.type;
    const head = document.createElement("div");
    head.className = "media-head";
    head.innerHTML = `<span class="kind">${esc(label)}</span>`;
    const pr = document.createElement("span");
    pr.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0";
    pr.textContent = md.prompt || "";
    head.appendChild(pr);
    box.appendChild(head);
    if (md.status === "pending") {
      const p = document.createElement("div");
      p.className = "media-pending";
      p.innerHTML = `<span class="spinner"></span><span>Sedang membuat ${esc(label.toLowerCase())}… <small style="color:var(--dim)">${esc(md.state || "")}</small></span>`;
      box.appendChild(p);
      if (typeof md.progress === "number") {
        const bar = document.createElement("div");
        bar.className = "progress";
        bar.innerHTML = `<i style="width:${Math.max(3, Math.min(100, md.progress))}%"></i>`;
        box.appendChild(bar);
      }
      return box;
    }
    if (md.status === "error") {
      const e = document.createElement("div");
      e.className = "err-box";
      e.innerHTML = "<b>Tidak dapat membuat " + esc(label.toLowerCase()) + ":</b> ";
      e.appendChild(document.createTextNode(md.error || "Terjadi kesalahan."));
      box.appendChild(e);
      return box;
    }
    const url = safeUrl(md.url);
    if (!url) {
      box.insertAdjacentHTML("beforeend", '<div class="err-box">URL hasil tidak valid.</div>');
      return box;
    }
    const ext = md.ext || (md.type === "image" ? "png" : md.type === "video" ? "mp4" : "mp3");
    const fname = `dazxneltraz-${md.type}-${(m.id || "").slice(0, 8)}.${ext}`;
    if (md.type === "image") {
      const img = document.createElement("img");
      img.src = url;
      img.alt = md.prompt || "Hasil foto";
      img.loading = "lazy";
      img.onclick = () => openLightbox(url, fname);
      box.appendChild(img);
    } else if (md.type === "video") {
      const v = document.createElement("video");
      v.src = url;
      v.controls = true;
      v.playsInline = true;
      v.preload = "metadata";
      box.appendChild(v);
    } else {
      const a = document.createElement("audio");
      a.src = url;
      a.controls = true;
      a.preload = "metadata";
      box.appendChild(a);
    }
    const foot = document.createElement("div");
    foot.className = "media-foot";
    const dl = document.createElement("a");
    dl.className = "code-btn";
    dl.href = url;
    dl.download = fname;
    dl.target = "_blank";
    dl.rel = "noopener";
    dl.style.textDecoration = "none";
    dl.innerHTML = I.down + "<span>Unduh</span>";
    foot.appendChild(dl);
    if (md.type === "image") {
      const z = document.createElement("button");
      z.type = "button";
      z.className = "code-btn";
      z.innerHTML = I.zoom + "<span>Perbesar</span>";
      z.onclick = () => openLightbox(url, fname);
      foot.appendChild(z);
    }
    if (m.model) {
      const t = document.createElement("span");
      t.className = "det";
      t.style.alignSelf = "center";
      t.textContent = m.model;
      foot.appendChild(t);
    }
    box.appendChild(foot);
    return box;
  }

  function updateMessageEl(m, live) {
    const node = el.messages.querySelector(`.msg[data-id="${CSS.escape(m.id)}"] .msg-body`);
    if (!node) return;
    const s = current();
    const isLast = s && s.messages[s.messages.length - 1] && s.messages[s.messages.length - 1].id === m.id;
    fillAssistant(node, m, live, isLast);
  }

  // ------------------------------------------------------------------ scroll
  const nearBottom = () => el.thread.scrollHeight - el.thread.scrollTop - el.thread.clientHeight < 140;
  function scrollBottom(force) {
    if (force || nearBottom()) el.thread.scrollTop = el.thread.scrollHeight;
  }
  el.thread.addEventListener("scroll", () => { el.toBottom.hidden = nearBottom(); });
  el.toBottom.onclick = () => { el.thread.scrollTo({ top: el.thread.scrollHeight, behavior: "smooth" }); };

  // ------------------------------------------------------------------ attachments
  function readAsDataURL(file) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.readAsDataURL(file);
    });
  }
  async function compressImage(file) {
    const orig = await readAsDataURL(file);
    if (/image\/(gif|svg)/.test(file.type)) {
      if (file.size > 3 * 1048576) throw new Error("GIF/SVG maksimal 3 MB.");
      return orig;
    }
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("Format gambar tidak didukung."));
      i.src = orig;
    });
    const scale = Math.min(1, IMG_MAX_DIM / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    if (scale === 1 && file.size < 350 * 1024 && /image\/(jpeg|png|webp)/.test(file.type)) return orig;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const out = c.toDataURL("image/jpeg", 0.85);
    return out.length < orig.length || scale < 1 ? out : orig;
  }
  async function addImages(files) {
    for (const f of files) {
      if (!f.type.startsWith("image/")) continue;
      if (pending.filter((p) => p.kind === "image").length >= MAX_IMAGES) { toast(`Maksimal ${MAX_IMAGES} foto per pesan.`, "err"); break; }
      if (f.size > 25 * 1048576) { toast(`${f.name}: foto terlalu besar (maks 25 MB).`, "err"); continue; }
      try {
        const data = await compressImage(f);
        pending.push({ id: uid(), kind: "image", name: f.name || "foto.jpg", data });
      } catch (e) {
        toast(`${f.name || "Foto"}: ${e.message}`, "err");
      }
    }
    renderPending();
  }

  let pdfjsPromise = null;
  const loadPdfJs = () => (pdfjsPromise ||= import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.min.mjs").then((m) => {
    m.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.worker.min.mjs";
    return m;
  }));
  let mammothPromise = null;
  const loadMammoth = () => (mammothPromise ||= new Promise((res, rej) => {
    if (window.mammoth) return res(window.mammoth);
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js";
    s.onload = () => (window.mammoth ? res(window.mammoth) : rej(new Error("Pustaka DOCX gagal dimuat.")));
    s.onerror = () => rej(new Error("Pustaka DOCX gagal dimuat."));
    document.head.appendChild(s);
  }));

  async function extractText(file) {
    const name = file.name.toLowerCase();
    if (name.endsWith(".pdf") || file.type === "application/pdf") {
      const pdfjs = await loadPdfJs();
      const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
      const out = [];
      for (let i = 1; i <= Math.min(doc.numPages, 200); i++) {
        const page = await doc.getPage(i);
        const tc = await page.getTextContent();
        out.push(`[Halaman ${i}]\n` + tc.items.map((it) => it.str + (it.hasEOL ? "\n" : " ")).join(""));
      }
      const t = out.join("\n\n").trim();
      if (!t.replace(/\[Halaman \d+\]/g, "").trim()) throw new Error("PDF tidak memiliki teks yang dapat dibaca (mungkin hasil scan).");
      return t;
    }
    if (name.endsWith(".docx")) {
      const mammoth = await loadMammoth();
      const r = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
      return r.value;
    }
    const buf = new Uint8Array(await file.slice(0, 8000).arrayBuffer());
    if (buf.includes(0)) throw new Error("File biner tidak dapat dibaca sebagai teks. Kirim file teks, kode, PDF, atau DOCX.");
    return await file.text();
  }
  async function addFiles(files) {
    for (const f of files) {
      if (f.type.startsWith("image/")) { await addImages([f]); continue; }
      if (pending.filter((p) => p.kind === "file").length >= MAX_FILES) { toast(`Maksimal ${MAX_FILES} file per pesan.`, "err"); break; }
      if (f.size > 20 * 1048576) { toast(`${f.name}: file terlalu besar (maks 20 MB).`, "err"); continue; }
      try {
        let text = await extractText(f);
        let truncated = false;
        if (text.length > MAX_FILE_CHARS) { text = text.slice(0, MAX_FILE_CHARS); truncated = true; }
        pending.push({ id: uid(), kind: "file", name: f.name, size: f.size, text, truncated });
        if (truncated) toast(`${f.name}: isi dipotong ke ${MAX_FILE_CHARS.toLocaleString("id")} karakter.`);
      } catch (e) {
        toast(`${f.name}: ${e.message}`, "err");
      }
    }
    renderPending();
  }
  function renderPending() {
    el.pending.innerHTML = "";
    el.pending.hidden = !pending.length;
    for (const p of pending) {
      const box = document.createElement("div");
      box.className = "pend";
      if (p.kind === "image") {
        const img = document.createElement("img");
        img.src = p.data;
        img.alt = p.name;
        img.onclick = () => openLightbox(p.data, p.name);
        box.appendChild(img);
      } else {
        box.appendChild(fileChip(p));
      }
      const x = document.createElement("button");
      x.type = "button";
      x.className = "x";
      x.setAttribute("aria-label", "Hapus lampiran");
      x.innerHTML = I.x;
      x.onclick = () => { pending = pending.filter((q) => q.id !== p.id); renderPending(); };
      box.appendChild(x);
      el.pending.appendChild(box);
    }
    updateSend();
  }

  el.photoBtn.onclick = () => el.photoInput.click();
  el.fileBtn.onclick = () => el.fileInput.click();
  el.photoInput.onchange = () => { addImages([...el.photoInput.files]); el.photoInput.value = ""; };
  el.fileInput.onchange = () => { addFiles([...el.fileInput.files]); el.fileInput.value = ""; };
  el.input.addEventListener("paste", (e) => {
    const items = [...(e.clipboardData ? e.clipboardData.items : [])];
    const imgs = items.filter((i) => i.kind === "file" && i.type.startsWith("image/")).map((i) => i.getAsFile()).filter(Boolean);
    const others = items.filter((i) => i.kind === "file" && !i.type.startsWith("image/")).map((i) => i.getAsFile()).filter(Boolean);
    if (imgs.length || others.length) {
      e.preventDefault();
      if (imgs.length) addImages(imgs);
      if (others.length) addFiles(others);
    }
  });
  ["dragenter", "dragover"].forEach((t) => el.composer.addEventListener(t, (e) => { e.preventDefault(); el.composer.classList.add("drag"); }));
  ["dragleave", "drop"].forEach((t) => el.composer.addEventListener(t, (e) => { e.preventDefault(); el.composer.classList.remove("drag"); }));
  el.composer.addEventListener("drop", (e) => {
    const files = [...(e.dataTransfer ? e.dataTransfer.files : [])];
    if (files.length) addFiles(files);
  });

  // ------------------------------------------------------------------ lightbox (zoom + pan + unduh)
  let lbScale = 1, lbX = 0, lbY = 0, lbDrag = null;
  const lbApply = () => {
    el.lbImg.style.transform = `translate(${lbX}px, ${lbY}px) scale(${lbScale})`;
    el.lb.classList.toggle("zoomed", lbScale > 1);
  };
  function openLightbox(src, name) {
    el.lbImg.src = src;
    el.lbDownload.href = src;
    el.lbDownload.download = name || "gambar.png";
    lbScale = 1; lbX = 0; lbY = 0;
    lbApply();
    el.lb.hidden = false;
  }
  const closeLightbox = () => { el.lb.hidden = true; el.lbImg.removeAttribute("src"); };
  el.lbClose.onclick = closeLightbox;
  el.lbZoom.onclick = () => { lbScale = lbScale > 1 ? 1 : 2.5; if (lbScale === 1) { lbX = 0; lbY = 0; } lbApply(); };
  el.lb.addEventListener("click", (e) => { if (e.target === el.lb) closeLightbox(); });
  el.lbImg.addEventListener("click", (e) => {
    if (lbDrag && lbDrag.moved) return;
    e.stopPropagation();
    if (lbScale > 1) { lbScale = 1; lbX = 0; lbY = 0; } else lbScale = 2.5;
    lbApply();
  });
  el.lb.addEventListener("wheel", (e) => {
    e.preventDefault();
    lbScale = Math.min(6, Math.max(1, lbScale * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    if (lbScale === 1) { lbX = 0; lbY = 0; }
    lbApply();
  }, { passive: false });
  el.lbImg.addEventListener("pointerdown", (e) => {
    if (lbScale <= 1) { lbDrag = { moved: false }; return; }
    lbDrag = { sx: e.clientX - lbX, sy: e.clientY - lbY, moved: false, id: e.pointerId };
    el.lbImg.setPointerCapture(e.pointerId);
  });
  el.lbImg.addEventListener("pointermove", (e) => {
    if (!lbDrag || lbDrag.sx == null) return;
    lbX = e.clientX - lbDrag.sx;
    lbY = e.clientY - lbDrag.sy;
    lbDrag.moved = true;
    lbApply();
  });
  el.lbImg.addEventListener("pointerup", () => { setTimeout(() => { lbDrag = null; }, 0); });
  el.lbImg.ondragstart = () => false;

  // ------------------------------------------------------------------ models & modes
  async function loadModels() {
    try {
      const r = await fetch("/api/models", { headers: { Accept: "application/json" } });
      const j = await r.json();
      models = Array.isArray(j.models) ? j.models : [];
      modelsError = j.error || "";
      if (!models.length && modelsError) {
        el.conn.className = "conn err";
        el.conn.textContent = /provider aktif/i.test(modelsError) ? "Belum dikonfigurasi" : "Offline";
        el.conn.title = modelsError;
      } else {
        el.conn.className = "conn ok";
        el.conn.textContent = "Online";
        el.conn.title = models.length + " model tersedia";
      }
    } catch {
      el.conn.className = "conn err";
      el.conn.textContent = "Offline";
    }
    renderModelList();
  }
  const modelKind = (id) => { const m = models.find((x) => x.id === id); return m ? m.kind : "text"; };
  function renderModelLabel() {
    const v = settings.models[mode] || "";
    el.modelLabel.textContent = v || "Otomatis";
    el.modelBtn.title = v ? "Model: " + v : "Model dipilih otomatis oleh server";
  }
  function renderModelList() {
    const q = el.modelSearch.value.trim().toLowerCase();
    const want = mode === "chat" ? "text" : mode;
    const sel = settings.models[mode] || "";
    const list = models.filter((m) => !q || m.id.toLowerCase().includes(q) || (m.name || "").toLowerCase().includes(q));
    const primary = list.filter((m) => m.kind === want);
    const others = list.filter((m) => m.kind !== want);
    el.modelList.innerHTML = "";
    const opt = (id, label, kind) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "opt" + (id === sel ? " on" : "");
      b.innerHTML = `<span class="t">${esc(label)}</span>${kind ? `<span class="k">${esc(kind)}</span>` : ""}`;
      b.onclick = () => { settings.models[mode] = id; saveSettings(); renderModelLabel(); closePops(); };
      el.modelList.appendChild(b);
    };
    opt("", "Otomatis (rekomendasi server)", "");
    if (q && !models.some((m) => m.id.toLowerCase() === q)) opt(el.modelSearch.value.trim(), `Gunakan "${el.modelSearch.value.trim()}"`, "custom");
    if (primary.length) {
      el.modelList.insertAdjacentHTML("beforeend", `<div class="opt-head">Model ${esc(MODES[mode].label.toLowerCase())}</div>`);
      primary.slice(0, 300).forEach((m) => opt(m.id, m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id, m.kind === "text" ? "" : m.kind));
    }
    if (others.length) {
      el.modelList.insertAdjacentHTML("beforeend", '<div class="opt-head">Model lain</div>');
      others.slice(0, 300).forEach((m) => opt(m.id, m.id, m.kind));
    }
    if (!models.length) el.modelList.insertAdjacentHTML("beforeend", `<div class="opt-note">${esc(modelsError || "Daftar model belum tersedia.")} Server tetap memakai model default dari admin.</div>`);
  }
  function setMode(m) {
    mode = MODES[m] ? m : "chat";
    el.modeLabel.textContent = MODES[mode].label;
    el.modeIcon.innerHTML = MODES[mode].icon;
    el.input.placeholder = MODES[mode].ph;
    el.think.hidden = mode !== "chat";
    el.photoBtn.hidden = mode !== "chat";
    el.fileBtn.hidden = mode !== "chat";
    if (mode !== "chat" && pending.length) { pending = []; renderPending(); }
    renderModelLabel();
    renderModelList();
    el.modeList.querySelectorAll(".opt").forEach((b) => b.classList.toggle("on", b.dataset.m === mode));
  }
  function buildModeList() {
    el.modeList.innerHTML = "";
    for (const [k, v] of Object.entries(MODES)) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "opt";
      b.dataset.m = k;
      b.innerHTML = `${icon(v.icon)}<span class="t">${k === "chat" ? "Chat & analisis" : "Generate " + v.label.toLowerCase()}</span>`;
      b.onclick = () => { setMode(k); closePops(); el.input.focus(); };
      el.modeList.appendChild(b);
    }
  }
  function closePops() { el.modelPop.hidden = true; el.modePop.hidden = true; }
  el.modelBtn.onclick = (e) => {
    e.stopPropagation();
    const open = el.modelPop.hidden;
    closePops();
    if (open) { el.modelPop.hidden = false; el.modelSearch.value = ""; renderModelList(); setTimeout(() => el.modelSearch.focus(), 0); }
  };
  el.modeBtn.onclick = (e) => { e.stopPropagation(); const open = el.modePop.hidden; closePops(); el.modePop.hidden = !open; };
  el.modelPop.addEventListener("click", (e) => e.stopPropagation());
  el.modePop.addEventListener("click", (e) => e.stopPropagation());
  el.modelSearch.addEventListener("input", renderModelList);
  el.modelSearch.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const v = el.modelSearch.value.trim();
      settings.models[mode] = v;
      saveSettings();
      renderModelLabel();
      closePops();
    }
  });
  document.addEventListener("click", closePops);

  function setDeep(v) {
    deep = !!v;
    el.think.setAttribute("aria-pressed", String(deep));
  }
  el.think.onclick = () => setDeep(!deep);

  // ------------------------------------------------------------------ composer
  function autoGrow() {
    el.input.style.height = "auto";
    el.input.style.height = Math.min(el.input.scrollHeight, 240) + "px";
    updateSend();
  }
  function updateSend() {
    el.send.classList.toggle("busy", busy);
    el.send.disabled = !busy && !el.input.value.trim() && !(mode === "chat" && pending.length);
    el.send.setAttribute("aria-label", busy ? "Hentikan" : "Kirim");
  }
  el.input.addEventListener("input", () => {
    autoGrow();
    try { localStorage.setItem(LS.draft, el.input.value); } catch { /* abaikan */ }
  });
  el.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !matchMedia("(max-width: 860px)").matches) {
      e.preventDefault();
      el.composer.requestSubmit();
    }
  });
  el.composer.addEventListener("submit", (e) => {
    e.preventDefault();
    if (busy) { stop(); return; }
    submit();
  });

  function titleFrom(text) {
    const t = String(text || "").replace(/\s+/g, " ").trim();
    return t ? (t.length > 48 ? t.slice(0, 48) + "…" : t) : "Chat baru";
  }

  function submit() {
    const text = el.input.value.trim();
    if (!text && !(mode === "chat" && pending.length)) return;
    const s = ensureSession();
    const user = { id: uid(), role: "user", content: text, ts: Date.now() };
    if (mode === "chat") {
      const imgs = pending.filter((p) => p.kind === "image").map((p) => p.data);
      const files = pending.filter((p) => p.kind === "file").map((p) => ({ name: p.name, size: p.size, text: p.text, truncated: p.truncated }));
      if (imgs.length) user.images = imgs;
      if (files.length) user.files = files;
    } else {
      user.mediaReq = mode;
    }
    if (!s.messages.length || s.title === "Chat baru") s.title = titleFrom(text || (user.files && user.files[0] ? "Analisis " + user.files[0].name : "Analisis foto"));
    s.messages.push(user);
    s.updatedAt = Date.now();
    pending = [];
    renderPending();
    el.input.value = "";
    try { localStorage.removeItem(LS.draft); } catch { /* abaikan */ }
    autoGrow();
    persistNow();
    renderAll();
    if (mode === "chat") runChat(s);
    else runMedia(s, mode, text);
  }

  function regenerate() {
    const s = current();
    if (!s || busy) return;
    while (s.messages.length && s.messages[s.messages.length - 1].role === "assistant") s.messages.pop();
    const last = s.messages[s.messages.length - 1];
    if (!last) return;
    persistNow();
    renderAll();
    if (last.mediaReq) runMedia(s, last.mediaReq, last.content);
    else runChat(s);
  }

  function stop() {
    if (controller) controller.abort();
  }

  // ------------------------------------------------------------------ chat request
  function apiMessages(s) {
    const msgs = s.messages.filter((m) => !m.mediaReq && !m.media && !(m.role === "assistant" && m.error && !m.content));
    const slice = msgs.slice(-MAX_CTX);
    const userIdx = slice.map((m, i) => (m.role === "user" ? i : -1)).filter((i) => i >= 0);
    const keepImgs = new Set(userIdx.slice(-3));
    const out = [];
    if (settings.system && settings.system.trim()) out.push({ role: "system", content: settings.system.trim() });
    slice.forEach((m, i) => {
      if (m.role === "assistant") {
        const a = splitThink(m.content || "").answer;
        if (a) out.push({ role: "assistant", content: a });
        return;
      }
      let text = m.content || "";
      if (m.files && m.files.length) {
        const parts = m.files.map((f) => {
          const ext = (f.name.split(".").pop() || "").toLowerCase();
          return `\n\n--- File terlampir: ${f.name}${f.truncated ? " (dipotong)" : ""} ---\n\`\`\`${ext}\n${f.text || ""}\n\`\`\``;
        });
        text = (text || "Tolong analisis file terlampir.") + parts.join("");
      }
      const imgs = (m.images || []).filter(Boolean);
      if (imgs.length && keepImgs.has(i)) {
        out.push({ role: "user", content: [{ type: "text", text: text || "Tolong analisis foto ini secara detail." }, ...imgs.map((url) => ({ type: "image_url", image_url: { url } }))] });
      } else {
        if ((m.images || []).length) text = (text || "") + `\n\n[${m.images.length} foto dilampirkan sebelumnya]`;
        out.push({ role: "user", content: text || "(pesan kosong)" });
      }
    });
    return out;
  }

  function setBusy(v) {
    busy = v;
    updateSend();
  }

  async function runChat(s) {
    const msg = { id: uid(), role: "assistant", content: "", reasoning: "", deep, ts: Date.now() };
    s.messages.push(msg);
    el.messages.appendChild(renderMessage(msg, true));
    updateMessageEl(msg, true);
    scrollBottom(true);
    setBusy(true);
    controller = new AbortController();
    const t0 = Date.now();
    let thinkEnd = 0;
    let raf = 0;
    const paint = () => {
      raf = 0;
      updateMessageEl(msg, true);
      scrollBottom(false);
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(paint); };
    try {
      const body = { messages: apiMessages(s), deep, stream: true };
      if (settings.models.chat) body.model = settings.models.chat;
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const hdr = (k) => { try { return decodeURIComponent(res.headers.get(k) || ""); } catch { return ""; } };
      msg.model = hdr("x-dz-model");
      msg.provider = hdr("x-dz-provider");
      msg.fallback = Number(res.headers.get("x-dz-fallback") || 0) || 0;
      if (!res.ok) {
        let m = `HTTP ${res.status}`;
        try { const j = await res.json(); m = (j.error && (j.error.message || j.error)) || m; } catch { /* bukan JSON */ }
        if (res.status === 413) m = "Lampiran terlalu besar. Kurangi jumlah/ukuran foto atau file.";
        throw new Error(m);
      }
      const ct = res.headers.get("content-type") || "";
      if (ct.includes("application/json")) {
        const j = await res.json();
        const c = j.choices && j.choices[0];
        const mm = (c && (c.message || c.delta)) || {};
        msg.content = typeof mm.content === "string" ? mm.content : Array.isArray(mm.content) ? mm.content.map((x) => x.text || "").join("") : "";
        msg.reasoning = mm.reasoning_content || mm.reasoning || "";
        if (j.model) msg.model = j.model;
        if (!msg.content && j.error) throw new Error(j.error.message || "Respons error.");
      } else {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        let done = false;
        while (!done) {
          const r = await reader.read();
          if (r.done) break;
          buf += dec.decode(r.value, { stream: true });
          const lines = buf.split(/\r?\n/);
          buf = lines.pop();
          for (const line of lines) {
            const l = line.trim();
            if (!l.startsWith("data:")) continue;
            const data = l.slice(5).trim();
            if (data === "[DONE]") { done = true; break; }
            let j;
            try { j = JSON.parse(data); } catch { continue; }
            if (j.error) throw new Error(j.error.message || String(j.error));
            if (j.model && !msg.model) msg.model = j.model;
            const d = (j.choices && j.choices[0] && (j.choices[0].delta || j.choices[0].message)) || {};
            const rc = d.reasoning_content || d.reasoning || (Array.isArray(d.reasoning_details) ? d.reasoning_details.map((x) => x.text || "").join("") : "");
            if (rc) msg.reasoning += rc;
            if (typeof d.content === "string" && d.content) {
              if (!thinkEnd && msg.reasoning) thinkEnd = Date.now();
              msg.content += d.content;
            } else if (Array.isArray(d.content)) {
              msg.content += d.content.map((x) => x.text || "").join("");
            }
            schedule();
          }
        }
        try { reader.cancel(); } catch { /* abaikan */ }
      }
      const sp = splitThink(msg.content);
      if (msg.reasoning || sp.think) msg.thinkMs = (thinkEnd || Date.now()) - t0;
      if (!sp.answer && !msg.reasoning && !sp.think) msg.error = "Model tidak mengembalikan jawaban. Coba lagi atau pilih model lain.";
    } catch (e) {
      if (e.name === "AbortError") {
        if (!msg.content && !msg.reasoning) msg.error = "Dihentikan.";
      } else {
        msg.error = e.message || "Gagal terhubung ke server.";
      }
    } finally {
      if (raf) cancelAnimationFrame(raf);
      controller = null;
      setBusy(false);
      s.updatedAt = Date.now();
      persistNow();
      updateMessageEl(msg, false);
      renderSessions();
      scrollBottom(false);
    }
  }

  // ------------------------------------------------------------------ media generation
  async function runMedia(s, type, prompt) {
    const msg = { id: uid(), role: "assistant", content: "", media: { type, status: "pending", prompt, state: "mengirim" }, ts: Date.now() };
    const sel = settings.models[type] || "";
    if (sel) msg.model = sel;
    s.messages.push(msg);
    el.messages.appendChild(renderMessage(msg, true));
    scrollBottom(true);
    persistNow();
    setBusy(true);
    controller = new AbortController();
    try {
      const body = { type, prompt };
      if (sel) body.model = sel;
      const r = await fetch("/api/media", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: controller.signal });
      let j = {};
      try { j = await r.json(); } catch { /* bukan JSON */ }
      if (!r.ok) throw new Error((j.error && j.error.message) || `HTTP ${r.status}`);
      applyMediaResult(msg, j);
    } catch (e) {
      msg.media.status = "error";
      msg.media.error = e.name === "AbortError" ? "Dihentikan." : e.message;
    } finally {
      controller = null;
      setBusy(false);
      s.updatedAt = Date.now();
      persistNow();
      updateMessageEl(msg, false);
      scrollBottom(false);
      if (msg.media.status === "pending") startPolling(s.id, msg);
    }
  }
  function applyMediaResult(msg, j) {
    if (j.model) msg.model = j.model;
    if (j.provider) msg.provider = j.provider;
    if (j.status === "done") {
      msg.media.status = "done";
      msg.media.url = j.url;
      msg.media.ext = j.ext;
      msg.media.mime = j.mime;
      msg.content = `[${MODES[msg.media.type].label} dibuat: ${msg.media.prompt}]`;
    } else if (j.status === "pending") {
      msg.media.status = "pending";
      msg.media.jobId = j.jobId || msg.media.jobId;
      msg.media.ep = j.ep || msg.media.ep;
      msg.media.p = j.p || msg.media.p;
      msg.media.progress = typeof j.progress === "number" ? (j.progress <= 1 && j.progress > 0 ? j.progress * 100 : j.progress) : msg.media.progress;
      msg.media.state = j.state || "diproses";
      if (!msg.media.startedAt) msg.media.startedAt = Date.now();
    } else {
      throw new Error("Respons server tidak dikenali.");
    }
  }
  function startPolling(sid, msg) {
    if (pollers.has(msg.id) || !msg.media || !msg.media.jobId) {
      if (msg.media && msg.media.status === "pending" && !msg.media.jobId && !busy) {
        msg.media.status = "error";
        msg.media.error = "Proses terputus sebelum job diterima server. Silakan coba lagi.";
        persist();
        updateMessageEl(msg, false);
      }
      return;
    }
    const tick = async () => {
      const s = sessions.find((x) => x.id === sid);
      if (!s || !s.messages.includes(msg) || msg.media.status !== "pending") { pollers.delete(msg.id); return; }
      if (Date.now() - (msg.media.startedAt || msg.ts) > POLL_MAX_MS) {
        msg.media.status = "error";
        msg.media.error = "Waktu tunggu habis. Provider tidak menyelesaikan job dalam 20 menit.";
      } else {
        try {
          const r = await fetch("/api/media", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "status", type: msg.media.type, jobId: msg.media.jobId, ep: msg.media.ep, p: msg.media.p }),
          });
          let j = {};
          try { j = await r.json(); } catch { /* bukan JSON */ }
          if (!r.ok) throw new Error((j.error && j.error.message) || `HTTP ${r.status}`);
          applyMediaResult(msg, j);
        } catch (e) {
          msg.media.status = "error";
          msg.media.error = e.message;
        }
      }
      persist();
      if (sid === currentId) { updateMessageEl(msg, false); scrollBottom(false); }
      if (msg.media.status === "pending") pollers.set(msg.id, setTimeout(tick, POLL_MS));
      else pollers.delete(msg.id);
    };
    pollers.set(msg.id, setTimeout(tick, 1500));
  }

  // ------------------------------------------------------------------ settings
  function storageUsage() {
    let bytes = 0;
    for (const k of Object.values(LS)) bytes += ((localStorage.getItem(k) || "").length + k.length) * 2;
    return `${sessions.length} chat · ±${fmtSize(bytes)} di perangkat ini`;
  }
  el.settingsBtn.onclick = () => {
    el.setSystem.value = settings.system || "";
    el.setThink.checked = !!settings.deepDefault;
    el.storageInfo.textContent = storageUsage();
    el.settings.showModal();
    closeSide();
  };
  el.closeSettings.onclick = el.cancelSettings.onclick = () => el.settings.close();
  el.settingsForm.addEventListener("submit", (e) => {
    e.preventDefault();
    settings.system = el.setSystem.value.slice(0, 8000);
    settings.deepDefault = el.setThink.checked;
    setDeep(settings.deepDefault);
    saveSettings();
    el.settings.close();
    toast("Preferensi disimpan.", "ok");
  });
  el.wipeAll.onclick = () => {
    if (!confirm("Hapus semua riwayat chat di perangkat ini? Tindakan ini tidak dapat dibatalkan.")) return;
    if (busy) stop();
    pollers.forEach((t) => clearTimeout(t));
    pollers.clear();
    sessions = [];
    currentId = null;
    persistNow();
    el.settings.close();
    renderAll();
    toast("Semua chat dihapus.", "ok");
  };

  // ------------------------------------------------------------------ global events
  el.newChat.onclick = newChat;
  el.newChatTop.onclick = newChat;
  el.openSide.onclick = openSide;
  el.closeSide.onclick = closeSide;
  el.scrim.onclick = closeSide;
  el.search.addEventListener("input", renderSessions);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!el.lb.hidden) closeLightbox();
      else closePops();
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "o") { e.preventDefault(); newChat(); }
  });

  // ------------------------------------------------------------------ init
  load();
  buildModeList();
  setMode("chat");
  setDeep(deep);
  try { el.input.value = localStorage.getItem(LS.draft) || ""; } catch { /* abaikan */ }
  autoGrow();
  renderAll();
  loadModels();
  if (!matchMedia("(max-width: 860px)").matches) el.input.focus();
})();
