/* Staff phone app: sign-in with a one-time code, and five screens for the employee (check-in, requests, expenses, pay, my file).
   HR side: who has the app, new codes, printed slips. The server decides what each employee can see (migrations 009+). */
(function (root) {
  "use strict";
  const DAY = 86400000, ms = d => Date.parse(d + "T00:00:00Z"), between = (a, b) => Math.round((ms(b) - ms(a)) / DAY);
  const normCode = s => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
  const showCode = c => { c = normCode(c); return c.length > 5 ? c.slice(0, 5) + "-" + c.slice(5) : c; };
  const hashCode = hash => { const m = /(?:^|[#&])join=([A-Za-z0-9-]+)/.exec(String(hash || "")), c = m ? normCode(m[1]) : ""; return c.length === 10 ? c : ""; };
  const joinLink = (base, code) => String(base).split("#")[0].split("?")[0] + "#join=" + normCode(code);
  const message = (nameAr, nameEn, code, link) => `السلام عليكم ${nameAr || nameEn}\nتطبيق الموظفين: الحضور والإجازات والرواتب.\nافتح الرابط من جوالك:\n${link}\nالرمز: ${showCode(code)}\nيعمل الرمز مرة واحدة وينتهي بعد 7 أيام. لا ترسله لأحد.\n\nHello ${nameEn || nameAr}\nStaff app: attendance, leave and pay.\nOpen the link on your phone. Code: ${showCode(code)}\nIt works once and expires in 7 days. Do not share it.`;
  function expiries(home, iqama, today) {
    const e = home.emp || {}, out = [], add = (l, d) => { if (d) out.push({ l, d, n: between(today, d) }); };
    add(e.saudi ? "National ID" : "Iqama", iqama); add("Passport", e.passportExpiry); add("Medical insurance", e.insuranceExpiry); add("Employment contract", (e.hr || {}).contractEnd);
    (home.documents || []).forEach(d => add(d.type, d.expiry)); return out.sort((a, b) => a.n - b.n);
  }
  const EARN = [["basic", "Basic salary"], ["housing", "Housing"], ["transport", "Transport"], ["otherAllow", "Other allowances"], ["ot", "Overtime"], ["bonus", "Bonus"]];
  const CUT = [["gosiEe", "GOSI"], ["absence", "Absence"], ["unpaidLeave", "Unpaid leave"], ["sickDeduction", "Sick leave"], ["loan", "Loan installment"], ["fine", "Fines"], ["otherDeduction", "Other deductions"]];
  const slip = p => ({ earn: EARN.filter(x => +p[x[0]] > 0).map(x => [x[1], +p[x[0]]]), cut: CUT.filter(x => +p[x[0]] > 0).map(x => [x[1], +p[x[0]]]) });
  const accessState = (a, now) => a && a.active ? "Active" : a && a.code_expires && Date.parse(a.code_expires) > now ? "Code sent" : "No access";
  function claimProblem(c, today) {
    if (!(+c.amount > 0)) return "Enter the amount."; if (!c.date || c.date > today || between(c.date, today) > 365) return "Check the receipt date.";
    if (+c.vat > Math.round(+c.amount * 1500 / 115) / 100 + 0.02) return "VAT is more than 15% of the amount before VAT."; if (!c.file) return "Attach a photo of the receipt."; return "";
  }
  const L = { normCode, showCode, hashCode, joinLink, message, expiries, slip, accessState, claimProblem };
  if (typeof module !== "undefined" && module.exports) module.exports = L;

  root.Staff = function (MQ) {
    const { S, $, h, money, fd, toast, openModal, closeModal, confirmBox, E } = MQ, U = S.ui, today = MQ.today;
    const T = x => root.I18N ? root.I18N.tr(x) : x, ar = () => root.I18N && root.I18N.lang === "ar", nm = e => (ar() ? e.nameAr || e.nameEn : e.nameEn || e.nameAr) || e.empNo || "";
    const errText = e => (e && e.message) || String(e), pill = (t, c) => `<span class="pill ${c}">${h(t)}</span>`;
    const COL = { Approved: "p-green", APPROVED: "p-green", Paid: "p-green", Submitted: "p-amber", PENDING: "p-amber", Rejected: "p-red", REJECTED: "p-red", Withdrawn: "p-grey" };
    const stat = r => { const s = r.withdrawn ? "Withdrawn" : r.status || "APPROVED"; return pill({ PENDING: "Waiting for HR", Submitted: "Waiting for HR", APPROVED: "Approved", REJECTED: "Rejected" }[s] || s, COL[s] || "p-grey"); };
    const LT = { ANNUAL: "Annual leave", SICK: "Sick leave", MATERNITY: "Maternity", PATERNITY: "Paternity", MARRIAGE: "Marriage", BEREAVEMENT: "Bereavement", HAJJ: "Hajj", EXAM: "Exam", UNPAID: "Unpaid" };
    const CATS = ["Fuel", "Travel", "Meals and hospitality", "Office supplies", "Maintenance", "Communications", "Other"];
    const month = m => new Date(m + "-01T00:00:00Z").toLocaleDateString(ar() ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
    const H = () => S.home, empty = (t, s) => `<div class="empty"><b>${t}</b>${s}</div>`;

    async function rpc(fn, args) { const { data, error } = await MQ.sb.rpc(fn, args); if (error) throw error; return data; }
    async function load() { try { S.home = await rpc("my_home") || {}; S.homeErr = ""; } catch (e) { S.homeErr = errText(e); } MQ.render(); }
    let at = 0;
    function start() { at = Date.now(); load(); document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && Date.now() - at > 60000) { at = Date.now(); load(); } }); }

    /* ---------- employee screens ---------- */
    const wrap = f => () => {
      if (S.homeErr && !H()) return `<div class="me"><div class="me-card">${empty("Your file could not load", h(S.homeErr))}<button class="btn" data-st="reload">Try again</button></div></div>`;
      if (!H()) return `<div class="me"><div class="me-card"><span class="spin"></span> Loading…</div></div>`;
      if (!H().emp) return `<div class="me"><div class="me-card">${empty("This sign-in is not linked to an employee", "Ask HR.")}</div></div>`; return `<div class="me">${f(H())}</div>`;
    };
    const balance = home => { const e = home.emp; if (!e.hr || !e.hr.hireDate) return null; try { return MQ.HRX().leaveBalance(e, home.leaves, today(), { leave: Object.assign({}, MQ.HRX().DEFAULT_HR.leave, home.leaveRules || {}) }); } catch (x) { console.error(x); return null; } };
    const row = (t, s, r) => `<div class="st-row"><span><b>${t}</b><span class="sub">${s}</span></span>${r}</div>`;
    const vRequests = wrap(home => {
      const b = balance(home), lv = home.leaves.slice().sort((a, c) => (c.from || "").localeCompare(a.from || ""));
      return `<div class="me-card st-lead"><span class="sub">Annual leave balance</span><div class="st-big">${b ? Math.floor(b.balance * 10) / 10 : "—"}<small>${b ? T("days") : ""}</small></div>${b ? `<div class="sub">${b.entitlementPerYear} days a year</div>` : `<div class="sub">HR has not recorded your hire date yet.</div>`}<button class="btn pri st-go" data-st="leave">Request leave</button></div>
        <div class="me-card"><h2>My leave</h2>${lv.length ? lv.slice(0, 12).map(l => row(LT[l.type] || l.type, `${fd(l.from)} → ${fd(l.to)}`, `<span class="st-end">${stat(l)}${l.status === "PENDING" ? `<button class="btn sm" data-st="leaveX|${h(l.id)}">Withdraw</button>` : ""}</span>`)).join("") : `<div class="sub">No leave recorded.</div>`}</div>
        ${MQ.AU && MQ.AU.myRequests ? MQ.AU.myRequests(home.emp) : ""}`;
    });
    const vClaims = wrap(home => {
      const w = home.claims.filter(c => c.status === "Submitted" || c.status === "Approved"), tot = w.reduce((a, c) => a + (+c.amount || 0), 0);
      return `<div class="me-card st-lead"><span class="sub">Owed to me</span><div class="st-big">${money(tot)}<small>${T("SAR")}</small></div><div class="sub">Waiting for approval or payment</div><button class="btn pri st-go" data-st="claim">Send a receipt</button></div>
        <div class="me-card"><h2>My expenses</h2>${home.claims.length ? home.claims.slice(0, 30).map(c => row(h(c.category), fd(c.date), `<span class="st-end"><b class="mono">${money(c.amount)}</b>${stat(c)}${c.status === "Submitted" && c.source === "phone" ? `<button class="btn sm" data-st="claimX|${h(c.id)}">Withdraw</button>` : ""}</span>`)).join("") : `<div class="sub">Take a photo of a receipt and send it. HR approves it and you are paid back.</div>`}</div>`;
    });
    const vPay = wrap(home => {
      if (!home.payslips.length) return `<div class="me-card">${empty("No payslips yet", "Your payslip appears here after payroll is closed for the month.")}</div>`;
      const i = Math.max(0, home.payslips.findIndex(p => p.month === U.slip)), p = home.payslips[i], s = slip(p), lines = (a, sign) => a.map(x => `<div class="st-line"><span>${x[0]}</span><b class="mono">${sign}${money(x[1])}</b></div>`).join("");
      return `<div class="me-card st-lead"><span class="sub no-tr">${h(month(p.month))}</span><div class="st-big">${money(p.net)}<small>${T("SAR")}</small></div><div class="sub"><span>Net pay</span>${home.emp.ibanEnd ? ` · <span class="no-tr" dir="ltr">IBAN •••• ${h(home.emp.ibanEnd)}</span>` : ""}</div></div>
        <div class="me-card"><h2>Earnings</h2>${lines(s.earn, "")}<div class="st-line tot"><span>Total earnings</span><b class="mono">${money(p.gross)}</b></div>${s.cut.length ? `<h2 style="margin-top:18px">Deductions</h2>${lines(s.cut, "−")}<div class="st-line tot"><span>Total deductions</span><b class="mono">−${money(p.deductions)}</b></div>` : ""}</div>
        ${home.payslips.length > 1 ? `<div class="me-card"><h2>Earlier months</h2>${home.payslips.map(x => `<button class="st-pick" data-st="slip|${h(x.month)}" aria-pressed="${x === p}"><span class="no-tr">${h(month(x.month))}</span><b class="mono">${money(x.net)}</b></button>`).join("")}</div>` : ""}`;
    });
    const vMine = wrap(home => {
      const e = home.emp, iq = E.effectiveExpiry(e, home.renewals), ex = expiries(home, iq, today()), loans = home.loans.map(l => [l, MQ.loanBalance(l)]).filter(x => x[1] > 0), open = home.notices.filter(n => !n.statement && n.status !== "Approved");
      return `<div class="me-card"><h2 class="no-tr" style="font-size:20px">${h(nm(e))}</h2><div class="sub">${h(e.jobTitle || "")}</div><div class="st-line"><span>Employee number</span><b class="mono">${h(e.hrNo || e.empNo)}</b></div>${e.idEnd ? `<div class="st-line"><span>${e.saudi ? "National ID" : "Iqama"}</span><b class="mono" dir="ltr">•••• ${h(e.idEnd)}</b></div>` : ""}${e.hr.hireDate ? `<div class="st-line"><span>Hire date</span><b>${fd(e.hr.hireDate)}</b></div>` : ""}</div>
        ${home.notices.length ? `<div class="me-card${open.length ? " st-warn" : ""}"><h2>Notices from HR</h2>${home.notices.map(n => row(h(n.violation || ""), `${T("Notice date")}: ${fd(n.notifiedDate)}${n.type ? " · " + T({ WARN: "Written warning", FINE: "Fine from pay", SUSPEND: "Suspension without pay", DELAY: "Raise or promotion delayed", DISMISS: "Dismissal with end of service" }[n.type] || n.type) + (n.days ? ` (${n.days})` : "") : ""}`, n.statement ? pill("Statement sent", "p-green") : n.status === "Approved" ? pill("Decided", "p-grey") : `<button class="btn sm pri" data-st="state|${h(n.id)}">Give my statement</button>`)).join("")}</div>` : ""}
        <div class="me-card"><h2>My documents</h2>${ex.length ? ex.map(x => row(h(x.l), fd(x.d), pill(x.n < 0 ? "Expired" : x.n + "d", x.n < 0 ? "p-red" : x.n <= 60 ? "p-amber" : "p-green"))).join("") : `<div class="sub">No expiry dates recorded.</div>`}</div>
        <div class="me-card"><h2>Items with me</h2>${home.custody.length ? home.custody.map(c => row(h(c.item || c.kind), [c.serial && h(c.serial), c.handedDate && fd(c.handedDate)].filter(Boolean).join(" · "), c.ackDate ? pill("Received", "p-green") : `<button class="btn sm pri" data-st="ack|${h(c.id)}">I received it</button>`)).join("") : `<div class="sub">Nothing handed to you.</div>`}</div>
        ${loans.length ? `<div class="me-card"><h2>Loans and advances</h2>${loans.map(([l, b]) => row(`${money(b)} ${T("SAR")}`, `${T("Monthly installment")}: ${money(l.monthly)}`, pill("Remaining", "p-blue"))).join("")}</div>` : ""}
        <div class="me-card"><h2>This phone</h2><p class="sub">Add the app to your home screen: open the browser menu, then “Add to Home Screen”.</p><div class="row" style="margin-top:12px"><button class="btn" data-st="device">Use on another phone</button><button class="btn" data-act="userMenu">Account · sign out</button></div></div>`;
    });

    function leaveForm() {
      const t = today(); openModal("Request leave", `<div class="fgrid"><div class="field"><label for="sl_t">Leave type</label><select id="sl_t">${Object.keys(LT).map(k => `<option value="${k}">${LT[k]}</option>`).join("")}</select></div><div class="field"><label for="sl_f">From</label><input id="sl_f" type="date" value="${t}"></div><div class="field"><label for="sl_u">To</label><input id="sl_u" type="date" value="${t}"></div><div class="field"><label for="sl_n">Note</label><input id="sl_n" maxlength="500"></div></div><div class="sub" id="sl_c" style="margin-top:10px"></div>`,
        [{ label: "Cancel", fn: closeModal }, { label: "Send to HR", cls: "pri", fn: once(async () => { await rpc("my_leave", { p_type: $("#sl_t").value, p_from: $("#sl_f").value || null, p_to: $("#sl_u").value || null, p_note: $("#sl_n").value }); closeModal(); toast("Request sent to HR"); await load(); }) }]);
      const upd = () => { const a = $("#sl_f").value, b = $("#sl_u").value, n = a && b ? between(a, b) + 1 : 0, bal = balance(H()); $("#sl_c").textContent = n > 0 ? T(`${n} calendar days`) + ($("#sl_t").value === "ANNUAL" && bal && n > bal.balance ? ". " + T("This request is more than the available balance.") : "") : T("The end date must be on or after the start date."); };
      ["sl_t", "sl_f", "sl_u"].forEach(i => $("#" + i).addEventListener("input", upd)); upd();
    }
    /* a phone photo is 3 to 8 MB; 1800 px is enough to read a receipt */
    async function shrink(f) {
      if (!/^image\//.test(f.type)) return f; let bmp; try { bmp = await createImageBitmap(f); } catch (e) { if (/^image\/(jpeg|png|webp)$/.test(f.type)) return f; throw new Error("This photo could not be read. Take it again or choose a PDF."); }
      const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height)), c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k); const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
      return new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error("This photo could not be read. Take it again or choose a PDF.")), "image/jpeg", 0.82));
    }
    let sent = null; // a receipt already uploaded is reused when the form is sent again after an error
    function claimForm() {
      sent = null; openModal("Send a receipt", `<label class="st-photo" for="sc_f"><b id="sc_l">Photo of the receipt</b><span class="sub">Take a photo, or choose a picture or PDF</span><input id="sc_f" type="file" accept="image/*,application/pdf"></label><div class="fgrid" style="margin-top:14px"><div class="field"><label for="sc_a">Amount with VAT (SAR)</label><input id="sc_a" type="number" inputmode="decimal" min="0" step="any"></div><div class="field"><label for="sc_v">VAT (if shown)</label><input id="sc_v" type="number" inputmode="decimal" min="0" step="any"></div><div class="field"><label for="sc_d">Receipt date</label><input id="sc_d" type="date" value="${today()}" max="${today()}"></div><div class="field"><label for="sc_c">Category</label><select id="sc_c">${CATS.map(c => `<option value="${c}">${c}</option>`).join("")}</select></div><div class="field wide"><label for="sc_n">What was it for?</label><input id="sc_n" maxlength="500"></div></div>`,
        [{ label: "Cancel", fn: closeModal }, { label: "Send to HR", cls: "pri", fn: once(async () => {
          const f = $("#sc_f").files[0], c = { amount: $("#sc_a").value, vat: $("#sc_v").value, date: $("#sc_d").value, file: f }, form = $("#sc_a"), cat = $("#sc_c").value, note = $("#sc_n").value, p = claimProblem(c, today()); if (p) { toast(p); return; }
          if (!sent || sent.f !== f) { const b = await shrink(f); if (b.type !== "application/pdf" && !/^image\/(jpeg|png|webp)$/.test(b.type)) throw new Error("Use a PDF, JPG, PNG or WebP file."); if (b.size > 10485760) throw new Error("The file is larger than 10 MB.");
            const path = `claims/${H().emp.empNo}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${{ "application/pdf": "pdf", "image/png": "png", "image/webp": "webp" }[b.type] || "jpg"}`, { error } = await MQ.sb.storage.from("hr-files").upload(path, b, { contentType: b.type, upsert: false }); if (error) throw error; sent = { f, path }; }
          await rpc("my_claim", { p_category: cat, p_date: c.date, p_amount: +c.amount, p_vat: +c.vat || 0, p_note: note, p_path: sent.path }); if (form.isConnected) closeModal(); toast("Receipt sent to HR"); await load(); }) }]);
      $("#sc_f").addEventListener("change", ev => { const f = ev.target.files[0]; $("#sc_l").textContent = f ? f.name : T("Photo of the receipt"); $("#sc_l").classList.toggle("no-tr", !!f); });
    }
    function stateForm(id) {
      const n = H().notices.find(x => x.id === id); if (!n) return; openModal("Give my statement", `<p><b>${h(n.violation || "")}</b></p><div class="field"><label for="ss_t">Your statement</label><textarea id="ss_t" rows="5" maxlength="2000"></textarea></div><p class="sub">You can send it once. HR reads it before any decision (Labor Law Art. 71).</p>`,
        [{ label: "Cancel", fn: closeModal }, { label: "Send to HR", cls: "pri", fn: once(async () => { const t = $("#ss_t").value.trim(); if (t.length < 3) { toast("Write your statement."); return; } await rpc("my_statement", { p_id: id, p_text: t }); closeModal(); toast("Statement sent"); await load(); }) }]);
    }
    let busy = false; // one send at a time, and the button says so
    const once = f => async () => { if (busy) return; busy = true; const b = Array.from(document.querySelectorAll("#ov button.pri, #ov button.danger")).pop(), old = b && b.textContent; if (b) { b.disabled = true; b.textContent = T("Sending…"); }
      try { await f(); } catch (e) { toast(errText(e)); } finally { busy = false; if (b && b.isConnected) { b.disabled = false; b.textContent = old; } } };

    /* ---------- HR: who has the app ---------- */
    let acc = null, accErr = "", loading = false;
    async function loadAcc() { loading = true; try { acc = {}; (await rpc("staff_access") || []).forEach(a => { acc[a.emp_no] = a; }); accErr = ""; } catch (e) { acc = {}; accErr = /could not find|does not exist|schema cache/i.test(errText(e)) ? "Staff codes are not switched on in the database yet." : errText(e); } loading = false; MQ.render(); }
    const people = () => S.employees.filter(e => !/exit|transfer|huroob/i.test(e.status || "")), ccOf = e => e.costCentre || e.branch || "";
    const shown = () => people().filter(e => (!U.saF || accessState(acc[e.empNo], Date.now()) === U.saF));
    function vStaff() {
      if (!["admin", "hr"].includes(MQ.role)) return `<div class="panel">${empty("Only HR can manage staff access", "")}</div>`;
      if (!acc) { if (!loading) loadAcc(); return `<div class="panel"><span class="spin"></span> Loading…</div>`; }
      const n = { Active: 0, "Code sent": 0, "No access": 0 }; people().forEach(e => n[accessState(acc[e.empNo], Date.now())]++); const list = shown().sort((a, b) => a.empNo.localeCompare(b.empNo)), wait = list.filter(e => accessState(acc[e.empNo], Date.now()) === "No access");
      return `<div class="mhead"><p>Each employee opens the app with a one-time code, without email or password. Employees see only their own records.</p>${wait.length && !accErr ? `<button class="btn pri" data-st="bulk">Create codes for the people shown</button>` : ""}</div>${accErr ? `<div class="warnbox">${h(accErr)}</div>` : ""}
        <div class="att-bar"><div class="chips" style="margin:0">${[["", "All", people().length], ["Active", "Active", n.Active], ["Code sent", "Code sent", n["Code sent"]], ["No access", "No access", n["No access"]]].map(([k, l, c]) => `<button class="chip" data-st="saF|${k}" aria-pressed="${(U.saF || "") === k}">${l} <b>${c}</b></button>`).join("")}</div></div>
        <div class="tbl-wrap"><table><thead><tr><th>Employee</th><th>Cost centre</th><th>Access</th><th>Last seen</th><th></th></tr></thead><tbody>${list.map(e => { const a = acc[e.empNo], s = accessState(a, Date.now()); return `<tr><td><b class="no-tr">${h(nm(e))}</b><div class="sub">${h(e.empNo)}</div></td><td class="no-tr">${h(ccOf(e))}</td><td>${pill(s, s === "Active" ? "p-green" : s === "Code sent" ? "p-amber" : "p-grey")}</td><td>${a && a.last_seen ? fd(a.last_seen.slice(0, 10)) : "—"}</td><td><button class="btn sm" data-st="invite|${h(e.empNo)}" ${accErr ? "disabled" : ""}>New code</button>${s !== "No access" ? ` <button class="btn sm" data-st="revoke|${h(e.empNo)}">Remove access</button>` : ""}</td></tr>`; }).join("")}</tbody></table></div>`;
    }
    let codes = [];
    async function invite(nos) {
      const rows = []; for (let i = 0; i < nos.length; i += 300) rows.push(...(await rpc("staff_invite", { p_emps: nos.slice(i, i + 300) }) || []));
      codes = rows.map(r => ({ e: MQ.empBy(r.emp_no) || { empNo: r.emp_no }, code: r.code })); acc = null; MQ.render(); if (!codes.length) { toast("No codes were created."); return; }
      openModal(codes.length === 1 ? "Staff code" : "Staff codes", `<p>Send each code only to its owner, or print the slips. The codes are shown once: closing this window hides them for good.</p><div class="st-codes">${codes.map((c, i) => `<div><span><b class="no-tr">${h(nm(c.e))}</b><span class="sub">${h(c.e.empNo)}</span></span><code class="no-tr" dir="ltr">${showCode(c.code)}</code><button class="btn sm" data-st="copy|${i}">Copy message</button></div>`).join("")}</div>`,
        [{ label: "Print slips", fn: slips }, { label: "Done", cls: "pri", fn: () => { codes = []; closeModal(); } }]);
    }
    const base = () => location.origin + location.pathname;
    function slips() {
      const doc = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>Staff codes</title><style>body{font:14px/1.7 "IBM Plex Sans Arabic","Segoe UI",Tahoma,sans-serif;margin:16px;color:#24121F}main{display:grid;grid-template-columns:1fr 1fr;gap:10px}section{border:1px dashed #9a8995;border-radius:8px;padding:12px 14px;break-inside:avoid}h2{font-size:15px;margin:0}code{display:block;font:600 24px/1.6 Consolas,monospace;letter-spacing:.08em;direction:ltr;text-align:center;background:#F7F0F5;border-radius:6px;margin:8px 0}small{display:block;color:#554}p{margin:2px 0;font-size:12px}a{direction:ltr;unicode-bidi:isolate}</style></head><body><main>${codes.map(c => `<section><h2>${h(c.e.nameAr || c.e.nameEn || c.e.empNo)}</h2><small>${h(c.e.nameAr && c.e.nameEn ? c.e.nameEn : "")} ${h(c.e.empNo)}</small><code>${showCode(c.code)}</code><p>افتح <bdi dir="ltr">${h(base())}</bdi> ثم اختر «لدي رمز موظف».</p><p dir="ltr">Open the address, then choose “I have a staff code”.</p><p>يعمل مرة واحدة خلال 7 أيام · Works once, within 7 days</p></section>`).join("")}</main></body></html>`;
      const url = URL.createObjectURL(new Blob([doc], { type: "text/html" })), w = window.open(url, "_blank"); if (!w) MQ.saveFile("staff-codes.html", new Blob([doc], { type: "text/html" })); else setTimeout(() => { try { w.print(); } catch (e) {} }, 700); setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    /* ---------- turning a code into a sign-in ---------- */
    async function redeem(cfg, sb, code) {
      let r, d = {}; try { r = await fetch(cfg.supabaseUrl + "/functions/v1/staff-join", { method: "POST", headers: { "Content-Type": "application/json", apikey: cfg.supabaseKey }, body: JSON.stringify({ code: normCode(code) }) }); d = await r.json(); } catch (e) { throw new Error("Can't reach the server. Check your connection and try again."); }
      if (!r.ok || !d.access_token) throw new Error(d.error === "code" ? "This code is wrong, already used or expired. Ask HR for a new one." : "The app could not be opened. Try again in a minute.");
      const { error } = await sb.auth.setSession({ access_token: d.access_token, refresh_token: d.refresh_token }); if (error) throw error;
    }

    /* ---------- phone tab bar ---------- */
    const TABS = [["me", "Check in", '<path d="M12 21s-7-6.200-7-11.500a7 7 0 0 1 14 0C19 14.800 12 21 12 21z"/><circle cx="12" cy="9.500" r="2.500"/>'], ["streq", "Requests", '<rect x="3.500" y="5" width="17" height="15" rx="2.500"/><path d="M3.500 10h17M8 3v4M16 3v4"/>'], ["stclaim", "Expenses", '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>'], ["stpay", "Pay", '<rect x="2.500" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.600"/>'], ["stmine", "My file", '<circle cx="12" cy="8" r="3.500"/><path d="M5 20c.8-4 3.500-6 7-6s6.200 2 7 6"/>']];
    function tabs() {
      let el = $("#stTabs"); if (!S.essOnly || S.kiosk || S.signedOut) { if (el) el.remove(); return; } if (!el) { el = document.createElement("nav"); el.id = "stTabs"; el.setAttribute("aria-label", "Staff app"); document.body.appendChild(el); }
      const need = H() && H().emp ? H().custody.filter(c => !c.ackDate).length + H().notices.filter(n => !n.statement && n.status !== "Approved").length : 0;
      el.innerHTML = TABS.map(([k, l, ic]) => `<button data-st="tab|${k}" ${U.view === k ? 'aria-current="page"' : ""}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ic}</svg><span>${l}</span>${k === "stmine" && need ? `<i>${need}</i>` : ""}</button>`).join("");
    }

    document.addEventListener("click", async ev => {
      const t = ev.target.closest && ev.target.closest("[data-st]"); if (!t) return; const [a, x] = t.dataset.st.split("|");
      try {
        if (a === "tab") { U.view = x; MQ.renderNow(); return scrollTo(0, 0); } if (a === "reload") return load(); if (a === "leave") return leaveForm(); if (a === "claim") return claimForm(); if (a === "slip") { U.slip = x; MQ.renderNow(); return scrollTo(0, 0); } if (a === "state") return stateForm(x);
        if (a === "leaveX" || a === "claimX") return confirmBox("Withdraw this request?", once(async () => { await rpc(a === "leaveX" ? "my_leave_withdraw" : "my_claim_withdraw", { p_id: x }); closeModal(); toast("Withdrawn"); await load(); }));
        if (a === "ack") { const c = H().custody.find(q => q.id === x); return confirmBox(`${T("Confirm that you received this item:")} ${c ? c.item || c.kind : ""}`, once(async () => { await rpc("my_custody_ack", { p_id: x }); closeModal(); toast("Saved"); await load(); })); }
        if (a === "device") { const c = await rpc("my_device_code"); return openModal("Use on another phone", `<p>On the other phone open <b class="no-tr" dir="ltr">${h(base())}</b>, choose “I have a staff code” and type:</p><div class="st-code no-tr" dir="ltr">${showCode(c)}</div><p class="sub">It works once, within 10 minutes. This phone stays signed in.</p>`, [{ label: "Close", fn: closeModal }]); }
        if (a === "saF") { U.saF = x; return MQ.renderNow(); } if (a === "invite") { const go = once(() => invite([x])); return accessState(acc[x], Date.now()) === "Active" ? confirmBox("The new code signs out this employee's current phone once it is used. Continue?", go) : go(); }
        if (a === "bulk") { const l = Array.from(document.querySelectorAll('#view [data-st^="invite|"]')).filter(b => b.offsetParent).map(b => b.dataset.st.split("|")[1]).filter(no => accessState(acc[no], Date.now()) === "No access"); if (!l.length) { toast("Everyone shown already has access or a code."); return; } return confirmBox(`Create codes for ${l.length} employees? They work once, within 7 days.`, once(() => invite(l))); }
        if (a === "revoke") return confirmBox("Remove this employee's access to the app? Their phone is signed out.", once(async () => { await rpc("staff_revoke", { p_emp: x }); closeModal(); acc = null; toast("Access removed"); MQ.render(); }));
        if (a === "copy") { const c = codes[+x]; if (!c) return; await navigator.clipboard.writeText(message(c.e.nameAr, c.e.nameEn, c.code, joinLink(base(), c.code))); t.textContent = T("Copied"); return; }
      } catch (e) { toast(errText(e)); }
    });
    return { views: { streq: vRequests, stclaim: vClaims, stpay: vPay, stmine: vMine, staffapp: vStaff }, ids: TABS.map(t => t[0]), title: id => (TABS.find(t => t[0] === id) || [])[1], start, tabs, redeem };
  };
  root.Staff.logic = L;
})(typeof window !== "undefined" ? window : this);
