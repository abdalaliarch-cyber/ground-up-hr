# Ground Up HR

HR system for Ground Up Building Contracting L.L.C S.O.C: notices, attendance, leave, letters and requests, approvals (line manager, Head of Department, Top Management), payroll, assets, documents and employee records, in English and Arabic.

- `src/` the app page (same as the Claude version) and logo
- `web/` the Supabase connector (`shim.js`), file helper (`sw.js`), Staff logins card, config template, Arabic for new screens
- `supabase/` database setup and security rules (`schema.sql`) and the staff login function (`functions/hr-users`)
- `docs/` the built website that GitHub Pages serves. Rebuild with `node build.mjs`; do not edit by hand.

Setup: see [SETUP.md](SETUP.md).
