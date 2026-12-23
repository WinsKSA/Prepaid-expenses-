/* Muqeem Desk: reads government invoices and compares them with what was entered.
   Everything runs in this browser from files on this site (vendor/ocr). No invoice is sent to an outside service. */
(function (root) {
  "use strict";
  const AR = "٠١٢٣٤٥٦٧٨٩", FA = "۰۱۲۳۴۵۶۷۸۹";
  function clean(s) {
    return String(s == null ? "" : s).normalize("NFKC").replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\u0640\u064B-\u0652]/g, "")
      .replace(/[٠-٩]/g, d => AR.indexOf(d)).replace(/[۰-۹]/g, d => FA.indexOf(d)).replace(/٫/g, ".").replace(/٬/g, ",").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه");
  }
  /* Saudi ID / Iqama numbers carry a check digit */
  function validId(n) {
    if (!/^[12]\d{9}$/.test(n)) return false; let t = 0;
    for (let i = 0; i < 10; i++) { let d = +n[i]; if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9; } t += d; } return t % 10 === 0;
  }
  const pad = n => String(n).padStart(2, "0"), iso = (y, m, d) => { const x = new Date(Date.UTC(y, m - 1, d)); return x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : ""; };
  let HF; function fromHijri(y, m, d) {
    HF = HF || new Intl.DateTimeFormat("en-u-ca-islamic-umalqura-nu-latn", { year: "numeric", month: "numeric", day: "numeric", timeZone: "UTC" });
    const base = Date.UTC(622, 6, 16) + ((y - 1) * 354.367 + (m - 1) * 29.53 + (d - 1)) * 864e5;
    for (let k = -4; k <= 4; k++) { const t = new Date(Math.round(base / 864e5 + k) * 864e5), p = {}; HF.formatToParts(t).forEach(x => { p[x.type] = parseInt(x.value, 10); }); if (p.year === y && p.month === m && p.day === d) return t.toISOString().slice(0, 10); }
    return "";
  }
  function dates(s) {
    const out = [], re = /(?<!\d)(?:(\d{4})\s?[-\/.]\s?(\d{1,2})\s?[-\/.]\s?(\d{1,2})|(\d{1,2})\s?[-\/.]\s?(\d{1,2})\s?[-\/.]\s?(\d{4}))(?!\d)/g; let m;
    while ((m = re.exec(s))) { const y = +(m[1] || m[6]), mo = +(m[2] || m[5]), d = +(m[3] || m[4]); if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
      const v = y >= 1430 && y <= 1470 ? fromHijri(y, mo, d) : y >= 2015 && y <= 2045 ? iso(y, mo, d) : ""; if (v) out.push(v); }
    return out;
  }
  const noDates = s => s.replace(/\d{1,4}\s?[-\/]\s?\d{1,2}\s?[-\/]\s?\d{1,4}/g, " ").replace(/\d{1,2}:\d{2}(:\d{2})?/g, " ");
  const money = (s, loose) => (noDates(s).match(loose ? /(?<![\d.,])(?:\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d{1,6}(?:\.\d{1,2})?)(?![\d,]|\.\d)/g : /(?<![\d.,])(?:\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d{1,6}\.\d{2})(?![\d,]|\.\d)/g) || []).map(x => parseFloat(x.replace(/,/g, ""))).filter(x => x > 0);
  const runs = s => noDates(s).match(/(?<![\d.,])\d{6,20}(?![\d,]|\.\d)/g) || [];
  const L = {
    no: /رقم\s*(ال)?(فاتوره|سداد|مفوتر|اشعار|مطالبه|طلب السداد)|(فاتوره|سداد)\s*رقم|(bill|invoice|sadad|payment)\s*(account\s*)?(no|num|number|ref|#|id)/i,
    total: /اجمالي|الاجمالي|المستحق|المطلوب سداد|grand total|total|amount due/i, amount: /المبلغ|مبلغ|القيمه|amount/i, vat: /ضريب|vat|tax/i,
    issued: /تاريخ\s*(ال)?(اصدار|فاتوره|انشاء)|(issue|invoice|bill|creation)\s*date|date of issue/i, due: /استحقاق|انتهاء|صلاحيه|due|expir|valid/i,
    paid: /تاريخ\s*(ال)?(سداد|دفع|عمليه|تنفيذ)|(payment|transaction|value|execution)\s*date/i, ref: /رقم\s*(ال)?(مرجع|عمليه|حواله)|الرقم المرجعي|(reference|transaction|trx)\s*(no|num|number|id|#)?/i
  };
  /* a label's value is on the same line; the line below or above counts only when it holds a value and no other label */
  const bare = s => s.replace(/ريال|سعودي|sar|sr/gi, "").replace(/[^a-z\u0621-\u064A]/gi, "").length < 3;
  function near(lines, re, not, pick) {
    for (let i = 0; i < lines.length; i++) { if (!re.test(lines[i]) || (not && not.test(lines[i]))) continue;
      for (const j of [i, i + 1, i - 1]) { if (j < 0 || j >= lines.length) continue; if (j !== i && !bare(lines[j])) continue; const v = pick(lines[j]); if (v.length) return v; } }
    return [];
  }
  function parse(text) {
    const T = clean(text), lines = T.split(/\r?\n/).map(x => x.replace(/\s+/g, " ").trim()).filter(Boolean);
    const idLine = lines.filter(x => /اقامه|هويه|iqama|residen|national id/i.test(x)).flatMap(runs).filter(n => /^[12]\d{9}$/.test(n));
    const all = runs(T), ids = [...new Set(all.filter(validId).concat(idLine))], notNo = n => ids.includes(n) || /^(05\d{8}|9665\d{8}|3\d{13}3|7\d{9}|920\d{6}|800\d{7})$/.test(n);
    const nums = s => runs(s).filter(n => !notNo(n));
    const no = near(lines, L.no, null, nums)[0] || all.filter(n => !notNo(n) && n.length >= 8).sort((a, b) => b.length - a.length)[0] || "";
    const tot = near(lines, L.total, L.vat, s => money(s, true)), amt = tot.length ? tot : near(lines, L.amount, L.vat, s => money(s, true)), any = money(T, false);
    const ds = dates(T), id = near(lines, L.issued, L.due, dates)[0] || (lines.filter(x => !L.due.test(x)).map(dates).find(x => x.length) || [])[0] || "";
    return { no, amount: amt.length ? Math.max(...amt) : any.length ? Math.max(...any) : null, amounts: [...new Set(any.concat(amt))], date: id, dates: [...new Set(ds)], ids, numbers: [...new Set(all)],
      sure: tot.length > 0, labelled: lines.some(x => L.no.test(x)) && lines.some(x => L.total.test(x) || L.amount.test(x)), paid: near(lines, L.paid, null, dates)[0] || "", ref: near(lines, L.ref, null, nums)[0] || "", text: T, empty: T.replace(/\s/g, "").length < 15 };
  }
  function oneOff(a, b) { if (a.length !== b.length) return false; let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n === 1; }
  /* want: {no, amount, date, id, nameAr, nameEn}. Results: ok, near, diff, none (not printed on the invoice) */
  function match(f, want) {
    const out = {}, dig = s => clean(s).replace(/\D/g, ""), n = dig(want.no);
    if (n) out.no = f.numbers.includes(n) ? "ok" : f.numbers.some(x => oneOff(x, n)) ? "near" : f.no ? "diff" : "none";
    if (want.amount != null) out.amount = f.amount == null ? "none" : Math.abs(f.amount - want.amount) < 0.01 ? "ok" : f.amounts.some(x => Math.abs(x - want.amount) < 0.01) ? "part" : f.sure ? "diff" : "near";
    if (want.date) out.date = f.dates.includes(want.date) ? "ok" : f.date ? "near" : "none";
    if (want.id || want.nameAr || want.nameEn) {
      const words = s => clean(s).toLowerCase().split(/\s+/).filter(w => w.length > 2), low = f.text.toLowerCase(), named = s => { const w = words(s); return w.length > 1 && w.filter(x => low.includes(x)).length >= Math.min(3, w.length); };
      const id = dig(want.id); out.id = id && f.numbers.includes(id) ? "ok" : f.ids.length && id ? (f.ids.some(x => oneOff(x, id)) ? "near" : "diff") : named(want.nameAr) || named(want.nameEn) ? "ok" : "none";
    }
    const v = Object.values(out);
    return { fields: out, blocking: ["no", "amount", "id"].filter(k => out[k] === "diff"), status: f.empty ? "unread" : ["no", "amount", "id"].some(k => out[k] === "diff") ? "different" : out.amount === "ok" && out.no === "ok" && !v.includes("near") ? "matched" : "partial" };
  }
  const API = { clean, validId, dates, parse, match, fromHijri };
  if (typeof module !== "undefined" && module.exports) { module.exports = API; return; }

  /* ---------- reading the file ---------- */
  const base = new URL("vendor/ocr/", document.baseURI).href; const loaded = {}; let worker = null, report = () => {};
  const script = f => loaded[f] = loaded[f] || new Promise((ok, no) => { const s = document.createElement("script"); s.src = base + f; s.onload = ok; s.onerror = () => { delete loaded[f]; no(new Error("The invoice reader did not load. Check the connection.")); }; document.head.appendChild(s); });
  /* two readers: Arabic + English for the words, English alone for the figures, which it reads far better */
  async function engine() {
    await script("tesseract.min.js"); const dir = base.replace(/\/$/, "");
    const mk = (langs, n) => Tesseract.createWorker(langs, 1, { workerPath: base + "worker.min.js", corePath: dir, langPath: dir, gzip: true, logger: m => { if (m.status === "recognizing text") { prog[n] = m.progress; report((prog[0] + prog[1]) / 2); } } })
      .then(async w => { await w.setParameters({ preserve_interword_spaces: "1", user_defined_dpi: "220", tessedit_pageseg_mode: "6" }); return w; });
    worker = worker || Promise.all([mk(["ara", "eng"], 0), mk(["eng"], 1)]).catch(e => { worker = null; throw e; });
    return worker;
  }
  const prog = [0, 0];
  /* tilt of a photo, from the sharpness of its text rows */
  function tilt(c) {
    const k = 600 / c.width, W = 600, H = Math.round(c.height * k), t = document.createElement("canvas"); t.width = W; t.height = H; const x = t.getContext("2d", { willReadFrequently: true }); x.drawImage(c, 0, 0, W, H);
    const d = x.getImageData(0, 0, W, H).data, pts = []; for (let y = 2; y < H - 2; y++) for (let q = 8; q < W - 8; q++) if (d[(y * W + q) * 4] < 140) pts.push(q, y); if (pts.length < 400 || pts.length > W * H * 0.8) return 0;
    let best = 0, top = -1; for (let a = -7; a <= 7; a += 0.5) { const s = Math.tan(a * Math.PI / 180), r = new Float32Array(H + 200); for (let i = 0; i < pts.length; i += 2) { const y = Math.round(pts[i + 1] - pts[i] * s) + 100; if (y >= 0 && y < r.length) r[y]++; } let v = 0; for (let i = 1; i < r.length; i++) v += (r[i] - r[i - 1]) ** 2; if (v > top * (a === 0 ? 0.98 : 1.0)) { top = v; best = a; } }
    return best;
  }
  function straight(c) { const a = tilt(c); if (Math.abs(a) < 0.5) return c; const o = document.createElement("canvas"); o.width = c.width; o.height = c.height; const x = o.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, o.width, o.height); x.translate(o.width / 2, o.height / 2); x.rotate(-a * Math.PI / 180); x.drawImage(c, -c.width / 2, -c.height / 2); return o; }
  /* grey, evenly lit, enlarged: phone photos of paper need this */
  function prepare(src, w, h) {
    const k = Math.min(3, Math.max(0.4, 2000 / Math.max(w, 1))), c = document.createElement("canvas"); c.width = Math.round(w * k); c.height = Math.round(Math.min(h * k, 6000));
    const x = c.getContext("2d", { willReadFrequently: true }); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = "high"; x.drawImage(src, 0, 0, w * k, h * k);
    const im = x.getImageData(0, 0, c.width, c.height), d = im.data, W = c.width, H = c.height, B = 48, gw = Math.ceil(W / B), gh = Math.ceil(H / B), hi = new Float32Array(gw * gh);
    for (let i = 0; i < d.length; i += 4) d[i] = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
    for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) { const hist = new Uint32Array(256); let n = 0; for (let y = gy * B; y < Math.min(H, gy * B + B); y += 2) for (let xx = gx * B; xx < Math.min(W, gx * B + B); xx += 2) { hist[d[(y * W + xx) * 4]]++; n++; } let a = 0, v = 255; while (v > 0 && a < n * 0.15) a += hist[v--]; hi[gy * gw + gx] = Math.max(60, v); }
    for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) { const i = (y * W + xx) * 4, g = Math.min(255, d[i] * 255 / hi[((y / B) | 0) * gw + ((xx / B) | 0)]), v = g > 215 ? 255 : g; d[i] = d[i + 1] = d[i + 2] = v; }
    x.putImageData(im, 0, 0); return c;
  }
  /* put the figures from the English reader on the Arabic reader's lines */
  function weave(a, b) {
    const mid = x => (x.bbox.y0 + x.bbox.y1) / 2, figs = b.flatMap(l => l.words).filter(w => /\d/.test(w.text) && w.confidence > 35).map(w => ({ t: w.text, y: mid(w), x: w.bbox.x0, used: false }));
    const out = a.map(l => { const hit = figs.filter(f => !f.used && f.y > l.bbox.y0 && f.y < l.bbox.y1).sort((p, q) => p.x - q.x); hit.forEach(f => { f.used = true; });
      const words = l.words.map(w => w.text).filter(t => !hit.length || !/[0-9]/.test(t)); return { y: mid(l), t: words.concat(hit.map(f => f.t)).join(" ") }; });
    figs.filter(f => !f.used).forEach(f => out.push({ y: f.y, t: f.t })); return out.sort((p, q) => p.y - q.y).map(o => o.t).join("\n");
  }
  async function ocr(canvas) { const [a, b] = await engine(); prog[0] = prog[1] = 0; const c = straight(canvas);
    const [r1, r2] = await Promise.all([a.recognize(c), b.recognize(c)]); return weave(r1.data.lines || [], r2.data.lines || []); }
  async function readPdf(buf) {
    await script("pdf.min.js"); const P = root.pdfjsLib; P.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.js";
    const pdf = await P.getDocument({ data: buf, isEvalSupported: false }).promise, n = Math.min(3, pdf.numPages); let text = "";
    try {
      for (let i = 1; i <= n; i++) { const pg = await pdf.getPage(i), tc = await pg.getTextContent(), rows = [];
        tc.items.forEach(t => { if (!t.str.trim()) return; const y = t.transform[5]; let r = rows.find(q => Math.abs(q.y - y) < 4); if (!r) rows.push(r = { y, t: [] }); r.t.push([t.transform[4], t.str]); });
        text += rows.sort((a, b) => b.y - a.y).map(r => r.t.sort((a, b) => a[0] - b[0]).map(q => q[1]).join(" ")).join("\n") + "\n"; }
      const f = parse(text); if (f.labelled && f.amount != null && f.numbers.length) return { text, how: "text" };
      let img = ""; for (let i = 1; i <= n; i++) { const pg = await pdf.getPage(i), v0 = pg.getViewport({ scale: 1 }), v = pg.getViewport({ scale: Math.min(4, 2000 / v0.width) }), c = document.createElement("canvas"); c.width = v.width; c.height = v.height; await pg.render({ canvasContext: c.getContext("2d"), viewport: v }).promise; img += await ocr(prepare(c, c.width, c.height)) + "\n"; }
      /* labels from the picture, exact figures from the file itself when it has them */
      return { text: img, exact: text, how: "ocr" };
    } finally { pdf.destroy(); }
  }
  async function read(file, onProgress) {
    report = onProgress || (() => {}); let t;
    const job = (async () => {
      let r; if (file.type === "application/pdf") r = await readPdf(new Uint8Array(await file.arrayBuffer()));
      else { const b = await createImageBitmap(file, { imageOrientation: "from-image" }); r = { text: await ocr(prepare(b, b.width, b.height)), how: "ocr" }; b.close(); }
      const f = parse(r.text);
      if (r.exact) { const x = parse(r.exact); if (x.numbers.length) { const fix = n => x.numbers.includes(n) ? n : x.numbers.find(m => oneOff(m, n)) || ""; f.no = fix(f.no) || x.no; f.numbers = x.numbers; f.amounts = x.amounts; f.dates = [...new Set(f.dates.concat(x.dates))]; f.ids = [...new Set(x.ids.concat(f.ids.filter(n => x.numbers.includes(n))))]; if (f.amount == null || !x.amounts.includes(f.amount)) { f.amount = x.amount; f.sure = false; } } }
      return Object.assign(f, { how: r.how }); })();
    try { return await Promise.race([job, new Promise((_, no) => { t = setTimeout(() => no(new Error("Reading took too long.")), 90000); })]); } finally { clearTimeout(t); }
  }
  root.InvoiceOCR = Object.assign(API, { read });
})(typeof window !== "undefined" ? window : this);
