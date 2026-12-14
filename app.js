/* Dazxneltraz Agent — klien chat AI dengan riwayat permanen di localStorage. Semua permintaan AI lewat proxy server. */
(() => {
  "use strict";

  // ---------------------------------------------------------------- konstanta
  const DEFAULTS = Object.freeze({
    model: "", // kosong = model default server/entry admin
    imageModel: "gpt-image-1",
    videoModel: "sora-2",
    audioModel: "suno-v4",
    systemPrompt: "",
    thinking: false,
  });
  const LS = {
    sessions: "dazxneltraz.sessions.v1",
    current: "dazxneltraz.current.v1",
    settings: "dazxneltraz.settings.v1",
    models: "dazxneltraz.models.v1",
    draft: "dazxneltraz.draft.v1",
  };
  const LEGACY = { sessions: "aurumchat.sessions.v1", current: "aurumchat.current.v1", settings: "aurumchat.settings.v1" };
  const PROXY_URL = "/api/chat";
  const MEDIA_URL = "/api/media";
  const APP = "Dazxneltraz Agent";
  const MODES = {
    chat: { label: "Chat", key: "model", placeholder: "Tanya apa saja, tempel kode, lampirkan foto/file…" },
    image: { label: "Foto", key: "imageModel", placeholder: "Deskripsikan foto yang ingin dibuat…" },
    video: { label: "Video", key: "videoModel", placeholder: "Deskripsikan video yang ingin dibuat…" },
    audio: { label: "Lagu", key: "audioModel", placeholder: "Deskripsikan lagu/audio (genre, mood, lirik)…" },
  };
  const MAX_FILE_BYTES = 400 * 1024;
  const MAX_FILE_CHARS = 120000;
  const MAX_ATTACH = 8;
  const IMG_MAX_DIM = 1280;
  const TEXT_EXT = /\.(js|mjs|cjs|jsx|ts|tsx|py|rb|php|java|kt|kts|go|rs|c|h|cc|cpp|hpp|cs|swift|dart|lua|r|pl|scala|sh|bash|zsh|ps1|bat|cmd|html|htm|css|scss|sass|less|vue|svelte|astro|json|jsonc|json5|md|mdx|markdown|txt|text|csv|tsv|sql|yaml|yml|toml|ini|cfg|conf|env|xml|svg|graphql|gql|proto|dockerfile|makefile|gradle|properties|log|lock|gitignore|editorconfig|prisma|tf|hcl|tex|rst|adoc|ipynb)$/i;
  const SAVE_THROTTLE_MS = 100;

  // ---------------------------------------------------------------- helpers
  const $ = (s, el = document) => el.querySelector(s);
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const now = () => Date.now();
  const readJSON = (k, fb) => {
    try {
      const v = localStorage.getItem(k);
      return v ? JSON.parse(v) : fb;
    } catch {
      return fb;
    }
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const trimBase = (u) => String(u || "").trim().replace(/\/+$/, "");
  const isCoarse = matchMedia("(pointer: coarse)").matches;
  const fmtTime = (t) => new Date(t).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  const ICON = {
    copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>',
    retry: '<svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15m0 5v-5h5"/></svg>',
    trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
    brain: '<svg viewBox="0 0 24 24"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1.1 2V16h5v-.2c.1-.8.5-1.5 1.1-2A6 6 0 0 0 12 3z"/></svg>',
    chev: '<svg class="chev" viewBox="0 0 24 24"><path d="m7 10 5 5 5-5"/></svg>',
    alert: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/></svg>',
  };

  function toast(text, kind = "") {
    const d = document.createElement("div");
    d.className = "toast " + kind;
    d.textContent = text;
    $("#toasts").append(d);
    setTimeout(() => d.remove(), 3800);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;top:-1000px;opacity:0";
      document.body.append(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch { ok = false; }
      ta.remove();
      return ok;
    }
  }

  // ---------------------------------------------------------------- state & penyimpanan
  let settings = { ...DEFAULTS };
  let sessions = [];
  let currentId = null;
  let streaming = null; // { sid, mid, controller }
  let saveTimer = null;
  let lastSave = 0;
  let quotaWarned = false;
  const thinkOpen = new Map(); // msgId -> boolean (pilihan manual pengguna)

  function normalizeSessions(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const s of list) {
      if (!s || typeof s !== "object" || !Array.isArray(s.messages)) continue;
      const msgs = s.messages
        .filter((m) => m && (m.role === "user" || m.role === "assistant"))
        .map((m) => {
          const msg = {
            id: String(m.id || uid()),
            role: m.role,
            content: typeof m.content === "string" ? m.content : "",
            createdAt: Number(m.createdAt) || now(),
          };
          if (m.role === "assistant") {
            msg.reasoning = typeof m.reasoning === "string" ? m.reasoning : "";
            msg.model = m.model || "";
            msg.status = m.status || "done";
            if (m.error) msg.error = m.error;
            if (m.note) msg.note = String(m.note);
            if (m.thinkMs) msg.thinkMs = Number(m.thinkMs);
            if (msg.status === "streaming") {
              msg.status = "stopped";
              msg.note = "Streaming terputus karena halaman ditutup atau dimuat ulang. Bagian yang sudah masuk tetap tersimpan.";
            }
          }
          return msg;
        });
      out.push({
        id: String(s.id || uid()),
        title: String(s.title || "Chat tanpa judul").slice(0, 120),
        createdAt: Number(s.createdAt) || now(),
        updatedAt: Number(s.updatedAt) || Number(s.createdAt) || now(),
        messages: msgs,
      });
    }
    return out;
  }

  function loadState() {
    const st = readJSON(LS.settings, {});
    settings = { ...DEFAULTS, ...(st && typeof st === "object" ? st : {}) };
    settings.thinking = !!settings.thinking;
    sessions = normalizeSessions(readJSON(LS.sessions, []));
    currentId = localStorage.getItem(LS.current) || null;
    if (!sessions.some((s) => s.id === currentId)) currentId = null;
  }

  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    lastSave = now();
    try {
      localStorage.setItem(LS.sessions, JSON.stringify(sessions));
      localStorage.setItem(LS.current, currentId || "");
    } catch (e) {
      if (!quotaWarned) {
        quotaWarned = true;
        toast("Penyimpanan browser penuh. Export riwayat lalu hapus beberapa chat lama.", "err");
      }
    }
  }
  // Dipanggil setiap chunk streaming: menyimpan paling lambat 100 ms setelah chunk masuk.
  function saveSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(saveNow, Math.max(0, SAVE_THROTTLE_MS - (now() - lastSave)));
  }
  function saveSettings() {
    try { localStorage.setItem(LS.settings, JSON.stringify(settings)); } catch { toast("Gagal menyimpan pengaturan.", "err"); }
  }
  addEventListener("pagehide", saveNow);
  addEventListener("beforeunload", saveNow);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && saveNow());

  // Sinkron antar-tab
  addEventListener("storage", (e) => {
    if (streaming) return;
    if (e.key === LS.sessions || e.key === LS.settings) {
      loadState();
      renderAll();
    }
  });

  const current = () => sessions.find((s) => s.id === currentId) || null;
  const usesServerKey = () => true;

  function makeTitle(text) {
    const clean = String(text)
      .replace(/```[\s\S]*?(```|$)/g, " [kode] ")
      .replace(/[#*_>`~]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!clean) return "Chat baru";
    return clean.length > 52 ? clean.slice(0, 50).trimEnd() + "…" : clean;
  }

  // ---------------------------------------------------------------- <think> parsing
  const OPEN_RE = /<(think|thinking|reasoning)>/i;
  const CLOSE_RE = /<\/(think|thinking|reasoning)>/i;
  function splitThink(text, isStreaming) {
    let rest = text || "";
    let think = "";
    let answer = "";
    let open = false;
    // Beberapa model tidak mengirim tag pembuka, hanya </think>.
    if (!OPEN_RE.test(rest) && CLOSE_RE.test(rest)) {
      const m = rest.match(CLOSE_RE);
      think = rest.slice(0, m.index);
      rest = rest.slice(m.index + m[0].length);
    }
    while (rest) {
      const o = rest.match(OPEN_RE);
      if (!o) { answer += rest; break; }
      answer += rest.slice(0, o.index);
      rest = rest.slice(o.index + o[0].length);
      const c = rest.match(CLOSE_RE);
      if (!c) { think += (think ? "\n\n" : "") + rest; open = true; break; }
      think += (think ? "\n\n" : "") + rest.slice(0, c.index);
      rest = rest.slice(c.index + c[0].length);
    }
    if (isStreaming) answer = answer.replace(/<\/?t?h?i?n?k?i?n?g?$/i, (m) => (m.startsWith("<") ? "" : m));
    return { think: think.trim(), answer: answer.replace(/^\s+/, ""), open };
  }
  function partsOf(msg) {
    const sp = splitThink(msg.content, msg.status === "streaming");
    const reasoning = [msg.reasoning || "", sp.think].map((x) => x.trim()).filter(Boolean).join("\n\n");
    return { reasoning, answer: sp.answer, thinkOpen: sp.open };
  }

  // ---------------------------------------------------------------- markdown
  if (window.marked) marked.setOptions({ gfm: true, breaks: false });

  function fallbackMarkdown(src) {
    const blocks = [];
    let s = String(src).replace(/```([^\n`]*)\n([\s\S]*?)(```|$)/g, (_, lang, code) => {
      blocks.push(`<pre><code class="language-${esc(lang.trim().split(/\s+/)[0] || "")}">${esc(code)}</code></pre>`);
      return `\u0000${blocks.length - 1}\u0000`;
    });
    s = esc(s)
      .replace(/^### (.*)$/gm, "<h3>$1</h3>")
      .replace(/^## (.*)$/gm, "<h2>$1</h2>")
      .replace(/^# (.*)$/gm, "<h1>$1</h1>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/^[-*] (.*)$/gm, "<li>$1</li>")
      .split(/\n{2,}/)
      .map((p) => (/^<(h\d|li)|\u0000/.test(p) ? p : `<p>${p.replace(/\n/g, "<br>")}</p>`))
      .join("\n");
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[i]);
  }

  function renderMarkdown(src, target) {
    let html;
    if (window.marked && window.DOMPurify) {
      try {
        html = DOMPurify.sanitize(marked.parse(src || ""), { ADD_ATTR: ["target"] });
      } catch {
        html = fallbackMarkdown(src || "");
      }
    } else {
      html = fallbackMarkdown(src || "");
    }
    target.innerHTML = html;
    enhance(target);
  }

  function enhance(root) {
    root.querySelectorAll("pre").forEach((pre) => {
      if (pre.parentElement && pre.parentElement.classList.contains("code")) return;
      let code = pre.querySelector("code");
      if (!code) {
        code = document.createElement("code");
        code.textContent = pre.textContent;
        pre.textContent = "";
        pre.append(code);
      }
      const m = (code.className || "").match(/language-([\w#+.-]+)/i);
      const lang = m ? m[1].toLowerCase() : "";
      if (window.hljs && lang && hljs.getLanguage(lang)) {
        try { hljs.highlightElement(code); } catch { /* biarkan tanpa highlight */ }
      }
      const wrap = document.createElement("div");
      wrap.className = "code";
      const head = document.createElement("div");
      head.className = "code-head";
      const label = document.createElement("span");
      label.className = "code-lang";
      label.textContent = lang || "teks";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "copy-code";
      btn.setAttribute("aria-label", "Salin kode");
      btn.innerHTML = ICON.copy + "<span>Salin</span>";
      head.append(label, btn);
      pre.replaceWith(wrap);
      wrap.append(head, pre);
    });
    root.querySelectorAll("table").forEach((t) => {
      if (t.parentElement.classList.contains("table-wrap")) return;
      const w = document.createElement("div");
      w.className = "table-wrap";
      t.replaceWith(w);
      w.append(t);
    });
    root.querySelectorAll("a[href]").forEach((a) => {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    });
  }

  // ---------------------------------------------------------------- DOM refs
  const app = $("#app");
  const elMessages = $("#messages");
  const elThread = $("#thread");
  const elInput = $("#input");
  const elSend = $("#sendBtn");
  const elSessions = $("#sessions");
  const elTitle = $("#chatTitle");
  const elToBottom = $("#toBottom");

  // ---------------------------------------------------------------- scroll
  let stick = true;
  elThread.addEventListener("scroll", () => {
    stick = elThread.scrollHeight - elThread.scrollTop - elThread.clientHeight < 90;
    elToBottom.hidden = stick;
  }, { passive: true });
  const scrollBottom = (force) => {
    if (force || stick) {
      elThread.scrollTop = elThread.scrollHeight;
      stick = true;
      elToBottom.hidden = true;
    }
  };
  elToBottom.onclick = () => scrollBottom(true);

  // ---------------------------------------------------------------- render: sidebar
  function groupLabel(t) {
    const d = new Date(t);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diff = (today - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5;
    if (diff <= 0) return "Hari ini";
    if (diff === 1) return "Kemarin";
    if (diff < 7) return "7 hari terakhir";
    if (diff < 30) return "30 hari terakhir";
    return "Lebih lama";
  }

  function renderSessions() {
    const q = $("#searchSessions").value.trim().toLowerCase();
    const list = [...sessions]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .filter((s) => !q || s.title.toLowerCase().includes(q) || s.messages.some((m) => m.content.toLowerCase().includes(q)));
    elSessions.textContent = "";
    if (!list.length) {
      const e = document.createElement("div");
      e.className = "sess-empty";
      e.textContent = q ? "Tidak ada chat yang cocok." : "Belum ada riwayat. Mulai chat pertama kamu.";
      elSessions.append(e);
      return;
    }
    let last = "";
    for (const s of list) {
      const g = groupLabel(s.updatedAt);
      if (g !== last) {
        last = g;
        const l = document.createElement("div");
        l.className = "group-label";
        l.textContent = g;
        elSessions.append(l);
      }
      const row = document.createElement("div");
      row.className = "sess" + (s.id === currentId ? " on" : "");
      row.setAttribute("role", "button");
      row.tabIndex = 0;
      row.dataset.id = s.id;
      row.title = s.title;
      const t = document.createElement("span");
      t.className = "sess-title";
      t.textContent = s.title;
      row.append(t);
      if (streaming && streaming.sid === s.id) {
        const live = document.createElement("span");
        live.className = "live";
        live.title = "Sedang menjawab";
        row.append(live);
      }
      const del = document.createElement("button");
      del.className = "sess-del";
      del.type = "button";
      del.dataset.del = s.id;
      del.setAttribute("aria-label", "Hapus chat " + s.title);
      del.innerHTML = ICON.trash;
      row.append(del);
      elSessions.append(row);
    }
  }

  elSessions.addEventListener("click", (e) => {
    const del = e.target.closest("[data-del]");
    if (del) {
      e.stopPropagation();
      deleteSession(del.dataset.del);
      return;
    }
    const row = e.target.closest(".sess");
    if (row) openSession(row.dataset.id);
  });
  elSessions.addEventListener("keydown", (e) => {
    const row = e.target.closest(".sess");
    if (row && e.target === row && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      openSession(row.dataset.id);
    }
  });
  $("#searchSessions").addEventListener("input", renderSessions);

  // ---------------------------------------------------------------- render: thread
  function renderEmpty() {
    const wrap = document.createElement("div");
    wrap.className = "empty";
    wrap.innerHTML = `
      <h2>Apa yang mau kita <span>bangun</span> hari ini?</h2>
      <p>Tanya, tempel kode, atau minta penjelasan. Semua percakapan tersimpan otomatis di perangkat ini dan tetap ada setelah halaman dimuat ulang.</p>
      <div class="starters">
        <button class="starter" data-prompt="Buatkan fungsi debounce dan throttle di JavaScript lengkap dengan contoh penggunaan dan penjelasan singkat perbedaannya."><b>Debounce vs throttle</b>Fungsi JavaScript + contoh</button>
        <button class="starter" data-prompt="Jelaskan perbedaan SQL dan NoSQL dalam bentuk tabel, lalu beri rekomendasi kapan memakai masing-masing."><b>SQL atau NoSQL?</b>Bandingkan dalam tabel</button>
        <button class="starter" data-prompt="Review kode berikut, cari bug dan sarankan perbaikan:\n\n\`\`\`js\n\n\`\`\`"><b>Review kode</b>Cari bug & saran perbaikan</button>
        <button class="starter" data-prompt="Buatkan REST API sederhana dengan Node.js (tanpa framework) untuk CRUD daftar tugas, sertakan contoh request curl."><b>REST API Node.js</b>CRUD + contoh curl</button>
      </div>`;
    elMessages.append(wrap);
  }

  function renderThread() {
    const s = current();
    elMessages.textContent = "";
    elTitle.textContent = s ? s.title : "Chat baru";
    document.title = s ? `${s.title} · Dazxneltraz Agent` : "Dazxneltraz Agent";
    if (!s || !s.messages.length) {
      renderEmpty();
      return;
    }
    const lastAsst = [...s.messages].reverse().find((m) => m.role === "assistant");
    for (const m of s.messages) elMessages.append(m.role === "user" ? userEl(m) : assistantEl(m, m === lastAsst));
    requestAnimationFrame(() => scrollBottom(true));
  }

  function userEl(m) {
    const el = document.createElement("div");
    el.className = "msg user";
    el.dataset.id = m.id;
    const wrap = document.createElement("div");
    wrap.style.cssText = "display:flex;flex-direction:column;align-items:flex-end;max-width:100%";
    const b = document.createElement("div");
    b.className = "bubble";
    b.textContent = m.content;
    const acts = document.createElement("div");
    acts.className = "msg-actions";
    acts.innerHTML = `<button class="act" data-act="copy-user">${ICON.copy}<span>Salin</span></button>`;
    wrap.append(b, acts);
    el.append(wrap);
    return el;
  }

  function assistantEl(m, isLast) {
    const el = document.createElement("div");
    el.className = "msg assistant";
    el.dataset.id = m.id;
    el.innerHTML = `
      <div class="avatar" aria-hidden="true">A</div>
      <div class="body">
        <div class="meta"><span class="model"></span><span class="time"></span></div>
        <details class="think" hidden>
          <summary>${ICON.brain}<span class="label">Proses Berpikir</span><span class="secs"></span>${ICON.chev}</summary>
          <div class="think-body md"></div>
        </details>
        <div class="answer md"></div>
        <div class="status"></div>
        <div class="msg-actions"></div>
      </div>`;
    const det = $(".think", el);
    det.addEventListener("toggle", () => {
      if (det.dataset.auto === "1") { det.dataset.auto = ""; return; }
      thinkOpen.set(m.id, det.open);
    });
    updateAssistantEl(el, m, isLast);
    return el;
  }

  function updateAssistantEl(el, m, isLast) {
    const live = m.status === "streaming";
    const { reasoning, answer, thinkOpen: tagOpen } = partsOf(m);
    $(".model", el).textContent = m.model || "";
    $(".time", el).textContent = m.createdAt ? "· " + fmtTime(m.createdAt) : "";

    // Blok proses berpikir
    const det = $(".think", el);
    if (reasoning) {
      det.hidden = false;
      const thinkingNow = live && (!answer || tagOpen);
      det.classList.toggle("live", thinkingNow);
      $(".label", det).textContent = thinkingNow ? "Sedang berpikir" : "Proses Berpikir";
      const ms = m.thinkMs || (thinkingNow && m.thinkStart ? now() - m.thinkStart : 0);
      $(".secs", det).textContent = ms ? `· ${Math.max(1, Math.round(ms / 1000))} dtk` : "";
      const want = thinkOpen.has(m.id) ? thinkOpen.get(m.id) : thinkingNow;
      if (det.open !== want) {
        det.dataset.auto = "1";
        det.open = want;
      }
      const tb = $(".think-body", det);
      if (tb.dataset.src !== reasoning) {
        tb.dataset.src = reasoning;
        renderMarkdown(reasoning, tb);
        if (thinkingNow) tb.scrollTop = tb.scrollHeight;
      }
    } else {
      det.hidden = true;
    }

    // Jawaban
    const ans = $(".answer", el);
    if (ans.dataset.src !== answer) {
      ans.dataset.src = answer;
      renderMarkdown(answer, ans);
    }
    ans.classList.toggle("caret", live && !!answer && !tagOpen);

    // Status: mengetik / error / catatan
    const st = $(".status", el);
    st.textContent = "";
    if (live && !answer && !reasoning) {
      st.innerHTML = '<span class="typing" aria-label="Menunggu jawaban"><i></i><i></i><i></i></span>';
    }
    if (m.status === "error" && m.error) {
      const box = document.createElement("div");
      box.className = "err-box";
      box.innerHTML = ICON.alert;
      const txt = document.createElement("div");
      const b = document.createElement("b");
      b.textContent = m.error.title || "Terjadi kesalahan";
      const p = document.createElement("div");
      p.textContent = m.error.detail || "";
      txt.append(b, p);
      if (answer || reasoning) {
        const n = document.createElement("div");
        n.className = "note";
        n.textContent = "Bagian jawaban yang sempat masuk tetap tersimpan.";
        txt.append(n);
      }
      box.append(txt);
      st.append(box);
    }
    if (m.note && !live) {
      const n = document.createElement("div");
      n.className = "note";
      n.textContent = m.note;
      st.append(n);
    }

    // Aksi
    const acts = $(".msg-actions", el);
    if (live) {
      acts.textContent = "";
    } else {
      acts.innerHTML =
        (answer ? `<button class="act" data-act="copy-answer">${ICON.copy}<span>Salin Jawaban</span></button>` : "") +
        (isLast ? `<button class="act" data-act="retry">${ICON.retry}<span>Ulangi</span></button>` : "");
    }
  }

  // Render pembaruan streaming (dibatasi per frame)
  let rafPending = false;
  function scheduleStreamRender() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      if (!streaming) return;
      const s = sessions.find((x) => x.id === streaming.sid);
      const m = s && s.messages.find((x) => x.id === streaming.mid);
      const el = m && elMessages.querySelector(`.msg[data-id="${CSS.escape(m.id)}"]`);
      if (el) {
        updateAssistantEl(el, m, true);
        scrollBottom();
      }
    });
  }

  function refreshMessage(sid, m) {
    if (sid !== currentId) return;
    const el = elMessages.querySelector(`.msg[data-id="${CSS.escape(m.id)}"]`);
    if (el) {
      const s = current();
      const lastAsst = s && [...s.messages].reverse().find((x) => x.role === "assistant");
      updateAssistantEl(el, m, m === lastAsst);
    }
  }

  // Aksi pesan (delegasi)
  elMessages.addEventListener("click", async (e) => {
    const cbtn = e.target.closest(".copy-code");
    if (cbtn) {
      const code = cbtn.closest(".code").querySelector("pre code");
      const text = (code ? code.textContent : "").replace(/\n$/, "");
      const ok = await copyText(text);
      flash(cbtn, ok ? "Tersalin!" : "Gagal", ok);
      return;
    }
    const starter = e.target.closest(".starter");
    if (starter) {
      elInput.value = starter.dataset.prompt;
      autosize();
      elInput.focus();
      const pos = elInput.value.indexOf("```js\n");
      if (pos >= 0) elInput.setSelectionRange(pos + 6, pos + 6);
      return;
    }
    const act = e.target.closest("[data-act]");
    if (!act) return;
    const id = act.closest(".msg").dataset.id;
    const s = current();
    const m = s && s.messages.find((x) => x.id === id);
    if (!m) return;
    if (act.dataset.act === "copy-answer") {
      const ok = await copyText(partsOf(m).answer);
      flash(act, ok ? "Tersalin!" : "Gagal", ok);
    } else if (act.dataset.act === "copy-user") {
      const ok = await copyText(m.content);
      flash(act, ok ? "Tersalin!" : "Gagal", ok);
    } else if (act.dataset.act === "retry") {
      regenerate(m.id);
    }
  });

  function flash(btn, label, ok) {
    const span = btn.querySelector("span");
    const orig = btn.dataset.orig || span.textContent;
    btn.dataset.orig = orig;
    const origIcon = btn.querySelector("svg").outerHTML;
    btn.dataset.icon = btn.dataset.icon || origIcon;
    span.textContent = label;
    if (ok) {
      btn.classList.add("done");
      btn.querySelector("svg").outerHTML = ICON.check;
    }
    clearTimeout(btn._t);
    btn._t = setTimeout(() => {
      span.textContent = btn.dataset.orig;
      btn.classList.remove("done");
      const svg = btn.querySelector("svg");
      if (svg) svg.outerHTML = btn.dataset.icon;
    }, 1800);
  }

  // ---------------------------------------------------------------- sesi
  function openSession(id) {
    currentId = id;
    saveNow();
    renderAll();
    closeSide();
    restoreDraft();
  }
  function newChat() {
    currentId = null;
    saveNow();
    renderAll();
    closeSide();
    restoreDraft();
    elInput.focus();
  }
  function deleteSession(id) {
    const s = sessions.find((x) => x.id === id);
    if (!s) return;
    if (!confirm(`Hapus chat "${s.title}"? Tindakan ini tidak bisa dibatalkan.`)) return;
    if (streaming && streaming.sid === id) streaming.controller.abort();
    sessions = sessions.filter((x) => x.id !== id);
    if (currentId === id) currentId = null;
    saveNow();
    renderAll();
    toast("Chat dihapus.");
  }

  // ---------------------------------------------------------------- composer
  function autosize() {
    elInput.style.height = "auto";
    elInput.style.height = Math.min(elInput.scrollHeight, innerHeight * 0.4) + "px";
    updateComposer();
  }
  function updateComposer() {
    const busy = !!streaming;
    elSend.classList.toggle("stop", busy);
    elSend.setAttribute("aria-label", busy ? "Hentikan jawaban" : "Kirim");
    elSend.title = busy ? "Stop" : "Kirim";
    elSend.disabled = !busy && !elInput.value.trim();
  }
  let draftTimer;
  elInput.addEventListener("input", () => {
    autosize();
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      try { localStorage.setItem(LS.draft, elInput.value); } catch { /* abaikan */ }
    }, 250);
  });
  function restoreDraft() { /* draf bersifat global, tetap di kotak input */ autosize(); }

  elInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      if (e.ctrlKey || e.metaKey || (!e.shiftKey && !isCoarse)) {
        e.preventDefault();
        $("#composer").requestSubmit();
      }
    }
  });
  $("#composer").addEventListener("submit", (e) => {
    e.preventDefault();
    if (streaming) {
      streaming.controller.abort();
      return;
    }
    const text = elInput.value.trim();
    if (!text) return;
    elInput.value = "";
    try { localStorage.removeItem(LS.draft); } catch { /* abaikan */ }
    autosize();
    send(text);
  });
  if (isCoarse) $("#hint").innerHTML = "Tekan tombol kirim · riwayat tersimpan otomatis";

  // ---------------------------------------------------------------- kirim & streaming
  function send(text) {
    let s = current();
    if (!s) {
      s = { id: uid(), title: makeTitle(text), createdAt: now(), updatedAt: now(), messages: [] };
      sessions.unshift(s);
      currentId = s.id;
    } else if (!s.messages.some((m) => m.role === "user")) {
      s.title = makeTitle(text);
    }
    s.messages.push({ id: uid(), role: "user", content: text, createdAt: now() });
    startAssistant(s);
  }

  function regenerate(msgId) {
    if (streaming) return;
    const s = current();
    if (!s) return;
    const i = s.messages.findIndex((m) => m.id === msgId);
    if (i < 0) return;
    s.messages.splice(i);
    thinkOpen.delete(msgId);
    startAssistant(s);
  }

  function buildPayloadMessages(s, upto) {
    const out = [];
    const custom = String(settings.systemPrompt || "").trim();
    if (custom) out.push({ role: "system", content: custom });
    for (const m of s.messages) {
      if (m === upto) break;
      if (m.role === "user") out.push({ role: "user", content: m.content });
      else {
        const a = partsOf(m).answer.trim();
        if (a) out.push({ role: "assistant", content: a });
      }
    }
    return out;
  }

  function startAssistant(s) {
    const a = {
      id: uid(),
      role: "assistant",
      content: "",
      reasoning: "",
      model: settings.model || DEFAULTS.model,
      status: "streaming",
      createdAt: now(),
    };
    s.messages.push(a);
    s.updatedAt = now();
    saveNow();
    stick = true;
    streaming = { sid: s.id, mid: a.id, controller: new AbortController() };
    renderAll();
    runStream(s, a, streaming.controller);
  }

  class ChatError extends Error {
    constructor(title, detail) {
      super(title + (detail ? ": " + detail : ""));
      this.title = title;
      this.detail = detail;
    }
  }

  function extractErrorMessage(text) {
    try {
      const j = JSON.parse(text);
      const e = j.error || j;
      if (typeof e === "string") return e;
      return e.message || e.detail || e.msg || JSON.stringify(e).slice(0, 300);
    } catch {
      return String(text || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
    }
  }

  function httpError(res, text, viaProxy) {
    const msg = extractErrorMessage(text);
    const st = res.status;
    let title = `Error HTTP ${st}`;
    let hint = "";
    if (st === 401 || st === 403) {
      title += " — akses ditolak";
      hint = viaProxy ? "Kunci server ditolak. Isi API key kamu sendiri di Pengaturan." : "API key tidak valid atau tidak punya akses ke model ini. Periksa di Pengaturan.";
    } else if (st === 404) {
      title += " — tidak ditemukan";
      hint = viaProxy
        ? "Proxy /api/chat tidak tersedia (misalnya halaman dibuka dari file lokal). Isi API key di Pengaturan untuk terhubung langsung."
        : "Periksa Base URL dan nama model di Pengaturan.";
    } else if (st === 429) {
      title += " — terlalu banyak permintaan";
      const ra = res.headers.get("retry-after");
      hint = "Batas pemakaian tercapai." + (ra ? ` Coba lagi dalam ${ra} detik.` : " Tunggu sebentar lalu coba lagi.");
    } else if (st >= 500) {
      title += " — server bermasalah";
      hint = "Server AI sedang sibuk atau error. Coba lagi beberapa saat lagi, atau ganti model.";
    } else if (st === 400 || st === 422) {
      title += " — permintaan ditolak";
      hint = "Periksa nama model dan pengaturan lainnya.";
    }
    return new ChatError(title, [msg, hint].filter(Boolean).join(" — "));
  }

  async function runStream(s, a, controller) {
    const viaProxy = usesServerKey();
    const base = trimBase(settings.baseUrl) || DEFAULTS.baseUrl;
    const url = viaProxy ? PROXY_URL : base + "/chat/completions";
    const body = { model: a.model, messages: buildPayloadMessages(s, a), stream: true, deep: !!settings.thinking };
    if (settings.thinking) body.reasoning_effort = "high";
    const headers = { "Content-Type": "application/json", Accept: "text/event-stream" };
    if (!viaProxy) headers.Authorization = "Bearer " + String(settings.apiKey).trim();

    const doFetch = () =>
      fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: controller.signal });

    const onUpdate = () => {
      s.updatedAt = now();
      saveSoon();
      if (s.id === currentId) scheduleStreamRender();
    };

    try {
      if (viaProxy && location.protocol === "file:") {
        throw new ChatError("Kunci server tidak tersedia", "Halaman dibuka dari file lokal, jadi proxy Netlify tidak bisa dipakai. Isi API key di Pengaturan, atau buka situs dari alamat Netlify.");
      }
      let res;
      try {
        res = await doFetch();
      } catch (e) {
        if (e.name === "AbortError") throw e;
        throw networkError(e, viaProxy ? location.origin : base);
      }
      // Jika model menolak parameter Deep Think, ulangi sekali tanpa parameter itu.
      if (!res.ok && body.reasoning_effort && (res.status === 400 || res.status === 422)) {
        const t = await res.text();
        if (/reasoning|effort|unknown|unrecognized|unsupported/i.test(t)) {
          delete body.reasoning_effort;
          a.note = "Model ini tidak menerima parameter Deep Think, jadi dikirim tanpa parameter tersebut.";
          res = await doFetch();
        } else {
          throw httpError(res, t, viaProxy);
        }
      }
      if (!res.ok) throw httpError(res, await res.text().catch(() => ""), viaProxy);

      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (ct.includes("application/json") || !res.body) {
        const text = await res.text();
        applyFullResponse(text, a);
        onUpdate();
      } else {
        await readSSE(res, a, onUpdate);
      }
      if (!a.content.trim() && !a.reasoning.trim()) {
        throw new ChatError("Jawaban kosong", "Server menutup stream tanpa mengirim isi. Coba lagi atau ganti model.");
      }
      a.status = "done";
    } catch (e) {
      if (e.name === "AbortError") {
        a.status = "stopped";
        a.note = (a.content || a.reasoning) ? "Dihentikan. Bagian yang sudah masuk tetap tersimpan." : "Dihentikan sebelum ada jawaban.";
      } else {
        a.status = "error";
        a.error = e instanceof ChatError
          ? { title: e.title, detail: e.detail }
          : { title: "Terjadi kesalahan", detail: String(e && e.message ? e.message : e) };
      }
    } finally {
      if (a.thinkStart && !a.thinkMs) a.thinkMs = now() - a.thinkStart;
      delete a.thinkStart;
      s.updatedAt = now();
      if (streaming && streaming.mid === a.id) streaming = null;
      saveNow();
      updateComposer();
      renderSessions();
      refreshMessage(s.id, a);
      if (s.id === currentId) scrollBottom();
    }
  }

  function networkError(e, host) {
    let h = host;
    try { h = new URL(host).host; } catch { /* biarkan */ }
    if (!navigator.onLine) return new ChatError("Tidak ada koneksi internet", "Periksa jaringan kamu lalu kirim ulang.");
    return new ChatError(
      "Gagal terhubung ke server",
      `Permintaan ke ${h} gagal (${e && e.message ? e.message : "network error"}). Kemungkinan Base URL salah, server sedang down, atau server memblokir CORS untuk domain ini.`
    );
  }

  function textOf(v) {
    if (v == null) return "";
    if (typeof v === "string") return v;
    if (Array.isArray(v)) return v.map(textOf).join("");
    if (typeof v === "object") return textOf(v.text ?? v.content ?? v.value ?? "");
    return String(v);
  }

  function applyDelta(a, d) {
    const r = textOf(d.reasoning_content) || textOf(d.reasoning) || textOf(d.thinking);
    const c = textOf(d.content);
    if (r) {
      if (!a.thinkStart && !a.thinkMs) a.thinkStart = now();
      a.reasoning += r;
    }
    if (c) {
      a.content += c;
      // Hitung durasi berpikir saat jawaban (di luar <think>) mulai muncul
      const open = /<(think|thinking|reasoning)>/i.test(a.content) && !/<\/(think|thinking|reasoning)>/i.test(a.content);
      if (open && !a.thinkStart && !a.thinkMs) a.thinkStart = now();
      if (!open && a.thinkStart && !a.thinkMs && partsOf(a).answer) {
        a.thinkMs = now() - a.thinkStart;
        delete a.thinkStart;
      }
    }
    return !!(r || c);
  }

  function applyFullResponse(text, a) {
    let j;
    try {
      j = JSON.parse(text);
    } catch {
      throw new ChatError("Format respons tidak terduga", "Server tidak mengirim stream maupun JSON: " + text.slice(0, 200));
    }
    if (j.error) throw new ChatError("Server mengembalikan error", extractErrorMessage(text));
    const ch = j.choices && j.choices[0];
    const msg = ch && (ch.message || ch.delta);
    if (!msg) throw new ChatError("Format respons tidak terduga", "Field choices[0].message tidak ditemukan.");
    applyDelta(a, msg);
    if (ch.finish_reason === "length") a.note = "Jawaban terpotong karena mencapai batas token.";
  }

  async function readSSE(res, a, onUpdate) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let parsed = 0;
    let done = false;
    const junk = [];

    const handleLine = (raw) => {
      const line = raw.replace(/\r$/, "");
      if (!line || line.startsWith(":") || line.startsWith("event:") || line.startsWith("id:") || line.startsWith("retry:")) return;
      if (!line.startsWith("data:")) {
        junk.push(line);
        return;
      }
      const data = line.slice(5).trim();
      if (!data) return;
      if (data === "[DONE]") {
        done = true;
        return;
      }
      let j;
      try {
        j = JSON.parse(data);
      } catch {
        junk.push(data);
        return;
      }
      parsed++;
      if (j.error) throw new ChatError("Server mengirim error di tengah stream", extractErrorMessage(data));
      const ch = j.choices && j.choices[0];
      if (!ch) return;
      if (applyDelta(a, ch.delta || ch.message || {})) onUpdate();
      if (ch.finish_reason === "length") a.note = "Jawaban terpotong karena mencapai batas token.";
    };

    try {
      while (!done) {
        const { value, done: end } = await reader.read();
        if (end) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          handleLine(line);
          if (done) break;
        }
      }
      buf += dec.decode();
      if (buf.trim() && !done) handleLine(buf.trim());
    } catch (e) {
      if (e.name === "AbortError" || e instanceof ChatError) throw e;
      throw new ChatError("Koneksi terputus di tengah streaming", String(e && e.message ? e.message : e));
    } finally {
      reader.cancel().catch(() => {});
    }

    if (!parsed && junk.length) {
      // Mungkin server mengirim JSON biasa dengan content-type yang salah.
      const whole = junk.join("\n");
      try {
        applyFullResponse(whole, a);
        onUpdate();
        return;
      } catch (e) {
        if (e instanceof ChatError && e.title !== "Format respons tidak terduga") throw e;
      }
      throw new ChatError("Format stream tidak terduga", "Respons tidak berformat Server-Sent Events: " + whole.slice(0, 200));
    }
  }

  // ---------------------------------------------------------------- model picker
  let models = readJSON(LS.models, null);
  let modelsLoading = null;

  async function loadModels(force) {
    const base = trimBase(settings.baseUrl) || DEFAULTS.baseUrl;
    if (!force && models && models.base === base && now() - models.t < 6 * 36e5) return models.list;
    if (modelsLoading) return modelsLoading;
    modelsLoading = (async () => {
      try {
        const headers = {};
        if (!usesServerKey()) headers.Authorization = "Bearer " + String(settings.apiKey).trim();
        const r = await fetch(base + "/models", { headers });
        if (!r.ok) throw new Error("HTTP " + r.status);
        const j = await r.json();
        const list = (j.data || j.models || [])
          .filter((m) => m && m.id)
          .filter((m) => {
            const kind = m.bangunweb && m.bangunweb.kind;
            const out = (m.architecture && m.architecture.output_modalities) || [];
            return kind !== "image" && !(out.length && !out.includes("text"));
          })
          .map((m) => ({ id: m.id, name: m.display_name || m.name || "" }));
        models = { base, t: now(), list };
        try { localStorage.setItem(LS.models, JSON.stringify(models)); } catch { /* abaikan */ }
        return list;
      } catch {
        return models && models.base === base ? models.list : [];
      } finally {
        modelsLoading = null;
      }
    })();
    return modelsLoading;
  }

  const modelPop = $("#modelPop");
  const modelSearch = $("#modelSearch");
  const modelList = $("#modelList");
  let hlIndex = 0;

  function renderModelList() {
    const q = modelSearch.value.trim().toLowerCase();
    const list = ((models && models.list) || []).filter((m) => !q || m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q));
    modelList.textContent = "";
    if (!list.length) {
      const n = document.createElement("div");
      n.className = "pop-note";
      n.textContent = q ? `Tekan Enter untuk memakai "${modelSearch.value.trim()}"` : modelsLoading ? "Memuat daftar model…" : "Daftar model tidak tersedia. Ketik nama model lalu Enter.";
      modelList.append(n);
      return;
    }
    hlIndex = Math.min(hlIndex, list.length - 1);
    list.forEach((m, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pop-item" + (m.id === settings.model ? " on" : "") + (i === hlIndex ? " hl" : "");
      b.dataset.model = m.id;
      b.setAttribute("role", "option");
      const id = document.createElement("span");
      id.className = "id";
      id.textContent = m.id;
      const nm = document.createElement("span");
      nm.className = "nm";
      nm.textContent = m.name;
      b.append(id, nm);
      modelList.append(b);
    });
  }
  function setModel(id) {
    id = String(id || "").trim();
    if (!id) return;
    settings.model = id;
    saveSettings();
    renderSettingsBits();
    closeModelPop();
  }
  async function openModelPop() {
    modelPop.hidden = false;
    modelSearch.value = "";
    hlIndex = 0;
    renderModelList();
    modelSearch.focus();
    await loadModels();
    if (!modelPop.hidden) renderModelList();
  }
  function closeModelPop() { modelPop.hidden = true; }
  $("#modelBtn").onclick = () => (modelPop.hidden ? openModelPop() : closeModelPop());
  modelSearch.addEventListener("input", () => { hlIndex = 0; renderModelList(); });
  modelSearch.addEventListener("keydown", (e) => {
    const items = [...modelList.querySelectorAll(".pop-item")];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!items.length) return;
      hlIndex = (hlIndex + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items.forEach((x, i) => x.classList.toggle("hl", i === hlIndex));
      items[hlIndex].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      setModel(items[hlIndex] ? items[hlIndex].dataset.model : modelSearch.value);
    } else if (e.key === "Escape") {
      closeModelPop();
      $("#modelBtn").focus();
    }
  });
  modelList.addEventListener("click", (e) => {
    const b = e.target.closest("[data-model]");
    if (b) setModel(b.dataset.model);
  });
  document.addEventListener("click", (e) => {
    if (!modelPop.hidden && !e.target.closest(".model-pick")) closeModelPop();
  });

  // Deep Think toggle cepat
  $("#thinkToggle").onclick = () => {
    settings.thinking = !settings.thinking;
    saveSettings();
    renderSettingsBits();
    toast(settings.thinking ? "Deep Think aktif" : "Deep Think nonaktif");
  };

  function renderSettingsBits() {
    $("#modelLabel").textContent = settings.model || "default";
    $("#thinkToggle").setAttribute("aria-pressed", String(!!settings.thinking));
    const badge = $("#connBadge");
    const server = usesServerKey();
    badge.className = "conn " + (server ? "server" : "direct");
    badge.textContent = server ? "kunci server" : "kunci sendiri";
    badge.title = server
      ? "Memakai API key yang tersimpan aman di server Netlify"
      : "Terhubung langsung ke " + (trimBase(settings.baseUrl) || DEFAULTS.baseUrl);
  }

  // ---------------------------------------------------------------- pengaturan
  const dlg = $("#settings");
  function fillSettingsForm(src) {
    $("#setBase").value = src.baseUrl;
    $("#setKey").value = src.apiKey;
    $("#setModel").value = src.model;
    $("#setSystem").value = src.systemPrompt;
    $("#setThink").checked = !!src.thinking;
    updateKeyHelp();
  }
  function updateKeyHelp() {
    $("#keyHelp").textContent = $("#setKey").value.trim()
      ? "Memakai API key kamu sendiri. Browser terhubung langsung ke Base URL di atas."
      : "Kosong = memakai API key default yang tersimpan aman di server Netlify (tidak terlihat di browser), dengan Base URL default.";
  }
  function storageInfo() {
    let bytes = 0;
    for (const k of Object.values(LS)) bytes += ((localStorage.getItem(k) || "").length + k.length) * 2;
    const kb = bytes / 1024;
    $("#storageInfo").textContent = `${sessions.length} sesi · ±${kb < 1024 ? kb.toFixed(0) + " KB" : (kb / 1024).toFixed(2) + " MB"} di penyimpanan browser`;
  }
  async function openSettings() {
    fillSettingsForm(settings);
    storageInfo();
    dlg.showModal();
    closeSide();
    const list = await loadModels();
    const dl = $("#modelOptions");
    dl.textContent = "";
    for (const m of list) {
      const o = document.createElement("option");
      o.value = m.id;
      o.label = m.name;
      dl.append(o);
    }
  }
  $("#settingsBtn").onclick = openSettings;
  $("#closeSettings").onclick = () => dlg.close();
  $("#cancelSettings").onclick = () => dlg.close();
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  $("#setKey").addEventListener("input", updateKeyHelp);
  $("#toggleKey").onclick = () => {
    const k = $("#setKey");
    k.type = k.type === "password" ? "text" : "password";
    $("#toggleKey").textContent = k.type === "password" ? "Lihat" : "Sembunyi";
  };
  $("#resetDefaults").onclick = () => {
    fillSettingsForm({ ...DEFAULTS });
    toast("Form diisi nilai default. Klik Simpan untuk menerapkan.");
  };
  $("#wipeAll").onclick = () => {
    if (!sessions.length) return toast("Belum ada chat untuk dihapus.");
    if (!confirm(`Hapus SEMUA ${sessions.length} chat? Sebaiknya Export dulu sebagai cadangan.`)) return;
    if (streaming) streaming.controller.abort();
    sessions = [];
    currentId = null;
    thinkOpen.clear();
    saveNow();
    renderAll();
    storageInfo();
    toast("Semua chat dihapus.");
  };
  $("#settingsForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const base = trimBase($("#setBase").value) || DEFAULTS.baseUrl;
    try {
      const u = new URL(base);
      if (!/^https?:$/.test(u.protocol)) throw new Error();
    } catch {
      toast("Base URL tidak valid. Contoh: https://router.bangunweb.com/v1", "err");
      $("#setBase").focus();
      return;
    }
    const baseChanged = base !== trimBase(settings.baseUrl);
    settings = {
      baseUrl: base,
      apiKey: $("#setKey").value.trim(),
      model: $("#setModel").value.trim() || DEFAULTS.model,
      systemPrompt: $("#setSystem").value,
      thinking: $("#setThink").checked,
    };
    saveSettings();
    if (baseChanged) models = null;
    renderSettingsBits();
    dlg.close();
    toast("Pengaturan disimpan.", "ok");
  });

  // ---------------------------------------------------------------- export / import
  $("#exportBtn").onclick = () => {
    saveNow();
    let includeKey = false;
    if (settings.apiKey) includeKey = confirm("Sertakan API key kamu di file backup?\n\nOK = sertakan, Batal = tanpa API key.");
    const data = {
      app: "aurum-chat",
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: { ...settings, apiKey: includeKey ? settings.apiKey : "" },
      currentId,
      sessions,
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `aurum-chat-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast(`Export ${sessions.length} sesi berhasil.`, "ok");
  };
  $("#importBtn").onclick = () => $("#importFile").click();
  $("#importFile").addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      return toast("File bukan JSON yang valid.", "err");
    }
    const incoming = normalizeSessions(Array.isArray(data) ? data : data && data.sessions);
    const hasSettings = data && typeof data.settings === "object" && data.settings;
    if (!incoming.length && !hasSettings) return toast("Tidak ada riwayat atau pengaturan di file ini.", "err");

    if (streaming) streaming.controller.abort();
    let added = 0;
    let updated = 0;
    for (const s of incoming) {
      const i = sessions.findIndex((x) => x.id === s.id);
      if (i < 0) { sessions.push(s); added++; }
      else if (s.updatedAt >= sessions[i].updatedAt) { sessions[i] = s; updated++; }
    }
    if (hasSettings) {
      const st = data.settings;
      settings = {
        ...DEFAULTS,
        ...settings,
        ...Object.fromEntries(Object.entries(st).filter(([k]) => k in DEFAULTS)),
      };
      if (!st.apiKey) settings.apiKey = settings.apiKey || "";
      settings.thinking = !!settings.thinking;
      saveSettings();
      models = null;
    }
    if (data && data.currentId && sessions.some((s) => s.id === data.currentId)) currentId = data.currentId;
    saveNow();
    renderAll();
    toast(`Import selesai: ${added} sesi baru, ${updated} diperbarui${hasSettings ? ", pengaturan dipulihkan" : ""}.`, "ok");
  });

  // ---------------------------------------------------------------- sidebar mobile
  const openSide = () => app.classList.add("side-open");
  const closeSide = () => app.classList.remove("side-open");
  $("#openSide").onclick = openSide;
  $("#closeSide").onclick = closeSide;
  $("#scrim").onclick = closeSide;
  $("#newChat").onclick = newChat;
  $("#newChatTop").onclick = newChat;

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "o") {
      e.preventDefault();
      newChat();
    } else if (e.key === "Escape") {
      if (!modelPop.hidden) closeModelPop();
      closeSide();
    }
  });

  // ---------------------------------------------------------------- init
  function renderAll() {
    renderSessions();
    renderThread();
    renderSettingsBits();
    updateComposer();
  }

  function init() {
    loadState();
    if (window.marked) marked.setOptions({ gfm: true, breaks: false });
    try { elInput.value = localStorage.getItem(LS.draft) || ""; } catch { /* abaikan */ }
    renderAll();
    autosize();
    saveNow(); // simpan status "terputus" bila ada stream yang terpotong
    if (!isCoarse) elInput.focus();
    loadModels();
  }

  init();
})();
