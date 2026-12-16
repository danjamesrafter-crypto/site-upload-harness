/* Site Upload harness · offline demo (opened with ?demo=1, #demo, or when no Flywheel host is found).
   A fake Extension SDK that answers the same calls the live app makes, from made-up containers.
   Subjects 2001-001..005 at "Site B"; nothing here is study data. */
window.SU_DEMO = (function () {
  const day = 864e5, now = Date.now(), ago = d => new Date(now - d * day).toISOString();
  const id = (() => { let n = 0; return p => p + "-" + (++n).toString(16).padStart(6, "0"); })();
  const C = {}; // id -> container
  const put = (type, o) => (C[o._id] = Object.assign({ container_type: type, info: {}, files: [], tags: [], created: ago(30), modified: ago(1) }, o));
  const grp = { _id: "validated-demo", label: "Validated Demo" };
  const proj = put("project", { _id: id("prj"), label: "Site B", group: grp._id, parents: { group: grp._id },
    info: { site_upload: { subject_pattern: "^\\d{4}-\\d{3}$", visits: ["Screening", "Baseline", "Week 6", "Follow Up"], guideline: { CT: { max_slice_mm: 2.5, note: "axial chest CT, apex to adrenals, 2.5 mm or thinner" } } } } });
  put("project", { _id: id("prj"), label: "Site C", group: grp._id, parents: { group: grp._id }, info: {} });
  const subj = {}, sess = {}, acq = {};
  ["2001-001", "2001-002", "2001-003", "2001-004", "2001-005"].forEach((l, i) => {
    const s = put("subject", { _id: id("sub"), label: l, code: l, project: proj._id, parents: { group: grp._id, project: proj._id } }); subj[l] = s;
    const visits = i === 4 ? ["Screening", "Baseline"] : ["Screening", "Baseline", "Follow Up"];
    visits.forEach((v, k) => {
      const z = put("session", { _id: id("ses"), label: v, subject: { _id: s._id, label: l }, project: proj._id, timestamp: ago(60 - k * 25), parents: { group: grp._id, project: proj._id, subject: s._id } }); sess[l + "/" + v] = z;
      const a = put("acquisition", { _id: id("acq"), label: "CT", session: z._id, parents: { group: grp._id, project: proj._id, subject: s._id, session: z._id },
        files: [{ name: "CT_CHEST_AX.dicom.zip", type: "dicom", modality: "CT", size: 98e6, file_id: id("fil") }] }); acq[l + "/" + v] = a;
    });
  });
  const msg = (by, kind, d, text, extra) => Object.assign({ by, kind, at: ago(d), text }, extra || {});
  const Q = (home, rec) => { home.info.fw_queries = (home.info.fw_queries || []).concat([rec]); const s = C[home.parents.subject] || home; s.info.fw_query_index = (s.info.fw_query_index || []).concat([{ id: rec.id, status: rec.status, type: rec.type, at: rec.at, anchor: rec.anchor, home: { type: home.container_type, id: home._id } }]); };
  const a3 = acq["2001-003/Baseline"];
  Q(a3, { id: "Q-0142", from: "qa", type: "QA/QC Needed", status: "open", at: ago(9), anchor: { kind: "acquisition", id: a3._id, label: "CT", zid: a3.session, slabel: "Baseline" },
    expect: "Axial chest CT, apex to adrenals, 2.5 mm or thinner",
    msgs: [msg("qa", "raise", 9, "Incomplete coverage: the series stops above the lung bases. Please re-send the full chest CT from the scanner archive.")] });
  Q(subj["2001-005"], { id: "Q-0151", from: "dm", type: "Missing Data", status: "open", at: ago(4), anchor: { kind: "visit", id: null, label: "Follow Up" },
    msgs: [msg("dm", "raise", 4, "Follow Up CT was due 21 days ago and nothing has arrived. Upload it, or tell us why it was not done.")] });
  const a2 = acq["2001-002/Screening"];
  Q(a2, { id: "Q-0156", from: "dm", type: "Incorrect Value", status: "open", at: ago(2), anchor: { kind: "field", id: a2._id, label: "Contrast", zid: a2.session, slabel: "Screening" }, value: "Contrast: yes",
    msgs: [msg("dm", "raise", 2, "The upload form says contrast, the DICOM header says no contrast. Which is right?")] });
  const a1 = acq["2001-001/Follow Up"];
  Q(a1, { id: "Q-0133", from: "qa", type: "QA/QC Needed", status: "answered", at: ago(12), anchor: { kind: "acquisition", id: a1._id, label: "CT", zid: a1.session, slabel: "Follow Up" },
    msgs: [msg("qa", "raise", 12, "Name visible in the image on the dose report. Please re-send without the dose report series."), msg("site", "answer", 10, "Re-sent without the dose report.", { files: [{ name: "CT_CHEST_AX", count: 188 }] })] });
  ["2001-001/Screening", "2001-002/Baseline", "2001-004/Baseline"].forEach((k, i) => {
    const a = acq[k]; Q(a, { id: "Q-01" + (10 + i), from: i ? "dm" : "qa", type: i ? "Incorrect Value" : "QA/QC Needed", status: "closed", at: ago(40 - i * 5), anchor: { kind: "acquisition", id: a._id, label: "CT", zid: a.session, slabel: k.split("/")[1] },
      closed_at: ago(30 - i * 5), closed_by: i ? "dm" : "qa", msgs: [msg(i ? "dm" : "qa", "raise", 40 - i * 5, i ? "Scan date is outside the visit window. Please confirm the date." : "Slice thickness is 5 mm; the guideline asks for 2.5 mm or less."), msg("site", "answer", 36 - i * 5, i ? "Date confirmed; the visit was rescheduled." : "Re-sent the thin-slice reconstruction."), msg(i ? "dm" : "qa", "close", 30 - i * 5, "Thanks, resolved.")] });
  });
  const kids = (type, key, pid) => Object.values(C).filter(o => o.container_type === type && (o.parents || {})[key] === pid);
  const copy = o => JSON.parse(JSON.stringify(o));
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const ext = {
    demo: true, user: { _id: "site.coordinator@example.org", firstname: "Sam", lastname: "Rivera" }, params: {}, container: { _id: proj._id, container_type: "project" },
    async apiRequest(method, path, params, body) {
      await wait(120);
      let m;
      if (method === "GET" && path === "/api/users/self") return copy({ _id: this.user._id, firstname: "Sam", lastname: "Rivera", roles: [] });
      if (method === "GET" && path === "/api/projects") return copy(Object.values(C).filter(o => o.container_type === "project"));
      if (method === "GET" && (m = path.match(/^\/api\/groups\/([^/]+)$/))) return copy(grp);
      if (method === "GET" && (m = path.match(/^\/api\/projects\/([^/]+)\/subjects$/))) return copy(kids("subject", "project", m[1]));
      if (method === "GET" && (m = path.match(/^\/api\/subjects\/([^/]+)\/sessions$/))) return copy(kids("session", "subject", m[1]));
      if (method === "GET" && (m = path.match(/^\/api\/sessions\/([^/]+)\/acquisitions$/))) return copy(kids("acquisition", "session", m[1]));
      if (method === "GET" && (m = path.match(/^\/api\/(projects|subjects|sessions|acquisitions)\/([^/]+)$/))) { if (!C[m[2]]) throw Object.assign(new Error("Not found"), { status: 404 }); return copy(C[m[2]]); }
      if (method === "POST" && path === "/api/subjects") { const p = C[body.project]; return { _id: put("subject", { _id: id("sub"), label: body.label, code: body.code || body.label, project: p._id, parents: { group: grp._id, project: p._id } })._id }; }
      if (method === "POST" && path === "/api/sessions") { const s = C[body.subject._id]; return { _id: put("session", { _id: id("ses"), label: body.label, subject: { _id: s._id, label: s.label }, project: s.parents.project, parents: { group: grp._id, project: s.parents.project, subject: s._id } })._id }; }
      if (method === "POST" && path === "/api/acquisitions") { const z = C[body.session]; return { _id: put("acquisition", { _id: id("acq"), label: body.label, session: z._id, parents: Object.assign({}, z.parents, { session: z._id }) })._id }; }
      throw Object.assign(new Error("Demo has no answer for " + method + " " + path), { status: 501 });
    },
    async updateContainerInfo(c, upd) { await wait(150); const o = C[c._id]; if (!o) throw new Error("Not found"); Object.assign(o.info, copy(upd.set || {})); (upd.delete || []).forEach(k => delete o.info[k]); },
    uploadFile(c, file, opts) {
      return { subscribe(h) { const total = file.size || 1e6; let loaded = 0; const t = setInterval(() => { loaded = Math.min(total, loaded + total / 6); h.next && h.next({ type: "progress", loaded, total });
        if (loaded >= total) { clearInterval(t); const o = C[c._id]; const f = { name: (opts && opts.filename) || file.name, size: total, file_id: id("fil") }; o.files.push(f); h.next && h.next({ type: "response", file: f }); h.complete && h.complete(); } }, 160); return { unsubscribe() { clearInterval(t); } }; } };
    },
    updateViewport() {}
  };
  /* Sample series for the drop zone, so the checks can be shown without real files. */
  const samples = () => [
    { key: "1.2.826.0.1.3680043.2.1125.1", files: Array.from({ length: 214 }, (_, i) => ({ name: "IM" + String(i + 1).padStart(4, "0") + ".dcm", size: 520e3 })),
      meta: { PatientID: "2001-003", PatientName: "", PatientBirthDate: "", StudyDate: "20261124", Modality: "CT", SeriesDescription: "CT CHEST AX 2.0mm", SliceThickness: "2.0", BurnedInAnnotation: "NO", ImageType: "ORIGINAL\\PRIMARY\\AXIAL", BodyPartExamined: "CHEST", ContrastBolusAgent: "" } },
    { key: "1.2.826.0.1.3680043.2.1125.2", files: [{ name: "SC0001.dcm", size: 900e3 }, { name: "SC0002.dcm", size: 900e3 }],
      meta: { PatientID: "2001-003", PatientName: "", StudyDate: "20261124", Modality: "CT", SeriesDescription: "SCOUT", SliceThickness: "", BurnedInAnnotation: "NO", ImageType: "ORIGINAL\\PRIMARY\\LOCALIZER" } },
    { key: "1.2.826.0.1.3680043.2.1125.3", files: [{ name: "DOSE0001.dcm", size: 300e3 }],
      meta: { PatientID: "2001-003", PatientName: "RIVERA^A", StudyDate: "20261124", Modality: "SC", SeriesDescription: "DOSE REPORT", SliceThickness: "", BurnedInAnnotation: "YES", ImageType: "DERIVED\\SECONDARY" } }
  ];
  return { ext, samples };
})();
