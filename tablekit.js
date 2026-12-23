/* Muqeem Desk: search and filter on every screen.
   - one bar per screen: free-text search over every table and list, plus drop-down filters built from the columns
   - every long drop-down in a dialog gets its own search box
   - global search (Ctrl+K) over people, renewals, visas, contracts, loans, leave and screens
   Display only: hidden rows stay in the data, and exports and payroll always use all records. */
(function (root) {
  "use strict";
  const DIAC = /[\u064B-\u0652\u0640]/g;
  function norm(s) {
    return String(s == null ? "" : s).toLowerCase().replace(DIAC, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
      .replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/\s+/g, " ").trim();
  }
  /* text typed with the keyboard in the other language still finds the record */
  const KE = "qwertyuiop[]asdfghjkl;'zxcvnm,./", KA = "ضصثقفغعهخحجدشسيبلاتنمكطئءؤرىةوزظ";
  function swapKeys(s) { return String(s || "").toLowerCase().replace(/لا/g, "\u0001").split("").map(c => { if (c === "\u0001") return "b"; if (c === "b") return "لا"; let i = KA.indexOf(c); if (i >= 0) return KE[i]; i = KE.indexOf(c); return i >= 0 ? KA[i] : c; }).join(""); }
  const matches = (hay, q) => { const H = norm(hay), has = x => norm(x).split(" ").every(w => H.includes(w)); return has(q) || has(swapKeys(q)); };
  const DATEISH = /^\d{1,2} \S+ \d{4}$|^\d{4}-\d\d(-\d\d)?$|^[-+\d.,%\s/:×]+$|^\d+d$|^Expired \d+d$/;
  /* choose the columns worth a drop-down: few distinct, short, not numbers or dates */
  function facet(values) {
    const v = values.filter(x => x && x !== "—"), set = [...new Set(v)];
    if (set.length < 2 || set.length > 40 || set.some(x => x.length > 44)) return null;
    if (v.filter(x => DATEISH.test(x)).length > v.length * 0.3) return null;
    if (set.length > 6 && set.length > v.length * 0.6) return null;
    return set.sort((a, b) => a.localeCompare(b, "ar", { numeric: true }));
  }
  const num = s => { const t = String(s || "").replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/,/g, "").trim(); return /^\(?-?\d+(\.\d+)?\)?$/.test(t) ? (/^\(/.test(t) ? -1 : 1) * parseFloat(t.replace(/[()]/g, "")) : null; };
  const API = { norm, matches, swapKeys, facet, num };
  if (typeof module !== "undefined" && module.exports) { module.exports = API; return; }

  root.TableKit = function (MQ) {
    const { S, $, h } = MQ, T = s => (root.I18N ? root.I18N.tr(s) : s);
    let cur = { view: null, q: "", f: {}, open: false }, blocks = [], focus = null;
    const LIST = ".alert,.org li,.mcard,.lease-card,.att-row", SKIP = ["Employee", "Request", "Loan", "Ref", "Next step", "Current expiry → New expiry"];
    const firstText = c => { const p = c.querySelector(".pill"); if (p) return p.textContent.trim(); const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.nodeValue.trim()) return n.nodeValue.trim(); return ""; };
    const empOf = r => { const a = r.querySelector("[data-profile],[data-empstatus]"); if (a) return MQ.empBy(a.dataset.profile || a.dataset.empstatus);
      const w = document.createTreeWalker(r, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const m = n.nodeValue.match(/[A-Z]+-\d+/), e = m && MQ.empBy(m[0]); if (e) return e; } return null; };
    const tag = (o, e) => { o.raw += " " + [e.empNo, e.hrNo, e.nameEn, e.nameAr, e.iqamaNo, e.nationalId, e.phone, e.jobTitle, e.costCentre].filter(Boolean).join(" "); o.k["Cost centre"] = MQ.E.costCentre(e) || o.k["Cost centre"] || ""; if (!o.k.Nationality) o.k.Nationality = e.nationality || ""; };

    function before() {
      const a = document.activeElement; focus = a && a.id && a.closest && a.closest("#tkBar") ? { id: a.id, p: a.selectionStart } : null;
      if (cur.view !== S.ui.view) cur = { view: S.ui.view, q: "", f: {}, open: false };
    }
    function collect(V) {
      blocks = [];
      const seen = new Set();
      V.querySelectorAll("table").forEach(t => {
        const rows = [...t.tBodies].reduce((a, b) => a.concat([...b.rows]), []); if (!rows.length || !t.tHead || t.closest("[data-notk]")) return;
        const heads = [...t.tHead.rows[t.tHead.rows.length - 1].cells].map(c => ({ l: firstText(c), n: c.classList.contains("n") }));
        const items = rows.map(r => {
          const group = r.cells.length === 1 && r.cells[0].colSpan > 1 && heads.length > 1, o = { el: r, group, raw: r.textContent, k: {}, el2: null };
          if (!group) { if (heads.length <= 20) heads.forEach((c, i) => { if (c.l && !c.n && r.cells[i]) o.k[c.l] = firstText(r.cells[i]); }); const e = empOf(r); if (e) tag(o, e); }
          return o; });
        const foot = t.tFoot ? [...t.tFoot.rows].map(r => { let i = 0; return [...r.cells].map(c => { const at = i; i += c.colSpan; return { c, at, span: c.colSpan, html: c.innerHTML, v: num(c.textContent) }; }); }) : [];
        blocks.push({ t, items, foot });
      });
      const parents = new Map();
      V.querySelectorAll(LIST).forEach(x => { if (seen.has(x) || x.closest("table") || x.closest("[data-notk]")) return; const p = x.matches(".org li") ? V.querySelector(".org") : x.parentNode; if (!parents.has(p)) parents.set(p, []); parents.get(p).push(x); });
      parents.forEach((els, p) => {
        const twin = blocks.find(b => b.t && !b.twin && b.items.length === els.length && els[0].classList.contains("mcard"));
        if (twin) { twin.twin = true; twin.items.forEach((o, i) => { o.el2 = els[i]; }); return; }
        blocks.push({ list: p, items: els.map(el => { const o = { el, raw: el.textContent, k: {}, tree: el.tagName === "LI" }, e = empOf(el); if (e) tag(o, e); else if (el.classList.contains("att-row")) o.fixed = true; return o; }) });
      });
      if (S.ui.view === "settings") V.querySelectorAll(".panel").forEach(p => { const f = [...p.querySelectorAll(".field")]; if (f.length > 2) blocks.push({ list: p, quiet: true, items: f.map(el => ({ el, raw: el.textContent, k: {} })) }); });
      if (S.ui.view === "guide") V.querySelectorAll("li").forEach(el => { if (!el.closest(".org")) blocks.push({ list: el.parentNode, quiet: true, items: [{ el, raw: el.textContent, k: {} }] }); });
    }
    function after() {
      const V = $("#view"); if (!V || S.essOnly || S.kiosk || S.ui.view === "me") return;
      collect(V); const all = blocks.reduce((a, b) => a.concat(b.items.filter(x => !x.group && !x.fixed)), []);
      if (S.ui.view === "dashboard" ? all.length < 2 : !all.length && !V.querySelector("table,.empty")) return;
      const own = V.querySelector("#empQ,input.search,input[type=search]"), heads = [];
      blocks.forEach(b => b.items.forEach(o => Object.keys(o.k).forEach(k => { if (!heads.includes(k)) heads.push(k); })));
      const hasStatus = V.querySelector("#empStatus");
      const facets = heads.filter(k => !SKIP.includes(k) && !(k === "Status" && hasStatus)).map(k => ({ k, v: facet(all.filter(o => k in o.k).map(o => o.k[k])) })).filter(x => x.v).slice(0, 7);
      Object.keys(cur.f).forEach(k => { if (cur.f[k] && !facets.some(x => x.k === k && x.v.includes(cur.f[k]))) { const x = facets.find(y => y.k === k); if (x) x.v.push(cur.f[k]); else facets.push({ k, v: [cur.f[k]] }); } });
      if (own && !facets.length) return;
      const bar = document.createElement("div"); bar.id = "tkBar"; bar.className = "tk" + (cur.open ? " open" : "");
      bar.innerHTML = (own ? "" : `<input id="tkQ" class="search" type="search" autocomplete="off" placeholder="Search this screen…" aria-label="Search this screen…" value="${h(cur.q)}">`) +
        (facets.length ? `<button type="button" class="btn tk-more" id="tkMore" aria-expanded="${cur.open}">Filters</button><div class="tk-f">${facets.map((x, i) => `<select id="tkF${i}" data-k="${h(x.k)}" aria-label="${h(x.k)}"><option value="">${h(x.k)}</option>${x.v.map(v => `<option value="${h(v)}" ${cur.f[x.k] === v ? "selected" : ""}>${h(v)}</option>`).join("")}</select>`).join("")}</div>` : "") +
        `<span class="sub tk-n" id="tkN" role="status"></span><button type="button" class="btn sm" id="tkX" hidden>Clear</button>`;
      const hz = V.querySelector(":scope>.hz"); V.insertBefore(bar, hz ? hz.nextSibling : V.firstChild);
      bar.addEventListener("input", ev => { if (ev.target.id === "tkQ") { cur.q = ev.target.value; apply(); } });
      bar.addEventListener("change", ev => { if (ev.target.dataset.k) { cur.f[ev.target.dataset.k] = ev.target.value; apply(); } });
      bar.addEventListener("click", ev => {
        if (ev.target.id === "tkMore") { cur.open = !cur.open; bar.classList.toggle("open", cur.open); ev.target.setAttribute("aria-expanded", String(cur.open)); }
        if (ev.target.id === "tkX") { cur.q = ""; cur.f = {}; if ($("#tkQ")) $("#tkQ").value = ""; bar.querySelectorAll("select").forEach(s => { s.value = ""; }); apply(); } });
      apply();
      if (focus) { const el = document.getElementById(focus.id); if (el) { el.focus({ preventScroll: true }); try { el.setSelectionRange(focus.p, focus.p); } catch (e) {} } }
    }
    function apply() {
      const f = Object.keys(cur.f).filter(k => cur.f[k]), on = !!norm(cur.q) || f.length > 0; let n = 0, tot = 0;
      blocks.forEach(b => {
        let g = null, gHit = false, shown = 0; const keep = new Set();
        b.items.forEach(o => {
          if (o.fixed) { keep.add(o); return; }
          const q = !norm(cur.q) || matches(o.raw + " " + o.el.textContent, cur.q);
          if (o.group) { g = o; gHit = !!norm(cur.q) && q && !f.length; if (!on || gHit) keep.add(o); return; }
          tot++; const ok = (q || gHit) && f.every(k => o.k[k] === cur.f[k]);
          if (ok) { keep.add(o); if (g) keep.add(g); shown++; n++; } });
        if (b.items.some(o => o.tree)) b.items.forEach(o => { if (keep.has(o)) b.items.forEach(p => { if (p !== o && p.el.contains(o.el)) keep.add(p); }); });
        b.items.forEach(o => { const v = keep.has(o) ? "" : "none"; o.el.style.display = v; if (o.el2) o.el2.style.display = v; });
        if (b.t) { foot(b, on, shown); const p = b.t.closest(".stack>.panel"); if (p) p.style.display = on && !shown ? "none" : ""; }
        if (b.list && b.quiet) { const p = b.list.closest(".panel"); if (p) p.dataset.tk = ""; }
      });
      $("#tkN").textContent = on ? `${n} of ${tot}` : ""; $("#tkX").hidden = !on;
      const M = $("#tkMore"); if (M) M.textContent = T("Filters") + (f.length ? ` (${f.length})` : "");
      const bar = $("#tkBar"); let e = $("#tkEmpty"); if (on && !n && !e) { e = document.createElement("div"); e.id = "tkEmpty"; e.className = "sub"; e.style.padding = "0 0 12px"; e.textContent = "Nothing matches. Clear the search or the filters."; bar.after(e); } else if (e && (n || !on)) e.remove();
    }
    /* totals follow the filter, but only where the total really is the sum of its column; otherwise a dash */
    function foot(b, on, shown) {
      b.foot.forEach(r => r.forEach(x => {
        if (x.v == null || x.span > 1) return; if (!on) { x.c.innerHTML = x.html; return; }
        const val = o => { const c = !o.group && o.el.cells[x.at]; return c ? (num(firstText(c)) || 0) : 0; }, all = b.items.reduce((s, o) => s + val(o), 0);
        const vis = b.items.reduce((s, o) => s + (o.el.style.display === "none" ? 0 : val(o)), 0);
        x.c.textContent = Math.abs(all - x.v) < 0.02 * Math.max(1, b.items.length) ? MQ.money(vis) : "—"; }));
    }

    /* long drop-downs in dialogs */
    function modal() {
      const M = $("#modalRoot"); if (!M) return;
      M.querySelectorAll("select").forEach(s => {
        if (s.dataset.tk || s.options.length < 13) return; s.dataset.tk = "1"; combo(s); });
      const t = [...M.querySelectorAll(".body table")].filter(x => x.tBodies[0] && x.tBodies[0].rows.length > 7 && !x.dataset.tk);
      t.forEach(x => { x.dataset.tk = "1"; const i = document.createElement("input"); i.type = "search"; i.className = "search"; i.placeholder = "Search…"; i.style.marginBottom = "8px"; const w = x.closest(".tbl-wrap") || x; w.parentNode.insertBefore(i, w); const rows = [...x.tBodies[0].rows], raw = rows.map(r => r.textContent); i.addEventListener("input", () => rows.forEach((r, k) => { r.style.display = !i.value || matches(raw[k] + " " + r.textContent, i.value) ? "" : "none"; })); });
    }
    /* one box: type in it and the list below narrows */
    let cn = 0;
    function combo(s) {
      const id = "tkc" + (++cn), box = document.createElement("div"); box.className = "tk-combo";
      box.innerHTML = `<input id="${id}" type="text" role="combobox" autocomplete="off" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}l" placeholder="Type a name or number to search…"><div id="${id}l" class="tk-list" role="listbox" hidden></div>`;
      s.parentNode.insertBefore(box, s); s.style.display = "none";
      const lab = [...document.querySelectorAll("label")].find(l => l.htmlFor === s.id); if (lab && s.id) lab.htmlFor = id;
      const i = box.firstChild, list = box.lastChild; let at = 0, hits = [];
      i.disabled = s.disabled;
      const show = () => { const o = s.options[s.selectedIndex]; i.value = o && o.value ? o.textContent.trim() : ""; };
      const close = () => { list.hidden = true; i.setAttribute("aria-expanded", "false"); i.removeAttribute("aria-activedescendant"); };
      const mark = () => { [...list.children].forEach((x, k) => x.setAttribute("aria-selected", String(k === at))); const e = list.children[at]; if (e && e.id) { i.setAttribute("aria-activedescendant", e.id); e.scrollIntoView({ block: "nearest" }); } };
      const draw = q => {
        hits = [...s.options].filter(o => o.value && (!norm(q) || matches(o.textContent + " " + o.value + " " + extra(o.value), q)));
        at = Math.max(0, norm(q) ? 0 : hits.findIndex(o => o.value === s.value));
        list.innerHTML = hits.map((o, k) => `<div role="option" class="no-tr" id="${id}o${k}" data-i="${k}">${h(o.textContent.trim())}</div>`).join("") || `<div class="sub">Nothing found</div>`;
        list.hidden = false; i.setAttribute("aria-expanded", "true"); mark(); };
      const pick = k => { const o = hits[k]; if (!o) return; s.value = o.value; show(); close(); s.dispatchEvent(new Event("input", { bubbles: true })); s.dispatchEvent(new Event("change", { bubbles: true })); };
      i.addEventListener("focus", () => { i.select(); draw(""); });
      i.addEventListener("click", () => { if (list.hidden) draw(""); });
      i.addEventListener("input", ev => { ev.stopPropagation(); draw(i.value); });
      i.addEventListener("change", ev => ev.stopPropagation());
      i.addEventListener("blur", () => { close(); show(); });
      i.addEventListener("keydown", ev => {
        if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); if (list.hidden) return draw(""); at = Math.min(hits.length - 1, Math.max(0, at + (ev.key === "ArrowDown" ? 1 : -1))); mark(); }
        else if (ev.key === "Enter" && !list.hidden) { ev.preventDefault(); pick(at); }
        else if (ev.key === "Escape" && !list.hidden) { ev.preventDefault(); ev.stopPropagation(); close(); show(); } });
      list.addEventListener("mousedown", ev => { ev.preventDefault(); const o = ev.target.closest("[data-i]"); if (o) pick(+o.dataset.i); });
      s.addEventListener("change", show); show();
    }
    const extra = v => { const e = MQ.empBy(v); return e ? [e.nameAr, e.nameEn, e.iqamaNo, e.nationalId, e.hrNo, e.phone].join(" ") : ""; };

    /* global search */
    function index() {
      const L = [], nm = no => { const e = MQ.empBy(no); return e ? (e.nameAr || e.nameEn || no) : no || ""; }, add = (type, t, s, attr, hay) => L.push({ type, t, s, attr, hay: norm([t, s, hay].join(" ")) });
      MQ.VIEWS.filter(v => v.id).forEach(v => add("Screen", v.en, v.ar, `data-nav="${v.id}" data-close="1"`, ""));
      S.employees.forEach(e => add("Employee", e.nameAr || e.nameEn || e.empNo, [e.empNo, e.jobTitle, MQ.E.costCentre(e)].filter(Boolean).join(" · "), `data-profile="${h(e.empNo)}"`, [e.nameEn, e.hrNo, e.iqamaNo, e.nationalId, e.passportNo, e.phone, e.email, e.nationality, e.status, e.department].join(" ")));
      S.renewals.forEach(r => add("Iqama renewal", r.id + " · " + nm(r.empNo), MQ.E.renewalStatus(r), `data-openren="${h(r.id)}"`, r.empNo + " " + extra(r.empNo) + " " + (r.sadadNo || "")));
      S.visas.forEach(v => add("Jawazat service", v.id + " · " + nm(v.empNo), v.type, `data-openvisa="${h(v.id)}"`, v.empNo + " " + extra(v.empNo)));
      S.contracts.forEach(c => add("Contract", (c.branch || c.vendor || c.id), [c.id, c.vendor, c.refNo].filter(Boolean).join(" · "), c.category === "Branch Rent" ? `data-lease="${h(c.id)}"` : `data-editcon="${h(c.id)}"`, [c.category, c.city, c.costCentre].join(" ")));
      S.loans.forEach(l => add("Loan", l.id + " · " + nm(l.empNo), MQ.money(l.amount), `data-loan="${h(l.id)}"`, l.empNo + " " + extra(l.empNo)));
      S.leaves.forEach(l => add("Leave", l.id + " · " + nm(l.empNo), (l.from || "") + " → " + (l.to || ""), `data-nav="leave" data-close="1"`, l.empNo + " " + extra(l.empNo) + " " + l.type));
      (API.sources || []).forEach(fn => { try { fn(add, nm, extra); } catch (e) { console.error(e); } });
      return L;
    }
    function openGlobal() {
      const L = index(); MQ.openModal("Search everything · بحث شامل", `<input id="gsQ" class="search" type="search" autocomplete="off" placeholder="Name, Iqama, employee number, contract, screen…" style="width:100%;max-width:none"><div id="gsR" class="mlist gs-r"></div>`, []);
      const q = $("#gsQ"), draw = () => { const w = norm(q.value).split(" ").filter(Boolean), w2 = norm(swapKeys(q.value)).split(" ").filter(Boolean), hit = w.length ? L.filter(x => w2.every(k => x.hay.includes(k)) || w.every(k => x.hay.includes(k) || norm(T(x.type) + " " + T(x.t)).includes(k))) : L.filter(x => x.type === "Screen");
        $("#gsR").innerHTML = hit.slice(0, 40).map(x => `<button type="button" class="mcard gs" ${x.attr}><span class="t">${h(x.t)}</span><span class="r"><span class="pill p-grey">${h(x.type)}</span></span><span class="s">${h(x.s || "")}</span></button>`).join("") + (hit.length > 40 ? `<div class="sub">${hit.length - 40} more. Type more letters to narrow the list.</div>` : !hit.length ? `<div class="empty"><b>Nothing found</b></div>` : ""); };
      q.addEventListener("input", draw); q.addEventListener("keydown", ev => { if (ev.key === "Enter") { const b = $("#gsR button"); if (b) b.click(); } }); draw(); setTimeout(() => q.focus(), 30);
    }
    document.addEventListener("keydown", ev => { if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k" && !S.essOnly && !S.signedOut) { ev.preventDefault(); openGlobal(); } });
    return { before, after, modal, openGlobal };
  };
  root.TableKitAPI = API;
})(typeof window !== "undefined" ? window : this);
