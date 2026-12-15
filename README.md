
  Jira Dashboard

DOWNLOAD (no install needed)
----------------------------
For people who do not use Node.js or the terminal:

  **Latest release:** https://github.com/namandeep-heer/jira-dashboard/releases/latest

  **Windows**
    1. Download `Jira-Dashboard-Windows.zip`
    2. Unzip anywhere (e.g. Desktop)
    3. Double-click `Jira-Dashboard.exe`
       (or `Start Jira Dashboard.vbs` to hide the black window)
    4. Your browser opens at http://localhost:3131
    5. Open **Jira Setup** in the sidebar and enter your credentials

  **Mac**
    1. Download the zip for your chip (Intel or Apple Silicon)
    2. Unzip and double-click `Jira-Dashboard`
       (If blocked: right-click → Open → Open)
    3. Follow the packaged setup steps in the `README.txt` included with the download.

  **Stop the app:** close the window that opened, or press Ctrl+C in it.

  Windows may show a SmartScreen warning because the app is not code-signed.
  Click **More info** → **Run anyway**.


DEVELOPER SETUP
---------------
REQUIREMENTS
  Node.js (v16 or newer)
  Download from: https://nodejs.org

SETUP (one time only)
  1. Open a terminal inside the folder
  2. Run:  npm install

START
  Run:  npm start
  (or:  node proxy.js)

  This opens http://localhost:3131 in your browser automatically.
  Keep the terminal open while using the app.

DOCKER
  Requires Docker Desktop. From this folder:

    bash docker/deploy.sh

  On Windows, run that in Git Bash or WSL. On Linux, run it in bash.
  The script builds the image, stops and removes the `jira-dashboard`
  container when one is already running, then starts the new container.
  The dashboard is at http://localhost:3131.
  `config/` and `data/` stay on the machine, including `config/.env`.
  The container runs as the user who starts it, and the script gives that user write access to every file in those folders. The schedule clock is the host time zone.
  Stop it with:  docker stop jira-dashboard

BUILD STANDALONE DOWNLOADS
  npm run build:win     Windows zip in dist/
  npm run build:mac     macOS zips in dist/
  npm run build:all     Windows + macOS

  GitHub Actions builds release zips automatically when you publish a
  GitHub Release (tag e.g. v1.0.0). You can also run the workflow
  manually from the Actions tab to get test artifacts.


