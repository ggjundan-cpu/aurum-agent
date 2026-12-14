/* Dazxneltraz Agent — panel admin provider. Token disimpan di sessionStorage. */
(() => {
  "use strict";
  const $ = (s, el = document) => el.querySelector(s);
  const TK = "dz.admin.token";
  let token = sessionStorage.getItem(TK) || "";
  let providers = [];
  let dirty = false;

  const toast = (t, k = "") => {
    const d = document.createElement("div");
    d.className = "toast " + k;
    d.textContent = t;
    $("#toasts").append(d);
    setTimeout(() => d.remove(), 3800);
  };
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

  async function api(path, opts = {}) {
    const r = await fetch("/api/admin/" + path, {
      ...opts,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && path !== "login") { logout(); throw new Error(j.error?.message || "Sesi berakhir."); }
    if (!r.ok) throw new Error(j.error?.message || "HTTP " + r.status);
    return j;
  }

  function setDirty(v = true) {
    dirty = v;
    $("#dirty").textContent = v ? "Ada perubahan belum disimpan." : "";
  }

  // ------------------------------------------------------------ render
  function render() {
    const list = $("#provList");
    list.textContent = "";
    providers.forEach((p, i) => {
      const li = $("#provTpl").content.firstElementChild.cloneNode(true);
      li.dataset.id = p.id;
      $(".prov-rank", li).textContent = "#" + (i + 1);
      $(".prov-label", li).value = p.label;
      $(".prov-base", li).value = p.baseUrl;
      $(".prov-model", li).value = p.model;
      $(".prov-active", li).checked = p.active;
      $(".prov-key", li).value = p.apiKey || "";
      $(".prov-key", li).placeholder = p.hasKey ? `tersimpan (${p.keyMask}) — kosongkan untuk tetap` : "sk-… / bwr_live_…";
      li.classList.toggle("off", !p.active);
      list.append(li);
    });
    if (!providers.length) list.innerHTML = '<li class="adm-sub" style="list-style:none;padding:8px 0">Belum ada provider. Klik “Tambah provider”.</li>';
  }

  const fields = { label: ".prov-label", baseUrl: ".prov-base", model: ".prov-model", apiKey: ".prov-key" };
  $("#provList").addEventListener("input", (e) => {
    const li = e.target.closest(".prov");
    const p = li && providers.find((x) => x.id === li.dataset.id);
    if (!p) return;
    for (const [k, sel] of Object.entries(fields)) if (e.target.matches(sel)) p[k] = e.target.value;
    if (e.target.matches(".prov-active")) { p.active = e.target.checked; li.classList.toggle("off", !p.active); }
    setDirty();
  });
  $("#provList").addEventListener("click", async (e) => {
    const li = e.target.closest(".prov");
    if (!li) return;
    const i = providers.findIndex((x) => x.id === li.dataset.id);
    const p = providers[i];
    if (e.target.matches(".prov-eye")) {
      const k = $(".prov-key", li);
      k.type = k.type === "password" ? "text" : "password";
      e.target.textContent = k.type === "password" ? "Lihat" : "Sembunyi";
      return;
    }
    const a = e.target.dataset.a;
    if (!a) return;
    if (a === "up" && i > 0) [providers[i - 1], providers[i]] = [providers[i], providers[i - 1]];
    else if (a === "down" && i < providers.length - 1) [providers[i + 1], providers[i]] = [providers[i], providers[i + 1]];
    else if (a === "del") { if (!confirm(`Hapus provider "${p.label || p.baseUrl}"?`)) return; providers.splice(i, 1); }
    else if (a === "test") {
      const out = $(".prov-test", li);
      out.className = "prov-test";
      out.textContent = "Mengetes…";
      try {
        const r = await api("test", { method: "POST", body: JSON.stringify({ id: p.id, baseUrl: p.baseUrl, apiKey: p.apiKey }) });
        out.classList.add(r.ok ? "ok" : "bad");
        out.textContent = r.ok ? `OK · ${r.models} model · ${r.ms} ms` : `Gagal ${r.status || ""} ${r.message || ""}`.trim();
      } catch (err) {
        out.classList.add("bad");
        out.textContent = err.message;
      }
      return;
    } else return;
    setDirty();
    render();
  });
  $("#addProv").onclick = () => {
    providers.push({ id: uid(), label: "Provider " + (providers.length + 1), baseUrl: "", apiKey: "", model: "", active: true, hasKey: false });
    setDirty();
    render();
    const last = $("#provList").lastElementChild;
    last && $(".prov-base", last).focus();
  };
  $("#imgModel").oninput = $("#vidModel").oninput = () => setDirty();

  function applyView(v) {
    providers = v.providers.map((p) => ({ ...p, apiKey: "" }));
    $("#imgModel").value = v.imageModel || "";
    $("#vidModel").value = v.videoModel || "";
    const b = $("#srcBadge");
    b.className = "conn " + (v.source === "blobs" ? "server" : "direct");
    b.textContent = v.source === "blobs" ? "aktif: Netlify Blobs" : "aktif: Env fallback";
    const n = $("#envNote");
    n.hidden = v.source === "blobs";
    n.textContent = v.envFallback?.length
      ? `Belum ada provider aktif di Blobs. Saat ini memakai Environment Variables: ${v.envFallback.map((x) => `${x.baseUrl} (${x.keyMask})`).join(", ")}.`
      : "Belum ada provider aktif di Blobs maupun Environment Variables. Chat tidak akan berfungsi sampai provider ditambahkan.";
    setDirty(false);
    render();
  }

  $("#saveAll").onclick = async () => {
    for (const p of providers) {
      if (!p.baseUrl.trim()) return toast(`Base URL provider "${p.label}" kosong.`, "err");
      if (!p.apiKey.trim() && !p.hasKey) return toast(`API key provider "${p.label}" kosong.`, "err");
    }
    $("#saveAll").disabled = true;
    try {
      const v = await api("config", {
        method: "PUT",
        body: JSON.stringify({ providers: providers.map(({ id, label, baseUrl, apiKey, model, active }) => ({ id, label, baseUrl, apiKey, model, active })), imageModel: $("#imgModel").value, videoModel: $("#vidModel").value }),
      });
      applyView(v);
      toast("Tersimpan.", "ok");
    } catch (e) {
      toast(e.message, "err");
    } finally {
      $("#saveAll").disabled = false;
    }
  };

  // ------------------------------------------------------------ auth
  async function enter() {
    try {
      applyView(await api("config"));
      $("#loginForm").hidden = true;
      $("#panel").hidden = false;
      $("#logout").hidden = false;
    } catch (e) {
      if (token) toast(e.message, "err");
    }
  }
  function logout() {
    token = "";
    sessionStorage.removeItem(TK);
    $("#loginForm").hidden = false;
    $("#panel").hidden = true;
    $("#logout").hidden = true;
  }
  $("#logout").onclick = logout;
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("#lgErr");
    err.hidden = true;
    $("#lgBtn").disabled = true;
    try {
      const r = await api("login", { method: "POST", body: JSON.stringify({ username: $("#lgUser").value.trim(), password: $("#lgPass").value }) });
      token = r.token;
      sessionStorage.setItem(TK, token);
      $("#lgPass").value = "";
      await enter();
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    } finally {
      $("#lgBtn").disabled = false;
    }
  });
  addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
  if (token) enter();
})();
