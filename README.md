# site-upload-harness

Site Upload: the page a trial site opens to see the queries waiting on it and answer them, mostly by uploading scans again. Flywheel extension app (Extension SDK 0.14.9). Research Preview, not validated. Contains no data.

## What it does
- **Waiting on your site**: open queries for the project (the site), oldest first, coloured by age; Answered and Closed tabs.
- **Answer by upload**: Re-upload / Upload opens the upload steps already filled in from the query (subject, visit), shows the question above the drop zone, and marks the query Answered when the upload finishes. Files go into new acquisitions, so the first upload is never overwritten.
- **Reply** or **Can't provide this** (with a reason) without files.
- **New upload** with checks before anything is sent: subject ID format, expected visits (received / not received), patient ID vs subject, scan date, slice thickness vs the imaging guideline, scout images, burned-in text, names left in the header. Several series at once, zipped per series.
- Sites answer; they never close. Closing stays with whoever raised the query (Task Admin, Subject View).

## Query record
Shared with Reader Shell 0.11.0, Task Admin and Subject View 0.19.0: `info.fw_queries` on the container the query is about, plus `info.fw_query_index` on the subject. Answers add `{by:"site", kind:"answer", at, user, text, files?, upload?, unavailable?}` to `msgs` and set `status: "answered"`. Queries from the `reader` role are never shown here.

## Project settings (optional)
Project custom info `site_upload` (or the app's options JSON under the same key):
```json
{"subject_pattern": "^\\d{4}-\\d{3}$", "visits": ["Screening", "Baseline", "Week 6", "Follow Up"],
 "guideline": {"CT": {"max_slice_mm": 2.5, "note": "axial chest CT, apex to adrenals, 2.5 mm or thinner"}}}
```

## Important: no de-identification
Flywheel Upload applies the project's de-identification profile in the browser. This harness does not, so live mode asks the user to confirm the files are de-identified or test data before it uploads. Use it on sandbox projects only.

## Build and release
`python3 build.py` writes `app.html` from `src/` (`--release` refuses uncommitted source; `--demo` also writes `demo.html`, always in demo mode). `index.html` is the stable loader: register `https://<pages-url>/index.html?v=stable` once as a Viewer app matched to file name `site-upload.txt`, attach that file to a project, and launch from its ⋮ menu. A release is a new `app.html` on `main`.

Demo: open `index.html?demo=1` (or any page not inside Flywheel).

## Calls
GET `/api/users/self`, `/api/projects`, `/api/projects/{id}`, `/api/groups/{id}`, `/api/projects/{id}/subjects`, `/api/subjects/{id}`, `/api/subjects/{id}/sessions`, `/api/sessions/{id}/acquisitions`, `/api/sessions/{id}`, `/api/acquisitions/{id}`; POST `/api/subjects`, `/api/sessions`, `/api/acquisitions` (bodies unverified on 23.x); SDK `updateContainerInfo`, `uploadFile`.
