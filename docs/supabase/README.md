# TeamArena on Supabase

This release uses Supabase Auth, the arena RPC and the team-access Edge Function. The browser only needs the project URL and publishable key. Keep teamarena outside the exposed schemas. Keep the database URL and service key in Supabase. The client no longer calls the legacy Azure API.

## Add a teammate from your phone

1. Sign in as the verified owner on your own device. Choose **Keep me signed in** only on a private device.
2. Open **Users**. Pick a unique username and select Advisor for read access or Admin for data entry.
3. Tap **Create setup code**. Share the username and code privately. The code works once and expires in 24 hours. Creating a new code for the same pending username cancels the previous code.
4. The teammate opens **Use a setup code**, enters those details and picks a personal password. For later visits they use the regular sign-in form.
5. Use **Refresh** or the search box to check access and last sign-in. To change a role or disable someone, select the action and confirm. Disable blocks further data requests. Data already viewed can remain on screen.

Staff usernames use internal email aliases. They cannot receive email resets. For a forgotten password, disable the old account and issue a new username. Never share the owner password. Sign out on shared devices.

## Permissions

Approved advisors can read members, metrics and pod snapshots. Admins and the owner can also add and edit members, patch individual metrics for a period, and add snapshots. Only the owner can grant or revoke accounts. Nobody using the app can delete roster entries, see raw backup data or manage the owner role. The owner is provisioned once by a trusted operator after confirming the exact requested email in Supabase Auth.

## Development and deployment

Run from the project root with .NET 8. Use `dotnet publish GameScoreboard.csproj -c Release -p:PublishTrimmed=false -o obj/site`. Both static hosts use the same wwwroot. GitHub Pages uses the repository subpath. The preview is under preview/. Azure Static Web Apps uses the domain root. The Azure API workflow is separate.

The compiled CSS is checked in. To regenerate it run `npx --yes tailwindcss@3.4.17 -i docs/supabase/tailwind.css -o wwwroot/css/utilities.css --content "./{Pages,Shared}/**/*.razor,./*.razor,./wwwroot/index.html" --minify`.

For local policy tests install @electric-sql/pglite@0.3.14 in a scratch directory under obj, copy permissions.test.mjs into that directory, and run the copy with Node from the project root. Tests use synthetic rows only.

The SQL scripts document the project setup in order of schema, access, approved-actions, tracker, staff-activation. Install the staff activation trigger before deploying the matching function. Do not replay them against the live project. The raw exports, backups and private recovery instructions stay outside the public deployment. Deploy team-access with gateway JWT verification disabled because activation uses one-time codes. All management actions validate a bearer token through Auth and check owner membership server-side. Only the server stores setup code hashes.

## Safe edits and recovery

Pod and weekly forms edit the explicitly displayed period. Empty inputs and missing people are ignored. Enter 0 for a measured zero. An import is provisional until confirmed. Review new people and moves before saving. A stale edit requires a reload. Keep the source sheet until the saved result is confirmed.

Each tracker operation records the prior roster and prior metric rows for that period in the private teamarena.tracker_commits table. The same transaction writes the affected team history and first-period XP grant. Never expose recovery data to browser roles. For a recovery, restore the selected journal entry into an isolated database first. Compare the affected member IDs, period and metric keys against subsequent edits and grants. Apply only reviewed corrections, retaining later work. The journal is in the same database, so maintain a separate encrypted backup as well.

The original permissions test covers the baseline SQL. Run tracker.test.mjs and staff.test.mjs for the current protocol. For the browser smoke test, publish to obj/integrity-dist and copy browser.test.mjs into an isolated test directory under obj containing @electric-sql/pglite 0.3.14 and playwright 1.63.0 with Chromium. Run the copied module from the repository root. It intercepts requests locally and uses test records only.