FIRST TIME USE
--------------
  1. Copy `config/.env.example` to `config/.env` (or edit the existing file).
    Set `JIRA_URL`, `JIRA_CREDENTIAL_ENCRYPTION_KEY`, and the role emails
    `SUPERADMIN_EMAIL`, `ADMIN_EMAIL`, and `USER_EMAIL`.
    Keep the encryption key private and do not commit `.env`.
  2. Open the dashboard and choose "Create an account".
  3. Enter your email, password (at least 8 characters), and Jira API token
    (Generate token at: https://id.atlassian.com/manage-profile/security/api-tokens)
  4. The dashboard verifies Jira access and encrypts the token before storing it
    in the local data file on this machine.
  5. The first account created is an admin and is added to `config/users.json`.
    Later accounts are added there as users, unless the file or `.env` already
    names a role. An account that is not in that file uses `SUPERADMIN_EMAIL`,
    `ADMIN_EMAIL`, or `USER_EMAIL` from `config/.env`. Each of those can list
    more than one address, separated by commas. If an address is in more than
    one env list, superadmin wins, then admin. Editing `config/users.json`
    applies on reload. Restart `node proxy.js` after editing `config/.env`.
  6. Open "Jira Setup" and click "Test connection".

  Access roles
  ------------
  Users sign in with email and password stored locally by the proxy. During
  registration, they verify their email and API token against the Jira URL in
  `config/.env`. `config/users.json` lists each account and its role (`user`,
  `admin`, or `superadmin`). That file wins. An account missing from it uses
  `SUPERADMIN_EMAIL`, `ADMIN_EMAIL`, or `USER_EMAIL`. An address listed in more
  than one env value keeps the higher role: superadmin, then admin, then user.
  Other accounts are users (stored as `viewer`). Administrators and superadmins
  can change configuration. Users can read the shared dashboard but cannot
  change it. Config includes a Users page. A user does not see it. An admin
  can open it and read the list. Only a superadmin can add a user, change a
  role, or delete another user. Delete removes that account, its sessions, its
  Jira token, and its row in `config/users.json`. Notes and workspaces stay. A
  superadmin cannot delete their own account, the last superadmin, or an email
  still listed in `config/.env`. That page writes `config/users.json`. The last
  superadmin cannot be demoted.

  Local persistence
  -----------------
  Each Config sidebar page saves to its own JSON file in `config/`:

    config/connector.json   Jira Connector selections and schedule
    config/projects.json    Projects, JQL overrides, enable/disable
    config/releases.json    Market releases, patches, milestones
    config/fields.json      Visible columns and custom field IDs
    config/resources.json   Teams, holidays, and days off
    config/users.json       Account emails and roles
    config/status-pipeline.json  Daily Progress forward/backward status ranks

  These files are pretty-printed so you can edit them by hand. Quotes inside
  JQL strings must be escaped as `\"` (for example `issuetype = \"Bug\"`).
  Invalid JSON is left in place and copied to a `.corrupt-*` backup; the
  server will not replace it with an empty file. Existing `data/store.json`
  values are copied into these files on first startup if the JSON files are
  not there yet. After that, the config files win.

  `config/status-pipeline.json` is hand-edited (not saved from the Config
  sidebar). Stages are matched in order; the first match wins. Higher `rank`
  is further along the pipeline, so a change to a higher rank is forward,
  lower is backward, and the same rank is lateral. Regex backslashes in
  `match` must be escaped (`\\s`). Restart the proxy and refresh after editing.

  Accounts, sessions, encrypted Jira API tokens, the selected market release,
  synced Jira issue cache, and activity logs stay in `data/store.json`.
  Named workspaces stay in `data/workspaces.json`. No
  cloud database or extra service is required. The connector scheduler runs
  while the dashboard tab is open.

  Set `JIRA_URL` and `JIRA_CREDENTIAL_ENCRYPTION_KEY` in `config/.env`; the Jira
  base URL is managed by the proxy and API tokens are encrypted before storage.
  Optional: set `XAI_API_KEY` so Release Report can read ticket descriptions
  with SpaceXAI.

    Account setup
    ------------
    1. Start the proxy and open the dashboard.
    2. Choose "Create an account" and enter your email, password, and Jira API token.
      The account email is used as the Jira email. Jira access is verified before registration.
    3. A row in `config/users.json` sets that account's role. If the email is not
      listed, `SUPERADMIN_EMAIL` is a superadmin, `ADMIN_EMAIL` is an admin, and
      `USER_EMAIL` is a user. Any other account is a viewer. Reload after editing
      the user file. Restart the proxy after editing `.env`.
    4. The header shows the assigned role after sign-in.

    Credential security
    -------------------
    Jira API tokens are encrypted with AES-256-GCM by the local proxy before being
    stored in `data/store.json`. Jira URL and email are not secrets. The encryption
    key stays in `config/.env` and is never written into the data file as plaintext.
    Rotate the Jira token and encryption key if either is exposed, then save the
    new token through the dashboard. Losing the encryption key makes existing
    encrypted tokens unusable. Never commit `config/.env` or `data/`.

CUSTOM FIELD IDs
----------------
  The custom fields (Scope Commitment, Dev Estimate, etc.) use placeholder
  IDs like customfield_10200. These differ per Jira instance.

  To find your real IDs:
    Jira Admin → Issues → Custom Fields → hover a field → note ID in URL

  Update them under: Field Configuration → Custom field ID mapping

FEATURES
--------
  - Project pages with live Jira data
  - Smart pagination with batch-by-batch control
    * First 100 issues load automatically
    * After each batch, prompts to load next 100 issues
    * Shows progress: "Fetched X of Y, load next 100?"
    * User can stop at any batch by clicking Cancel
    * "Load All" button available to fetch remaining without prompts
    * Works consistently for both individual projects and "Refresh All"
    * Cancel button available during refresh operations
  - Configurable columns (toggle fields on/off)
  - Custom field ID mapping
  - Analytics page: 
    * Developer Velocity tracking (behind/on-track/has capacity)
    * Status, priority, and issue-type charts per project
  - Developer Velocity metrics:
    * Track estimated vs actual time per developer
    * Visual indicators for behind schedule, on track, or has capacity
    * Drill down into individual ticket breakdowns
  - CSV export per project
  - Release Report (selected release, accounting portfolio):
    * Snapshot any time during the release, or an end-of-release briefing
    * One progress slide per project (status mix vs milestone dates)
    * Release-at-a-glance table across projects
    * High-value deliverables from every project, then cumulative portfolio risks
    * Download as PowerPoint for a company all-hands, plus an HTML list of every ticket
    * Group the HTML ticket list by status, by project, or by project then status when generating the report
    * Optional SpaceXAI write-up of ticket descriptions when `XAI_API_KEY` is set in `config/.env`
  - Workspaces for tickets you are watching or tracking
    * Named lists in the sidebar, saved in data/workspaces.json
    * Create, rename, and delete a workspace
    * Add or remove a ticket from its project row, or add the rows you selected
    * On a workspace, search by ticket key or JQL and add one match or all matches
  - Click any row to open the issue in Jira
  - Dark mode (follows system preference)

STOP
----
  Press Ctrl+C in the terminal (or close the app window for standalone builds).

==============================================