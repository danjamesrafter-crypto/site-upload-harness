/* Site Upload harness: a site's open queries, answered by uploading.
   Extension app (Flywheel Extension SDK 0.14.9). Queries use the record shared with Reader Shell 0.11.0,
   Task Admin and Subject View 0.19.0: info.fw_queries on the container a query is about, plus the subject's
   info.fw_query_index. This app reads them, answers them (by upload, reply, or "can't provide") and never closes them. */
{
const BUILD = window.__BUILD__ || { version: "dev", commit: "nogit", built: "" };
const APP = "site-upload";
const QKEY = "fw_queries", QIDX = "fw_query_index";
const ROLE = { dm: "Data manager", site: "Site", study: "Study team", qa: "Imaging core", reader: "Reader" };
const $ = s => document.querySelector(s);
const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const days = iso => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 864e5));
const ageCls = d => d >= 7 ? "r" : d >= 3 ? "o" : "p";
const fmtSize = b => b > 1e9 ? (b / 1e9).toFixed(1) + " GB" : b > 1e6 ? (b / 1e6).toFixed(0) + " MB" : Math.max(1, Math.round(b / 1e3)) + " KB";
const S = { ext: null, live: false, me: null, projects: [], pid: null, project: null, subjects: [], sessions: {}, acqs: {}, queries: [], tab: "open",
  loading: true, err: null, side: null, log: [], dlg: null, wiz: null, stale: false, lastLoad: 0 };

/* ---------- API ---------- */
async function api(method, path, params, body, opt) {
  const t0 = performance.now(), row = { method, path, status: "…", ms: 0 };
  S.log.unshift(row); if (S.log.length > 200) S.log.pop();
  try {
    const r = await S.ext.apiRequest(method, path, params || undefined, body);
    row.status = 200; row.ms = Math.round(performance.now() - t0); row.sample = JSON.stringify(Array.isArray(r) ? r[0] : r || null).slice(0, 300);
    return r && Array.isArray(r.results) ? r.results : r;
  } catch (e) {
    row.status = (e && (e.status || e.statusCode)) || "error"; row.ms = Math.round(performance.now() - t0); row.sample = String((e && e.message) || e);
    if (opt && opt.soft) return null; throw e;
  } finally { if (S.side === "diag") renderSide(); }
}
async function sdkCall(label, fn) {
  const t0 = performance.now(), row = { method: "SDK", path: label, status: "…", ms: 0 }; S.log.unshift(row);
  try { const r = await fn(); row.status = "ok"; return r; } catch (e) { row.status = "error"; row.sample = String((e && e.message) || e); throw e; }
  finally { row.ms = Math.round(performance.now() - t0); if (S.side === "diag") renderSide(); }
}
async function pool(items, n, fn) { const out = new Array(items.length); let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } })); return out; }
const path = h => ({ subject: "/api/subjects/", session: "/api/sessions/", acquisition: "/api/acquisitions/" }[h.type] || "/api/subjects/") + h.id;
const hk = h => h.type + ":" + h.id;

/* ---------- Load a site (project) and its queries ---------- */
async function loadSite(pid, quiet) {
  if (!quiet) { S.loading = true; S.err = null; render(); }
  try {
    const p = await api("GET", "/api/projects/" + pid);
    const subs = (await api("GET", `/api/projects/${pid}/subjects`, { limit: 1000 })) || [];
    subs.sort((a, b) => String(a.label).localeCompare(String(b.label)));
    const full = await pool(subs.slice(0, 400), 6, s => api("GET", "/api/subjects/" + s._id, null, null, { soft: true }));
    const qs = [], homes = {};
    full.forEach((o, i) => {
      const s = o || subs[i], info = (s && s.info) || {};
      (info[QKEY] || []).forEach(r => r && r.id && qs.push(norm(r, { type: "subject", id: s._id }, s)));
      (info[QIDX] || []).forEach(e => { if (e && e.home && e.home.type !== "subject") homes[hk(e.home)] = { home: e.home, s }; });
    });
    const hl = Object.values(homes);
    const got = await pool(hl, 6, h => api("GET", path(h.home), null, null, { soft: true }));
    hl.forEach((h, i) => { const o = got[i]; ((o && o.info && o.info[QKEY]) || []).forEach(r => r && r.id && qs.push(norm(r, h.home, h.s, o))); });
    const before = new Map(S.queries.map(q => [q.id, q.status]));
    S.project = p; S.pid = pid; S.subjects = subs; S.queries = qs.filter(q => q.from !== "reader");
    S.cfg = Object.assign({ subject_pattern: "", visits: [], guideline: {} }, (p.info || {}).site_upload || {}, (S.ext.params || {}).site_upload || {});
    if (quiet && before.size) S.queries.forEach(q => { const b = before.get(q.id); if (b && b !== q.status) toast(`${q.id} is now ${q.status}`); else if (!b) toast(`New query ${q.id}`); });
    S.loading = false; S.stale = false; S.lastLoad = Date.now();
  } catch (e) {
    S.loading = false; if (S.queries.length && quiet) S.stale = true; else S.err = "Couldn't load this site: " + ((e && e.message) || e);
  }
  render();
}
function norm(r, home, s, homeObj) {
  const a = r.anchor || {};
  return { id: r.id, status: r.status || "open", type: r.type || "Other", from: r.from || "dm", at: r.at || (r.msgs && r.msgs[0] && r.msgs[0].at) || new Date().toISOString(),
    anchor: a, expect: r.expect || "", value: r.value, msgs: r.msgs || [], home, sid: s._id, subject: s.label,
    visit: a.slabel || (home.type === "session" && homeObj ? homeObj.label : a.kind === "visit" ? a.label : ""), raw: r };
}
async function sessionsOf(sid) { if (!S.sessions[sid]) S.sessions[sid] = ((await api("GET", `/api/subjects/${sid}/sessions`)) || []).sort((a, b) => String(a.timestamp || a.created).localeCompare(String(b.timestamp || b.created))); return S.sessions[sid]; }
async function acqsOf(zid) { if (!S.acqs[zid]) S.acqs[zid] = (await api("GET", `/api/sessions/${zid}/acquisitions`)) || []; return S.acqs[zid]; }

