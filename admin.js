/* Dazxneltraz Agent — panel admin: login, CRUD provider, prioritas, auto-detect model. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const TK = "dz.admin.token";
  let token = sessionStorage.getItem(TK) || "";
  let list = [];
  let dirty = false;
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function toast(msg, type = "") {
    const t = document.createElement("div");
    t.className = "toast " + type;
    t.textContent = msg;
    $("#toasts").appendChild(t);
    setTimeout(() => t.remove(), 4000);
  }
  async function api(path, opts = {}) {
    const r = await fetch("/api/admin/" + path, {
      ...opts,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    });
    let j = {};
    try { j = await r.json(); } catch { /* kosong */ }
    if (r.status === 401 && path !== "login") { logout(); throw new Error("Sesi berakhir, silakan login ulang."); }
    if (!r.ok) throw new Error((j.error && j.error.message) || "HTTP " + r.status);
    return j;
  }
  function show(logged) {
    $("#loginView").hidden = logged;
    $("#panelView").hidden = !logged;
    $("#saveBar").hidden = !logged;
    $("#logoutBtn").hidden = !logged;
  }
  function logout() { token = ""; sessionStorage.removeItem(TK); show(false); }
  const markDirty = () => { dirty = true; $("#saveBtn").textContent = "Simpan perubahan •"; };

  $("#loginView").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#loginErr").hidden = true;
    $("#loginBtn").disabled = true;
    try {
      const j = await api("login", { method: "POST", body: JSON.stringify({ username: $("#loginUser").value, password: $("#loginPass").value }) });
      token = j.token;
      sessionStorage.setItem(TK, token);
      $("#loginPass").value = "";
      show(true);
      await load();
    } catch (err) {
      $("#loginErr").textContent = err.message;
      $("#loginErr").hidden = false;
    } finally {
      $("#loginBtn").disabled = false;
    }
  });
  $("#logoutBtn").onclick = logout;

  async function load() {
    const j = await api("providers");
    list = j.providers.map((p) => ({ ...p, apiKey: "" }));
    dirty = false;
    $("#saveBtn").textContent = "Simpan perubahan";
    const note = $("#storeNote");
    if (j.storeOk === false) { note.className = "notice err"; note.textContent = "Netlify Blobs tidak dapat diakses: " + (j.storeError || "") + " — memakai Environment Variables."; }
    render();
    renderEnv(j.envProviders || []);
  }

  function render() {
    const box = $("#entries");
    box.innerHTML = "";
    $("#countBadge").textContent = list.length;
    if (!list.length) box.innerHTML = '<div class="notice">Belum ada entry. Klik "Tambah entry".</div>';
    list.forEach((p, i) => {
      const d = document.createElement("div");
      d.className = "entry" + (p.active ? "" : " off");
      const opts = (p.models || []).map((m) => `<option value="${esc(m)}">`).join("");
      d.innerHTML = `
        <div class="entry-head">
          <span class="prio">${i + 1}</span>
          <label class="field"><span>Label</span><input data-k="label" value="${esc(p.label)}" placeholder="mis. OpenRouter utama"></label>
          <label class="mini-switch"><input type="checkbox" data-k="active" ${p.active ? "checked" : ""}><span class="switch"></span>Aktif</label>
        </div>
        <div class="entry-grid">
          <label class="field"><span>Base URL</span><input data-k="baseUrl" value="${esc(p.baseUrl)}" placeholder="https://api.contoh.com/v1" spellcheck="false"></label>
          <label class="field"><span>API key</span><input data-k="apiKey" type="password" value="${esc(p.apiKey)}" placeholder="${p.hasKey ? "Tersimpan (" + esc(p.apiKeyMasked) + ") — kosongkan jika tidak diubah" : "sk-..."}" spellcheck="false" autocomplete="off"></label>
          <label class="field"><span>Model default</span><input data-k="model" list="ml-${esc(p.id)}" value="${esc(p.model)}" placeholder="Kosong = model yang diminta pengguna" spellcheck="false"><datalist id="ml-${esc(p.id)}">${opts}</datalist></label>
          <div class="field"><span>Model terdeteksi</span><small class="det ${p.modelsSource === "api" ? "ok" : ""}">${(p.models || []).length ? (p.models.length + " model (" + (p.modelsSource === "api" ? "dari /models" : "daftar umum") + ")") : "Belum dideteksi"}</small></div>
        </div>
        <div class="entry-actions">
          <button class="ghost sm" data-a="up" ${i === 0 ? "disabled" : ""}>↑</button>
          <button class="ghost sm" data-a="down" ${i === list.length - 1 ? "disabled" : ""}>↓</button>
          <button class="ghost sm" data-a="detect">Cek &amp; deteksi model</button>
          <span class="sp"></span>
          <button class="ghost sm warn" data-a="del">Hapus</button>
        </div>`;
      d.querySelectorAll("[data-k]").forEach((inp) => {
        inp.addEventListener(inp.type === "checkbox" ? "change" : "input", () => {
          p[inp.dataset.k] = inp.type === "checkbox" ? inp.checked : inp.value;
          if (inp.type === "checkbox") d.classList.toggle("off", !inp.checked);
          markDirty();
        });
      });
      d.querySelectorAll("[data-a]").forEach((b) => (b.onclick = () => action(b.dataset.a, i, b)));
      box.appendChild(d);
    });
  }
  function renderEnv(env) {
    $("#envBadge").textContent = env.length;
    $("#envEntries").innerHTML = env.map((p) => `<div class="entry"><div class="entry-head"><span class="badge">ENV</span><b>${esc(p.label)}</b><span class="det">${esc(p.baseUrl)} · ${esc(p.apiKeyMasked)}${p.model ? " · " + esc(p.model) : ""}</span></div></div>`).join("");
  }

  async function action(a, i, btn) {
    const p = list[i];
    if (a === "up" || a === "down") {
      const j = a === "up" ? i - 1 : i + 1;
      [list[i], list[j]] = [list[j], list[i]];
      markDirty();
      render();
    } else if (a === "del") {
      if (!confirm("Hapus entry ini?")) return;
      list.splice(i, 1);
      markDirty();
      render();
    } else if (a === "detect") {
      btn.disabled = true;
      btn.textContent = "Mendeteksi…";
      try {
        const body = p.apiKey ? { baseUrl: p.baseUrl, apiKey: p.apiKey } : { id: p.id, baseUrl: p.baseUrl };
        const j = await api("detect", { method: "POST", body: JSON.stringify(body) });
        p.models = j.models || [];
        p.modelsSource = j.source;
        if (!p.model && j.source === "api" && p.models.length) p.model = "";
        markDirty();
        render();
        toast((j.ok ? "✓ " : "⚠ ") + (j.message || j.count + " model") + ` (${j.ms} ms)`, j.ok ? "ok" : "err");
      } catch (e) {
        toast(e.message, "err");
        btn.disabled = false;
        btn.textContent = "Cek & deteksi model";
      }
    }
  }

  $("#addBtn").onclick = () => {
    list.push({ id: uid(), label: "", baseUrl: "", apiKey: "", model: "", models: [], modelsSource: "", active: true, hasKey: false });
    markDirty();
    render();
  };
  $("#bulkBtn").onclick = () => { $("#bulkBox").hidden = !$("#bulkBox").hidden; };
  $("#bulkCancel").onclick = () => { $("#bulkBox").hidden = true; };
  $("#bulkAdd").onclick = () => {
    const base = $("#bulkBase").value.trim();
    const keys = $("#bulkKeys").value.split(/\r?\n/).map((k) => k.trim()).filter(Boolean);
    if (!base || !keys.length) return toast("Isi Base URL dan minimal satu API key.", "err");
    keys.forEach((k, n) => list.push({ id: uid(), label: `Key ${n + 1}`, baseUrl: base, apiKey: k, model: $("#bulkModel").value.trim(), models: [], modelsSource: "", active: true }));
    $("#bulkKeys").value = "";
    $("#bulkBox").hidden = true;
    markDirty();
    render();
  };
  $("#reloadBtn").onclick = () => { if (!dirty || confirm("Buang perubahan yang belum disimpan?")) load().catch((e) => toast(e.message, "err")); };
  $("#saveBtn").onclick = async () => {
    $("#saveBtn").disabled = true;
    try {
      const providers = list.map((p) => ({ id: p.id, label: p.label, baseUrl: p.baseUrl, apiKey: p.apiKey, model: p.model, models: p.models, modelsSource: p.modelsSource, active: p.active }));
      await api("providers", { method: "PUT", body: JSON.stringify({ providers }) });
      toast("Konfigurasi tersimpan.", "ok");
      await load();
    } catch (e) {
      toast(e.message, "err");
    } finally {
      $("#saveBtn").disabled = false;
    }
  };
  window.addEventListener("beforeunload", (e) => { if (dirty) e.preventDefault(); });

  if (token) { show(true); load().catch((e) => toast(e.message, "err")); } else show(false);
})();