/* ---------- Write an answer into the shared record ---------- */
async function answer(q, text, extra) {
  const fresh = await api("GET", path(q.home));
  const info = fresh.info || {}, list = (info[QKEY] || []).filter(r => r && r.id);
  if (!list.some(r => r.id === q.id)) throw new Error("the query is no longer on that container");
  const m = Object.assign({ by: "site", kind: "answer", at: new Date().toISOString(), user: S.me && S.me._id, text: text || "" }, extra || {});
  const next = list.map(r => r.id !== q.id ? r : Object.assign({}, r, { status: "answered", msgs: (r.msgs || []).concat([m]) }));
  const set = { [QKEY]: next };
  const idxRow = r => ({ id: r.id, status: r.status, type: r.type, at: r.at, anchor: r.anchor, home: q.home });
  if (q.home.type === "subject") set[QIDX] = (info[QIDX] || []).map(e => e.id === q.id ? Object.assign({}, e, { status: "answered" }) : e);
  await sdkCall(`updateContainerInfo ${q.home.type} · answer ${q.id}`, () => S.ext.updateContainerInfo({ _id: q.home.id, container_type: q.home.type, info, label: "" }, { set }));
  if (q.home.type !== "subject") {
    const s = await api("GET", "/api/subjects/" + q.sid, null, null, { soft: true }), si = (s && s.info) || {};
    const idx = (si[QIDX] || []).filter(e => !(e.home && hk(e.home) === hk(q.home))).concat(next.map(idxRow));
    try { await sdkCall(`updateContainerInfo subject · query index`, () => S.ext.updateContainerInfo({ _id: q.sid, container_type: "subject", info: si, label: "" }, { set: { [QIDX]: idx } })); }
    catch (e) { toast("Answer saved, but the subject's query list didn't update: " + ((e && e.message) || e)); }
  }
  q.status = "answered"; q.msgs = q.msgs.concat([m]);
}

/* ---------- DICOM reading and pre-upload checks ---------- */
const TAGS = { PatientID: "x00100020", PatientName: "x00100010", PatientBirthDate: "x00100030", StudyDate: "x00080020", Modality: "x00080060", SeriesDescription: "x0008103e",
  SliceThickness: "x00180050", BurnedInAnnotation: "x00280301", ImageType: "x00080008", SeriesInstanceUID: "x0020000e", BodyPartExamined: "x00180015", ContrastBolusAgent: "x00180010", InstitutionName: "x00080080" };
async function readDicom(file) {
  if (!window.dicomParser) return null;
  try {
    const buf = new Uint8Array(await file.slice(0, Math.min(file.size, 4 << 20)).arrayBuffer());
    if (buf.length < 132 || String.fromCharCode(buf[128], buf[129], buf[130], buf[131]) !== "DICM") return null;
    const ds = dicomParser.parseDicom(buf, { untilTag: "x7fe00010" }), m = {};
    for (const k in TAGS) m[k] = (ds.string(TAGS[k]) || "").trim();
    return m;
  } catch (e) { return null; }
}
async function addFiles(fileList) {
  const w = S.wiz; if (!w) return;
  const files = Array.from(fileList).filter(f => !/^\./.test(f.name) && !/(^|\/)(DICOMDIR|\.DS_Store)$/i.test(f.name));
  w.reading = { done: 0, total: files.length }; render();
  const metas = await pool(files, 4, async f => { const m = await readDicom(f); w.reading.done++; if (w.reading.done % 20 === 0) render(); return m; });
  files.forEach((f, i) => {
    const m = metas[i], key = m ? (m.SeriesInstanceUID || "dicom-" + m.SeriesDescription) : "other";
    let g = w.series.find(x => x.key === key);
    if (!g) { g = { key, files: [], meta: m || null, other: !m }; w.series.push(g); }
    g.files.push(f);
  });
  w.reading = null; w.series.forEach(checkSeries); render();
}
function checkSeries(g) {
  const w = S.wiz, out = [], m = g.meta, gl = S.cfg.guideline || {};
  if (g.other) { out.push(["wn", "Not DICOM. Uploaded as a separate file; check it holds no names or dates."]); g.checks = out; if (g.include == null) g.include = true; return; }
  const subj = w.subjectLabel || "";
  if (subj && m.PatientID && m.PatientID !== subj) out.push(["wn", `Patient ID in the header is "${m.PatientID}", not ${subj}. Check you picked the right subject.`]);
  else if (subj && m.PatientID) out.push(["ok", "Patient ID matches the subject"]);
  if (m.StudyDate) out.push(["ok", "Scan date " + m.StudyDate.replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3")]);
  const g2 = gl[m.Modality];
  if (g2 && g2.max_slice_mm && m.SliceThickness) out.push(+m.SliceThickness > g2.max_slice_mm ? ["bd", `Slice thickness ${m.SliceThickness} mm; the imaging guideline asks for ${g2.max_slice_mm} mm or thinner.`] : ["ok", `Slice thickness ${m.SliceThickness} mm meets the guideline`]);
  const loc = /LOCALIZER/i.test(m.ImageType) || /scout|localizer|topogram/i.test(m.SeriesDescription);
  if (loc) out.push(["wn", "Scout image. Not usually needed; left out unless you tick it."]);
  const burned = /^YES$/i.test(m.BurnedInAnnotation) || /^(US|SC|XC|ES|OT|SR)$/.test(m.Modality) || /dose|report|screen/i.test(m.SeriesDescription);
  if (burned) out.push(["bd", "May show a name or date in the image itself (burned-in text). Left out unless you tick it."]);
  if (m.PatientName || m.PatientBirthDate || m.InstitutionName) out.push(["wn", "Header still has " + ["PatientName", "PatientBirthDate", "InstitutionName"].filter(k => m[k]).map(k => k.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()).join(", ") + (S.live ? ". Flywheel Upload removes these; this harness does not (see the note above)." : ". The project's de-identification profile removes these.")]);
  if (g.include == null) g.include = !loc && !burned;
  g.checks = out;
}

/* ---------- Upload ---------- */
const sanitize = s => String(s || "series").replace(/[^\w.\- ]+/g, "_").trim().slice(0, 80) || "series";
async function zipSeries(g) {
  if (!window.JSZip) throw new Error("the zip library didn't load");
  const z = new JSZip(); g.files.forEach(f => z.file(f.name, f)); const blob = await z.generateAsync({ type: "blob", compression: "STORE" });
  return new File([blob], sanitize(g.meta.SeriesDescription) + ".dicom.zip", { type: "application/zip" });
}
function uploadOne(acqId, file, onProg) {
  return new Promise((res, rej) => {
    const o = S.ext.uploadFile({ _id: acqId, container_type: "acquisition" }, file, { filename: file.name });
    o.subscribe({ next: ev => { if (ev && ev.type === "progress" && ev.total) onProg(ev.loaded / ev.total); if (ev && ev.type === "response") onProg(1); }, error: rej, complete: res });
  });
}
async function runUpload() {
  const w = S.wiz, q = w.q;
  const picked = w.series.filter(g => g.include);
  w.stage = "upload"; w.prog = picked.map(g => ({ name: g.other ? g.files.map(f => f.name).join(", ") : g.meta.SeriesDescription || "Series", p: 0, state: "waiting" })); render();
  try {
    let sid = w.sid, zid = w.zid;
    if (!sid) { const r = await api("POST", "/api/subjects", null, { project: S.pid, label: w.newSubject, code: w.newSubject }); sid = r._id || r; S.sessions = {}; }
    if (!zid) { const r = await api("POST", "/api/sessions", null, { project: S.pid, subject: { _id: sid }, label: w.newSession }); zid = r._id || r; delete S.sessions[sid]; }
    const made = [];
    for (let i = 0; i < picked.length; i++) {
      const g = picked[i], pr = w.prog[i]; pr.state = "creating"; render();
      let aid = w.aid;
      if (!aid) { const label = (g.other ? "Other files" : sanitize(g.meta.SeriesDescription)) + (q ? ` (re-send ${q.id})` : ""); const r = await api("POST", "/api/acquisitions", null, { session: zid, label }); aid = r._id || r; made.push({ id: aid, label }); }
      const files = g.other ? g.files : S.ext.demo ? [new File([new Uint8Array(1)], sanitize(g.meta.SeriesDescription) + ".dicom.zip")] : [await zipSeries(g)];
      pr.state = "uploading"; render();
      for (let k = 0; k < files.length; k++) await uploadOne(aid, files[k], f => { pr.p = (k + f) / files.length; renderProg(); });
      pr.p = 1; pr.state = "done"; render();
    }
    delete S.acqs[zid];
    if (q) await answer(q, w.note, { files: picked.map(g => ({ name: g.other ? "Other files" : g.meta.SeriesDescription, count: g.files.length })), upload: { session: zid, acquisitions: made } });
    w.stage = "done"; w.made = made; render();
    loadSite(S.pid, true);
  } catch (e) { w.stage = "error"; w.err = (e && e.message) || String(e); render(); }
}

/* ---------- Routes ---------- */
function route() {
  const h = location.hash.replace(/^#\/?/, ""), [p, qs] = h.split("?"), params = new URLSearchParams(qs || "");
  return { page: p || "queue", q: params.get("q") };
}
function go(h) { location.hash = h; }
async function startWizard(qid) {
  const q = qid ? S.queries.find(x => x.id === qid) : null;
  S.wiz = { q, series: [], note: "", ack: !S.live, stage: "pick", sid: q ? q.sid : null, subjectLabel: q ? q.subject : "", zid: null, aid: null, newSubject: "", newSession: "", menu: null };
  if (q) {
    const ses = await sessionsOf(q.sid), a = q.anchor || {};
    const z = ses.find(s => s._id === (a.zid || (q.home.type === "session" ? q.home.id : null))) || ses.find(s => s.label === q.visit);
    if (z) { S.wiz.zid = z._id; S.wiz.sessionLabel = z.label; } else if (q.visit) { S.wiz.newSession = q.visit; S.wiz.sessionLabel = q.visit; }
  }
  render();
}

/* ---------- Rendering ---------- */
const typeTag = t => `<span class="tag ${t === "Missing Data" ? "o" : t === "QA/QC Needed" ? "r" : "p"}">${esc(t)}</span>`;
function qTitle(q) { const a = q.anchor || {}; return [q.subject, q.visit, a.kind === "acquisition" || a.kind === "file" || a.kind === "field" ? a.label : ""].filter(Boolean).map(esc).join(" · "); }
function qAction(q) { const a = q.anchor || {}; if (q.type === "Missing Data") return ["Upload", "pri"]; if (a.kind === "acquisition" || a.kind === "file" || q.type === "QA/QC Needed") return ["Re-upload", "pri"]; return ["Reply", "sec"]; }
function renderQueue() {
  if (S.loading) return `<div class="card"><p class="sub">Loading ${esc(S.project ? S.project.label : "your site")}…</p></div>`;
  if (S.err) return `<div class="alert err"><h4>Couldn't load</h4><p>${esc(S.err)}</p><div class="row"><button class="btn sec" data-a="reload">Try Again</button></div></div>`;
  const by = st => S.queries.filter(q => q.status === st).sort((a, b) => a.at.localeCompare(b.at));
  const open = by("open"), ans = by("answered"), closed = by("closed").reverse();
  const list = { open, answered: ans, closed }[S.tab];
  const rows = list.map(q => {
    const d = days(q.at), [lbl, kind] = qAction(q), last = q.msgs[q.msgs.length - 1] || {};
    return `<div class="q"><i class="${q.status === "closed" ? "g" : q.status === "answered" ? "" : ageCls(d) === "p" ? "" : ageCls(d)}"></i><div><h4>${qTitle(q)} ${typeTag(q.type)} <span class="tag ${q.status === "open" ? ageCls(d) : "s"}">${q.status === "open" ? d + (d === 1 ? " day" : " days") : esc(q.status)}</span> <span class="mono" style="color:var(--typography-light)">${esc(q.id)}</span></h4>
      <p>${esc((q.msgs[0] || {}).text || "")} · From ${esc(ROLE[q.from] || q.from)}</p>${q.status === "answered" ? `<p>Your answer, ${days(last.at)} d ago: ${esc(last.text || (last.files ? "files sent" : ""))}. Waiting for ${esc(ROLE[q.from] || "the reviewer")} to check it.</p>` : ""}</div>
      <div class="acts">${q.status === "open" ? `${lbl !== "Reply" ? `<button class="btn ${kind}" data-a="wiz" data-q="${esc(q.id)}">${lbl}</button>` : ""}<button class="btn ${lbl === "Reply" ? "pri" : "sec"}" data-a="reply" data-q="${esc(q.id)}">Reply</button>` : `<button class="btn sec" data-a="reply" data-q="${esc(q.id)}">View</button>`}</div></div>`;
  }).join("");
  const site = S.project ? S.project.label : "your site";
  return `<div class="card"><h2>Waiting on ${esc(site)} ${open.length ? `<span class="tag o">${open.length} open</span>` : `<span class="tag g">All clear</span>`} ${S.stale ? `<span class="tag r">Not updated: last refresh failed</span>` : ""}</h2>
    <p class="sub">Queries from the imaging core and data management. Most are answered by sending the scans again. Oldest first.</p>
    <div class="tabs" role="tablist">${[["open", "Open", open.length], ["answered", "Answered, waiting for review", ans.length], ["closed", "Closed", closed.length]].map(([k, l, n]) => `<button class="tab" role="tab" aria-selected="${S.tab === k}" data-a="tab" data-t="${k}">${l} (${n})</button>`).join("")}</div>
    ${rows || `<div class="empty">${S.tab === "open" ? "Nothing is waiting on your site." : "None yet."}</div>`}</div>
    <div class="or">or start a new upload</div>
    <div class="card"><div class="step"><div class="n">1</div><div><h3>New Upload</h3><small>Pick a subject and visit, then add files. Checks run on your files before anything is sent.</small><div class="row" style="justify-content:flex-start"><button class="btn pri" data-a="wiz">Start Upload</button><a class="btn txt" href="${esc(uploaderUrl())}" target="_blank" rel="noopener noreferrer">Open Flywheel Upload instead</a></div></div></div></div>`;
}
function uploaderUrl() { let o = ""; try { o = document.referrer ? new URL(document.referrer).origin : ""; } catch (e) {} return (o || "") + "/upload/?project=" + encodeURIComponent(S.pid || ""); }
function picker(name, label, cur, ph) { const w = S.wiz; return `<div class="fld picker"><label>${label}</label><button class="pbtn" data-a="menu" data-m="${name}" aria-haspopup="listbox" aria-expanded="${w.menu === name}" ${w.q && name !== "acq" ? "disabled" : ""}>${cur ? esc(cur) : `<em>${ph}</em>`}<span class="vi vi-chevron-down"></span></button>${w.menu === name ? menuHtml(name) : ""}</div>`; }
function menuHtml(name) {
  const w = S.wiz, cnt = (fn) => { const n = S.queries.filter(q => q.status === "open" && fn(q)).length; return n ? `<span class="tag o">${n} open ${n === 1 ? "query" : "queries"}</span>` : ""; };
  if (name === "subj") {
    const subs = S.subjects.slice().sort((a, b) => (S.queries.some(q => q.status === "open" && q.sid === b._id) - S.queries.some(q => q.status === "open" && q.sid === a._id)) || String(a.label).localeCompare(String(b.label)));
    return `<div class="menu" role="listbox"><div style="padding:6px"><input type="text" id="newSubject" placeholder="Add New Subject…" value="${esc(w.newSubject)}" style="width:100%"><div class="hint ${subjHint().cls}" id="subjHint">${esc(subjHint().text)}</div>${w.newSubject && !subjHint().bad ? `<button class="btn sec" data-a="useNewSubj" style="margin-top:6px">Use ${esc(w.newSubject)}</button>` : ""}</div>${subs.map(s => `<button class="opt" role="option" data-a="pickSubj" data-id="${esc(s._id)}"><span>${esc(s.label)}</span>${cnt(q => q.sid === s._id)}</button>`).join("")}</div>`;
  }
  if (name === "ses") {
    const ses = S.sessions[w.sid] || [], have = new Set(ses.map(s => s.label)), missing = (S.cfg.visits || []).filter(v => !have.has(v));
    return `<div class="menu" role="listbox">${ses.map(z => `<button class="opt" role="option" data-a="pickSes" data-id="${esc(z._id)}"><span>${esc(z.label)} <span class="tag g">received</span></span>${cnt(q => q.sid === w.sid && (q.anchor.zid === z._id || q.visit === z.label))}</button>`).join("")}
      ${missing.map(v => `<button class="opt" role="option" data-a="pickNewSes" data-l="${esc(v)}"><span>${esc(v)} <span class="tag s">not received</span></span>${cnt(q => q.sid === w.sid && q.visit === v)}</button>`).join("")}
      <div style="padding:6px"><input type="text" id="newSession" placeholder="Other visit name…" style="width:100%"></div></div>`;
  }
  const acqs = S.acqs[w.zid] || [];
  return `<div class="menu" role="listbox"><button class="opt add" data-a="pickAcq" data-id=""><span>One new acquisition per series${w.q ? " (keeps the first upload as it was)" : ""}</span></button>${acqs.map(a => `<button class="opt" role="option" data-a="pickAcq" data-id="${esc(a._id)}"><span>Add to ${esc(a.label)}</span>${cnt(q => q.anchor.id === a._id)}</button>`).join("")}</div>`;
}
function subjHint() {
  const v = S.wiz.newSubject.trim(), pat = S.cfg.subject_pattern;
  if (!v) return { text: pat ? "Format: " + patExample(pat) : "", cls: "" };
  if (S.subjects.some(s => s.label === v)) return { text: v + " already exists; pick it from the list.", cls: "w", bad: true };
  if (pat) { try { if (!new RegExp(pat).test(v)) return { text: `Doesn't match the study's subject format (${patExample(pat)}). A wrong ID here becomes a query later.`, cls: "e", bad: true }; } catch (e) {} }
  return { text: "New subject " + v, cls: "" };
}
const patExample = p => p === "^\\d{4}-\\d{3}$" ? "0000-000, e.g. 2001-006" : p;
function renderWizard() {
  const w = S.wiz; if (!w) return "";
  const q = w.q, site = S.project ? S.project.label : "";
  const subjLabel = w.sid ? (S.subjects.find(s => s._id === w.sid) || {}).label : w.newSubject && w.subjOk ? w.newSubject + " (new)" : "";
  const sesLabel = w.zid ? w.sessionLabel : w.newSession ? w.newSession + " (new)" : "";
  const acqLabel = w.aid ? "Add to " + ((S.acqs[w.zid] || []).find(a => a._id === w.aid) || {}).label : "One new acquisition per series";
  const ready2 = (w.sid || (w.newSubject && w.subjOk)) && (w.zid || w.newSession);
  const gl = S.cfg.guideline || {}, glText = Object.keys(gl).map(k => gl[k].note).filter(Boolean).join("; ");
  const picked = w.series.filter(g => g.include), nFiles = picked.reduce((n, g) => n + g.files.length, 0);
  if (w.stage === "upload" || w.stage === "done" || w.stage === "error") return renderProgress();
  return `<div class="card">
    <div class="row" style="margin:0 0 12px"><button class="btn txt" data-a="home"><span class="vi vi-chevron-back"></span> Back to queries</button>${q ? `<span class="mono" style="color:var(--typography-light)">${esc(q.id)}</span>` : ""}</div>
    <div class="step done"><div class="n"><span class="vi vi-done-check"></span></div><div><h3>${q ? "Answering query " + esc(q.id) : "Select Project"}</h3><small>${q ? "Opened from the query. Site, subject and visit are filled in for you." : "Your site is the project."}</small>
      <div class="f"><div class="fld"><label>Group</label><div class="pbtn" aria-disabled="true">${esc(S.groupLabel || (S.project && S.project.group) || "")}</div></div><div class="fld"><label>Project</label><div class="pbtn" aria-disabled="true">${esc(site)}</div></div></div></div></div>
    <div class="step ${ready2 ? "done" : "cur"}"><div class="n">2</div><div><h3>Select Acquisition</h3><small>Subject, visit, and where the files go.</small>
      <div class="f">${picker("subj", "Subject", subjLabel, "Select Subject…")}${picker("ses", "Session", sesLabel, w.sid || w.subjOk ? "Select Session…" : "Pick a subject first")}${picker("acq", "Acquisition", ready2 ? acqLabel : "", "Pick a session first")}</div>
      ${q ? `<div class="hint">${q.home.type === "acquisition" ? "The first upload stays as it was, for the record. The new copy is linked to the query." : "Files go in as new acquisitions on this visit."}</div>` : ""}</div></div>
    <div class="step ${ready2 ? "cur" : ""}"><div class="n">3</div><div><h3>Source Data</h3><small>Choose what data you would like to upload. You can add several series at once.</small>
      ${q ? `<div class="alert qy"><h4>Query ${esc(q.id)} · ${esc(q.type)} · open ${days(q.at)} days</h4><p>${esc((q.msgs[0] || {}).text)}</p><div class="th">From ${esc(ROLE[q.from] || q.from)}, ${esc(new Date(q.at).toLocaleDateString())}${q.expect ? " · Expected: " + esc(q.expect) : ""}</div></div>` : ""}
      ${glText && !q ? `<div class="alert info">Imaging guideline: ${esc(glText)}.</div>` : ""}
      ${S.live ? `<div class="alert err"><h4>This harness does not de-identify</h4><p>Flywheel Upload applies the project's de-identification profile in your browser before sending. This test app sends files as they are. Use it only with de-identified or test data.</p><label style="display:flex;gap:8px;margin-top:8px;align-items:center"><input type="checkbox" id="ack" ${w.ack ? "checked" : ""}> These files are de-identified or test data</label></div>` : `<div class="alert info">De-identification Profile Configured. De-identification will occur. (Demo)</div>`}
      ${ready2 ? `<div class="drop" id="drop"><span class="vi vi-download" style="transform:rotate(180deg)"></span><b>Drag & Drop</b><div class="hint">Drop files or a folder here, or choose them.</div>
        <div class="row" style="justify-content:center"><label class="btn sec"><input type="file" id="pickFolder" webkitdirectory multiple hidden>Add Folder</label><label class="btn sec"><input type="file" id="pickFiles" multiple hidden>Add Files</label>${S.ext.demo ? `<button class="btn sec" data-a="samples">Add Sample Files</button>` : ""}</div>
        ${w.reading ? `<div class="hint">Reading headers ${w.reading.done} of ${w.reading.total}…</div>` : ""}
        ${w.series.length ? `<div class="ser">${w.series.map((g, i) => `<div class="r"><input type="checkbox" data-a="inc" data-i="${i}" ${g.include ? "checked" : ""} aria-label="Include ${esc(g.other ? "other files" : g.meta.SeriesDescription)}"><div><b>${esc(g.other ? "Other files" : (g.meta.SeriesDescription || "Series") + " · " + (g.meta.Modality || ""))}</b> <span class="hint" style="display:inline">${g.files.length} ${g.files.length === 1 ? "file" : "files"} · ${fmtSize(g.files.reduce((n, f) => n + (f.size || 0), 0))}</span>${(g.checks || []).map(([c, t]) => `<div class="chk ${c}">${c === "ok" ? "✓" : c === "bd" ? "✕" : "!"} ${esc(t)}</div>`).join("")}</div><button class="ib" data-a="rmSer" data-i="${i}" aria-label="Remove"><span class="vi vi-close"></span></button></div>`).join("")}</div>` : ""}
      </div>` : ""}
      ${q ? `<label class="fld" style="display:block;margin-top:12px"><span style="font-weight:600;font-size:13px">Note to the ${esc((ROLE[q.from] || "reviewer").toLowerCase())} (optional)</span><textarea id="note" placeholder="What you changed, in a sentence.">${esc(w.note)}</textarea></label>` : ""}
      <div class="row">${q ? `<span><button class="btn txt" data-a="reply" data-q="${esc(q.id)}">Reply without files</button><button class="btn txt" data-a="cant" data-q="${esc(q.id)}">Can't provide this</button></span>` : "<span></span>"}
        <button class="btn pri" data-a="upload" ${ready2 && picked.length && (w.ack || !S.live) && !w.reading ? "" : "disabled"}>${q ? "Upload and Answer Query" : "Upload"}${nFiles ? ` (${nFiles} files)` : ""}</button></div>
    </div></div>
    <div class="step"><div class="n">4</div><div><h3>Upload</h3><small>Send the files and watch progress.</small></div></div>
  </div>`;
}
function renderProgress() {
  const w = S.wiz, q = w.q;
  if (w.stage === "done") return `<div class="card receipt"><span class="vi vi-done-check-tracked"></span><h2 style="justify-content:center">${q ? "Query " + esc(q.id) + " answered" : "Upload complete"}</h2>
    <p class="sub">${w.prog.length} series sent to ${esc(w.subjectLabel || w.newSubject)} · ${esc(w.sessionLabel || w.newSession)}${q ? `. ${esc(ROLE[q.from] || "The reviewer")} will check the new files and close the query.` : "."}</p>
    ${(w.made || []).length ? `<p class="hint">New: ${w.made.map(a => esc(a.label)).join(", ")}</p>` : ""}<div class="row" style="justify-content:center"><button class="btn pri" data-a="home">Back to Queries</button><button class="btn sec" data-a="wiz">Upload More</button></div></div>`;
  return `<div class="card"><h2>${w.stage === "error" ? "Upload stopped" : "Uploading…"}</h2>${w.stage === "error" ? `<div class="alert err"><p>${esc(w.err)}</p></div><p class="hint">Series marked done are saved. ${q ? "The query was not answered yet." : ""}</p>` : `<p class="sub">Keep this window open until it finishes.</p>`}
    <div id="prog">${progRows()}</div>${w.stage === "error" ? `<div class="row"><button class="btn sec" data-a="home">Back to Queries</button><button class="btn pri" data-a="retry">Try Again</button></div>` : ""}</div>`;
}
const progRows = () => S.wiz.prog.map(p => `<div style="margin:10px 0"><div class="row" style="margin:0"><b style="font-size:13px">${esc(p.name)}</b><span class="hint" style="margin:0">${p.state === "done" ? "Done" : p.state === "uploading" ? Math.round(p.p * 100) + "%" : esc(p.state)}</span></div><div class="bar"><i style="width:${Math.round(p.p * 100)}%"></i></div></div>`).join("");
function renderProg() { const el = $("#prog"); if (el) el.innerHTML = progRows(); }
function renderDlg() {
  const d = S.dlg; if (!d) return "";
  const q = S.queries.find(x => x.id === d.q); if (!q) return "";
  const cant = d.kind === "cant", ro = q.status !== "open";
  return `<div class="dlg" data-a="dlgbg"><div role="dialog" aria-modal="true" aria-labelledby="dlgT"><h3 id="dlgT">${esc(q.id)} · ${esc(q.type)}</h3><p class="sub">${qTitle(q)} · ${esc(q.status)}</p>
    <ul class="thread">${q.msgs.map(m => `<li class="${m.by === "site" ? "site" : ""}"><small>${esc(ROLE[m.by] || m.by)} · ${esc(new Date(m.at).toLocaleDateString())} · ${esc(m.kind || "")}</small>${esc(m.text)}${m.files ? `<small>Files: ${m.files.map(f => esc(f.name) + " (" + f.count + ")").join(", ")}</small>` : ""}${m.unavailable ? `<small>Marked as can't provide</small>` : ""}</li>`).join("")}</ul>
    ${ro ? `<div class="row"><span class="hint">${q.status === "answered" ? "Answered. Only the person who raised it can close or reopen it." : "Closed."}</span><button class="btn sec" data-a="dlgx">Close</button></div>` :
    `<label style="font-weight:600;font-size:13px">${cant ? "Why can't this be provided?" : "Your reply"}</label><textarea id="dlgText" placeholder="${cant ? "e.g. The visit was not done: subject withdrew on 2 Dec." : "Answer in a sentence or two."}"></textarea>
     <div class="row"><button class="btn txt" data-a="${cant ? "reply" : "cant"}" data-q="${esc(q.id)}">${cant ? "Reply instead" : "Can't provide this"}</button><span><button class="btn sec" data-a="dlgx">Cancel</button> <button class="btn pri" data-a="send" data-q="${esc(q.id)}">${cant ? "Send as Can't Provide" : "Send Reply"}</button></span></div>`}
  </div></div>`;
}
function renderSide() {
  const el = $("#side"); if (!el) return;
  el.className = "side" + (S.side ? " on" : "");
  if (S.side === "diag") {
    el.innerHTML = `<header><b>Diagnostics</b><button class="ib" data-a="side" data-s="diag" aria-label="Close diagnostics"><span class="vi vi-close"></span></button></header><section><p>${S.log.length} calls this session. Harness only.</p><table class="diag mono" style="width:100%;border-collapse:collapse">${S.log.slice(0, 80).map(r => `<tr><td>${esc(r.method)}</td><td>${esc(r.path)}<br><span style="color:var(--typography-light)">${esc(r.sample || "")}</span></td><td>${esc(r.status)}</td><td>${r.ms}ms</td></tr>`).join("")}</table></section>`;
    return;
  }
  if (S.side !== "info") { el.innerHTML = ""; return; }
  const open = S.queries.filter(q => q.status === "open").length;
  el.innerHTML = `<header><b>Info</b><button class="ib" data-a="side" data-s="info" aria-label="Close info"><span class="vi vi-close"></span></button></header>
  <section><h4>Context</h4><p>Site (project): ${esc(S.project ? S.project.label : "none")}</p><p>${S.subjects.length} subjects · ${open} open queries</p><p>Signed in as ${esc(S.me ? S.me._id : "")}</p><p>Queries show the raiser's role only, never a person or another site's data.</p></section>
  <section><h4>Application</h4><p>Site Upload ${esc(BUILD.version)} <span class="mono">(${esc(BUILD.commit)})</span></p><p>Built ${esc(BUILD.built)} UTC</p><p>Mode: ${S.live ? "Live" : "Demo, synthetic data"}</p><p>Tier: Research Preview (not validated)</p></section>
  <section><h4>Algorithms</h4><p>None. No gear output is shown. Upload checks are simple header rules, listed under Method.</p></section>
  <section><h4>Method</h4><ul><li>Open queries come from each subject's <span class="mono">info.fw_query_index</span>, then the full record from <span class="mono">info.fw_queries</span> on the container it points at (shared with Reader Shell, Task Admin, Subject View).</li><li>Age = whole days since the query was raised. Amber from 3 days, red from 7 (sample limits).</li><li>Answering adds a message from the Site role and sets status to answered. This app never closes or reopens.</li><li>Checks read DICOM headers in the browser: patient ID vs subject, scan date, slice thickness vs the project's <span class="mono">info.site_upload.guideline</span>, scout images, burned-in text, names left in the header.</li><li>DICOM series are zipped per series and uploaded as one new acquisition each, so earlier uploads are never overwritten.</li></ul></section>
  <section><h4>Libraries</h4><ul><li><a href="https://www.npmjs.com/package/@flywheel-io/extension" target="_blank" rel="noopener noreferrer">Flywheel Extension SDK</a> 0.14.9</li><li><a href="https://github.com/cornerstonejs/dicomParser" target="_blank" rel="noopener noreferrer">dicom-parser</a> 1.8.21, MIT</li><li><a href="https://github.com/Stuk/jszip" target="_blank" rel="noopener noreferrer">JSZip</a> 3.10.1, MIT or GPLv3 (dual)</li><li>Flywheel Vision Design System tokens and icon font</li><li>Built with a Python concatenation script (build.py)</li></ul></section>
  <section><h4>Data</h4><p>${S.live ? "Live data from this Flywheel site." : "Synthetic: made-up subjects 2001-001 to 2001-005 at Site B. No study data."}</p></section>`;
}
function render() {
  const r = route();
  $("#modeTag").outerHTML = `<span id="modeTag" class="tag ${S.live ? "live" : "demo"}">${S.live ? "Live" : "Demo"}</span>`;
  const sel = $("#proj");
  sel.innerHTML = S.projects.map(p => `<option value="${esc(p._id)}" ${p._id === S.pid ? "selected" : ""}>${esc(p.label)}</option>`).join("");
  sel.disabled = r.page === "upload";
  $("#main").innerHTML = `<div class="col">${r.page === "upload" ? renderWizard() : renderQueue()}</div>${renderDlg()}`;
  renderSide();
  const drop = $("#drop");
  if (drop) {
    drop.ondragover = e => { e.preventDefault(); drop.classList.add("over"); };
    drop.ondragleave = () => drop.classList.remove("over");
    drop.ondrop = async e => { e.preventDefault(); drop.classList.remove("over"); addFiles(await droppedFiles(e.dataTransfer)); };
  }
  ["#pickFolder", "#pickFiles"].forEach(s => { const i = $(s); if (i) i.onchange = () => addFiles(i.files); });
  const ns = $("#newSubject"); if (ns) { ns.oninput = () => { S.wiz.newSubject = ns.value.trim(); const h = subjHint(), el = $("#subjHint"); el.textContent = h.text; el.className = "hint " + h.cls; }; ns.onkeydown = e => { if (e.key === "Enter" && !subjHint().bad && S.wiz.newSubject) useNewSubject(); }; }
  const nz = $("#newSession"); if (nz) nz.onkeydown = e => { if (e.key === "Enter" && nz.value.trim()) { S.wiz.newSession = nz.value.trim(); S.wiz.sessionLabel = S.wiz.newSession; S.wiz.zid = null; S.wiz.menu = null; render(); } };
  const note = $("#note"); if (note) note.oninput = () => { S.wiz.note = note.value; };
  const ack = $("#ack"); if (ack) ack.onchange = () => { S.wiz.ack = ack.checked; render(); };
  $("#foot").innerHTML = `<span>Site Upload ${esc(BUILD.version)} (${esc(BUILD.commit)})</span><span>Research Preview</span><span>${S.live ? "Live" : "Demo data · synthetic"}</span>${S.lastLoad ? `<span>Updated ${new Date(S.lastLoad).toLocaleTimeString()}</span>` : ""}`;
}
async function droppedFiles(dt) {
  const items = Array.from(dt.items || []).map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  if (!items.length) return Array.from(dt.files || []);
  const out = [];
  const walk = async en => { if (en.isFile) out.push(await new Promise((res, rej) => en.file(res, rej))); else if (en.isDirectory) { const rd = en.createReader(); let batch; do { batch = await new Promise((res, rej) => rd.readEntries(res, rej)); for (const c of batch) await walk(c); } while (batch.length); } };
  for (const en of items) await walk(en);
  return out;
}
function useNewSubject() { const w = S.wiz; w.sid = null; w.subjOk = true; w.subjectLabel = w.newSubject; w.zid = null; w.sessionLabel = ""; w.menu = null; render(); }
let toastT;
function toast(t) { let el = $(".toast"); if (!el) { el = document.createElement("div"); el.className = "toast"; el.setAttribute("role", "status"); document.body.appendChild(el); } el.textContent = t; clearTimeout(toastT); toastT = setTimeout(() => el.remove(), 4200); }

/* ---------- Events ---------- */
document.addEventListener("click", async e => {
  const b = e.target.closest("[data-a]"); if (!b) { if (S.wiz && S.wiz.menu && !e.target.closest(".picker")) { S.wiz.menu = null; render(); } return; }
  const a = b.dataset.a, w = S.wiz;
  if (a === "dlgbg" && e.target !== b) return;
  if (a === "theme") { const d = document.documentElement, dark = d.classList.contains("vision-dark"); d.classList.replace(dark ? "vision-dark" : "vision-light", dark ? "vision-light" : "vision-dark"); b.setAttribute("aria-pressed", !dark); try { localStorage.setItem("su-theme", dark ? "light" : "dark"); } catch (err) {} return; }
  if (a === "tab") { S.tab = b.dataset.t; render(); }
  else if (a === "reload") loadSite(S.pid);
  else if (a === "home") { S.wiz = null; S.dlg = null; go("#/queue"); }
  else if (a === "wiz") { S.dlg = null; go(b.dataset.q ? "#/upload?q=" + encodeURIComponent(b.dataset.q) : "#/upload"); }
  else if (a === "reply" || a === "cant") { S.dlg = { q: b.dataset.q, kind: a }; render(); const t = $("#dlgText"); if (t) t.focus(); }
  else if (a === "dlgx" || a === "dlgbg") { S.dlg = null; render(); }
  else if (a === "send") {
    const q = S.queries.find(x => x.id === b.dataset.q), text = ($("#dlgText") || {}).value || "", cant = S.dlg.kind === "cant";
    if (!text.trim()) { toast(cant ? "Say why it can't be provided." : "Write a reply first."); return; }
    b.disabled = true;
    try { await answer(q, (cant ? "Can't provide: " : "") + text.trim(), cant ? { unavailable: true } : null); S.dlg = null; toast(`${q.id} answered`); if (S.wiz) { S.wiz = null; go("#/queue"); } render(); loadSite(S.pid, true); }
    catch (err) { b.disabled = false; toast("Couldn't save the answer: " + ((err && err.message) || err)); }
  }
  else if (a === "side") { S.side = S.side === b.dataset.s ? null : b.dataset.s; document.querySelectorAll("[data-a=side]").forEach(x => x.setAttribute("aria-pressed", S.side === x.dataset.s)); renderSide(); }
  else if (a === "menu") {
    w.menu = w.menu === b.dataset.m ? null : b.dataset.m;
    if (w.menu === "ses" && w.sid) await sessionsOf(w.sid);
    if (w.menu === "ses" && !w.sid && !w.subjOk) w.menu = null;
    if (w.menu === "acq" && w.zid) await acqsOf(w.zid);
    if (w.menu === "acq" && !(w.zid || w.newSession)) w.menu = null;
    render(); const ns = $("#newSubject"); if (ns && w.menu === "subj") ns.focus();
  }
  else if (a === "pickSubj") { const s = S.subjects.find(x => x._id === b.dataset.id); w.sid = s._id; w.subjectLabel = s.label; w.subjOk = false; w.newSubject = ""; w.zid = null; w.newSession = ""; w.sessionLabel = ""; w.aid = null; w.menu = null; w.series.forEach(checkSeries); render(); }
  else if (a === "useNewSubj") useNewSubject();
  else if (a === "pickSes") { const z = (S.sessions[w.sid] || []).find(x => x._id === b.dataset.id); w.zid = z._id; w.sessionLabel = z.label; w.newSession = ""; w.aid = null; w.menu = null; render(); }
  else if (a === "pickNewSes") { w.zid = null; w.newSession = b.dataset.l; w.sessionLabel = b.dataset.l; w.aid = null; w.menu = null; render(); }
  else if (a === "pickAcq") { w.aid = b.dataset.id || null; w.menu = null; render(); }
  else if (a === "samples") { window.SU_DEMO.samples().forEach(g => { if (!w.series.some(x => x.key === g.key)) w.series.push(Object.assign(g, { other: false })); }); w.series.forEach(checkSeries); render(); }
  else if (a === "inc") { w.series[+b.dataset.i].include = b.checked; render(); }
  else if (a === "rmSer") { w.series.splice(+b.dataset.i, 1); render(); }
  else if (a === "upload" || a === "retry") runUpload();
});
document.addEventListener("keydown", e => { if (e.key === "Escape") { if (S.dlg) { S.dlg = null; render(); } else if (S.wiz && S.wiz.menu) { S.wiz.menu = null; render(); } } });
window.addEventListener("hashchange", () => { const r = route(); if (r.page === "upload") startWizard(r.q); else { S.wiz = null; render(); } });
let refT = 0;
const refresh = () => { if (!S.pid || S.wiz || S.dlg || Date.now() - refT < 4000) return; refT = Date.now(); loadSite(S.pid, true); };
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
window.addEventListener("focus", refresh);
setInterval(refresh, 30000);

/* ---------- Boot ---------- */
async function boot() {
  $("#proj").onchange = e => { S.queries = []; S.sessions = {}; S.acqs = {}; loadSite(e.target.value); };
  const u = new URL(location.href), wantDemo = window.__FORCE_DEMO__ || u.searchParams.get("demo") === "1" || location.hash === "#demo" || window.parent === window;
  if (wantDemo) { S.ext = window.SU_DEMO.ext; S.live = false; if (location.hash === "#demo") history.replaceState(null, "", "#/queue"); }
  else {
    try {
      const ext = await Promise.race([Flywheel.initExtension(FW_CHROME.initOptions({ scope: "ReadWrite", validateOrigin: o => /^https:\/\/[a-z0-9.-]+\.flywheel\.io$/.test(o) })), new Promise((_, rej) => setTimeout(() => rej(new Error("Flywheel didn't answer within 10 s")), 10000))]);
      FW_CHROME.apply(ext); S.ext = ext; S.live = true;
    } catch (e) { S.loading = false; S.err = "Couldn't connect to Flywheel: " + ((e && e.message) || e) + ". Open with ?demo=1 to see the demo."; render(); return; }
  }
  try {
    S.me = await api("GET", "/api/users/self");
    S.projects = ((await api("GET", "/api/projects", { limit: 500 })) || []).sort((a, b) => String(a.label).localeCompare(String(b.label)));
    const c = S.ext.container || {}, launched = c.container_type === "project" ? c._id : (c.parents || {}).project;
    const pid = (S.projects.find(p => p._id === launched) || S.projects[0] || {})._id;
    if (!pid) { S.loading = false; S.err = "You don't have access to any projects on this site."; render(); return; }
    S.pid = pid; render();
    const g = (S.projects.find(p => p._id === pid) || {}).group; if (g) api("GET", "/api/groups/" + g, null, null, { soft: true }).then(x => { S.groupLabel = x && x.label; });
    await loadSite(pid);
    const r = route(); if (r.page === "upload") startWizard(r.q);
  } catch (e) { S.loading = false; S.err = "Couldn't start: " + ((e && e.message) || e); render(); }
}
boot();
}
