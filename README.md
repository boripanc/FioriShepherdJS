# Fiori Guided Tours (ShepherdJS plugin for SAP Fiori Launchpad)

A SAP Fiori Launchpad (FLP) plugin that shows step-by-step guided tours inside Fiori apps,
powered by [ShepherdJS](https://github.com/shepherd-pro/shepherd).

- **One plugin for every app.** The plugin loads with the Launchpad and works out which app the user is in.
  Tours are plain JSON files, so no app needs to be changed.
- **"Guided Tour" button in the shell header.** It appears only in apps that have a tour; with more than one
  tour the user picks from a list.
- **Auto-start on first visit** (per tour, remembered per user and browser). Bump a tour's `version` to show it again after a change.
- **Fiori look.** Popups use the SAP theming variables, so they follow Horizon, Quartz, dark and high-contrast themes.
- **Robust targeting.** Point steps at UI5 controls by id suffix or by control type + property, not only by CSS selector,
  because Launchpad-generated DOM ids are long and unstable.
- **Interactive steps.** A step can wait for the user to click the highlighted element (`advanceOn`), wait for a
  dialog to open (`waitFor`) and skip itself when its element isn't on screen (`skipIfMissing`).
- **Steps that follow a condition.** A step can be shown only when a field has a value, the user entered a value
  in an earlier step, an element is on screen, the page matches or the user is one of a list (`showIf`), so one
  guide can follow different paths (see [Steps that follow a condition](#steps-that-follow-a-condition)).
- **Sub flows.** A click on an element, a value in a field or element, or an element that appears can start
  another guide (and come back afterwards) or jump to a step (`branches`, see [Sub flows](#sub-flows)).
- **Follows the user.** Steps with a Next button also go on when the user does the step directly in the app
  (clicks the element, enters the value, opens the next screen), see [Following the user](#following-the-user).
- **Tours across apps and reloads.** A tour can start on the Launchpad home page, go on in an app and end in
  SAP GUI. It pauses when the user is somewhere else and goes on by itself, also after a page reload
  (see [Tours across apps](#tours-across-apps)).
- **Multilingual texts.** Any text can be `{ "en": "...", "de": "...", "th": "..." }`; the user's Fiori language is used.
- **Point-and-click tour editor.** Authors build tours inside the Launchpad: click "Add step", click a control,
  type the text. No JSON or ids needed (see [Tour editor](#tour-editor-no-json-needed)).
- **Lightweight.** ShepherdJS (50 KB) is only downloaded when a tour actually starts, and the editor only when an author opens it.

![Tour step highlighting the Create button](docs/create-step.png)

**Setting it up in your Launchpad?** Follow [Install in your SAP Fiori Launchpad](#install-in-your-sap-fiori-launchpad).

## Install in your SAP Fiori Launchpad

This is the full setup on an on-premise SAP S/4HANA or ABAP front-end server (also RISE private edition), from
the source code to users seeing the Guided Tour button. Plan about an hour the first time. You need a developer
or basis user who may upload BSP applications, maintain Launchpad catalogs and change roles.

**Overview**

1. [Build the plugin](#1-build-the-plugin) on your PC.
2. [Upload it as BSP application `ZFIORI_GUIDE`](#2-upload-the-bsp-application-zfiori_guide).
3. [Register it as a Launchpad plugin](#3-register-the-plugin-in-the-launchpad) (catalog with a `Shell-plugin` target mapping).
4. [Activate the plugin](#4-activate-the-plugin-sap_ui-753-and-newer) (SAP_UI 7.53 and newer).
5. [Give users the role](#5-give-users-the-role) that contains the catalog.
6. [Clear the caches and check](#6-clear-the-caches-and-check).
7. [Set up the tour database in n8n](#7-set-up-the-tour-database-in-n8n-optional) (optional, for publishing tours without redeploying).
8. [Create tours](#8-create-tours).

### 1. Build the plugin

Requires Node.js 18 or newer and Git.

```bash
git clone https://github.com/boripanc/FioriShepherdJS.git
cd FioriShepherdJS
git checkout main && git pull     # always build from the latest main
npm install
npm run build                     # output in dist/
```

Then zip the **contents** of `dist/` (not the `dist` folder itself), so `manifest.json` and `Component.js` sit at
the top level of the zip. Leave out the `*.map` files; they are only for debugging.

```bash
cd dist && zip -r ../zfiori_guide.zip . -x "*.map" && cd ..
```

On Windows: open `dist`, select all files and folders except `*.map`, right-click > *Send to* > *Compressed (zipped) folder*.

Always deploy the output of `npm run build`, never the `webapp` folder: the build bundles the plugin
(`Component-preload.js`) and writes every file in plain ASCII. Some systems serve uploaded files in a non-UTF-8
code page (for example Thai TIS-620), and without this step texts and icons show up as wrong characters.

### 2. Upload the BSP application `ZFIORI_GUIDE`

**With report `/UI5/UI5_REPOSITORY_LOAD`** (works from SAP GUI or SAP GUI for HTML):

1. Run transaction `SE38`, report `/UI5/UI5_REPOSITORY_LOAD`.
2. Name of SAPUI5 application: `ZFIORI_GUIDE`.
3. Choose **Upload** and, as the source, **ZIP file** (not a folder), then pick `zfiori_guide.zip`.
   If the result lists only one file called `zfiori_guide.zip`, the zip was uploaded as a single file: delete the
   application again (same report, *Delete*) and repeat with the ZIP-file option.
4. Enter a description (e.g. *Fiori guided tours*), a package (`$TMP` for a test, or a transportable package) and
   a transport request if asked. Code page: keep the default (UTF-8).
5. Run it. The result should list `manifest.json`, `Component.js`, `Component-preload.js`, `lib/...`, `tours/...`.

To update later, run the same report with the same name: it replaces the changed files.

**Or with SAP Fiori tools** from your PC: `npm i -D @sap/ux-ui5-tooling`, create a `ui5-deploy.yaml` for your
system (BSP `ZFIORI_GUIDE`, package, transport) and run `npx fiori deploy`.

**Then, for both ways:**

- Run report `/UI5/APP_INDEX_CALCULATE` (in `SE38`) for `ZFIORI_GUIDE`, so the Launchpad knows the new version.
- Check in the browser that
  `https://<your host>/sap/bc/ui5_ui5/sap/zfiori_guide/manifest.json` opens and shows `"id": "fiori.shepherd.guide"`.
  If you get a 404 or a logon error, check in `SICF` that the service `/sap/bc/ui5_ui5/sap/zfiori_guide` is active.

### 3. Register the plugin in the Launchpad

A Launchpad plugin is an app with the special intent `Shell-plugin`. The Launchpad loads every `Shell-plugin`
app a user has in their catalogs when the Launchpad starts. You register it in a catalog with a target mapping.

Open the Launchpad content tool:

- **SAP_UI 7.55 and newer (S/4HANA 2020+):** *Launchpad Content Manager*, transaction `/UI2/FLPCM_CUST`
  (cross-client) or `/UI2/FLPCM_CONF` (this client). Older releases: *Launchpad Designer*,
  transaction `/UI2/FLPD_CUST` or `/UI2/FLPD_CONF`.
- Use `_CUST` (client-specific customizing) when you transport the catalog, `_CONF` for a quick test in one client.

Create a **technical catalog** (or use an existing custom one), for example ID `ZFIORI_GUIDE_TC`, title
*Fiori guided tours*. In it, create a **target mapping** with these values:

| Field | Value |
|---|---|
| Semantic object | `Shell` |
| Action | `plugin` |
| Application type | SAPUI5 Fiori App |
| Title | Fiori guided tours |
| URL | `/sap/bc/ui5_ui5/sap/zfiori_guide` |
| ID | `fiori.shepherd.guide` |
| Device types | Desktop, Tablet, Phone |
| Parameters | Optional, see below. *Allow additional parameters* can stay on. |

No tile is needed: the plugin has no tile and never appears on the home page.

**Plugin settings as target mapping parameters (optional).** Every setting in
[Plugin configuration](#plugin-configuration) can be given as a parameter (name = setting, default value = value).
Common ones:

| Parameter | Example value | Why |
|---|---|---|
| `toursApiUrl` | `https://<your n8n host>/webhook/fiori-guide` | Use your own n8n instance; an empty value turns the database off. |
| `toursUrl` | `/sap/bc/ui5_ui5/sap/zfiori_tours` | Load `index.json` from a separate BSP, so tour files can change without redeploying the plugin. |
| `editorUsers` | `BIERE, JSMITH` | Only these SAP user IDs get **Add or edit guides** in the Guided Tour menu (default: every user). |
| `enableEditor` | `false` | Hide the tour editor completely (`url`: only with `?fiori-guide-editor=true`). |
| `autoStart` | `false` | Don't start tours by themselves on the first visit. |

If authors and users should get different settings (e.g. editor on for authors only), create two catalogs with
one target mapping each and put them in different roles.

### 4. Activate the plugin (SAP_UI 7.53 and newer)

Newer Launchpads load only plugins that are activated:

1. Run transaction `/UI2/FLP_CUS_CONF` (client-specific) or `/UI2/FLP_SYS_CONF` (all clients).
2. Open **FLP Plug-Ins** (in some releases: *Plug-in activation*), choose *New Entries*.
3. Plug-in ID: `fiori.shepherd.guide`, activation status: **Active**. Save (in a transport if asked).

On older releases this step does not exist; the plugin is active as soon as it is in a user's catalog.

### 5. Give users the role

1. Run transaction `PFCG` and open (or create) the role that should get tours, for example a copy of your
   Fiori business role, or a small role `Z_FIORI_GUIDE` that every Launchpad user gets.
2. On the **Menu** tab, choose *Insert node* > *SAP Fiori Launchpad* > *Launchpad Catalog*, catalog type
   *Technical Catalog* (or *Business Catalog* if you used one), and pick `ZFIORI_GUIDE_TC`.
3. Save, generate the authorization profile if asked, and assign the role to the users (tab **User**,
   or `SU01`). Run *User comparison*.

Users need no extra authorizations beyond normal Launchpad access.

### 6. Clear the caches and check

- Run report `/UI2/INVALIDATE_GLOBAL_CACHES` (`SE38`, execute in update mode) so the Launchpad picks up the new
  catalog and target mapping. After a plugin update, `/UI5/APP_INDEX_CALCULATE` for `ZFIORI_GUIDE` is usually
  enough; also run `/UI2/INVALIDATE_CLIENT_CACHES` if users still get the old version.
- Users: reload the Launchpad without cache (Ctrl+F5), or log off and on again.

**Check:** open the Launchpad as a user with the role. In an app that has a tour, a book icon (*Guided Tour*)
appears in the shell header, and the tour starts by itself on the first visit. Apps without a tour show no button
(`hideButtonWithoutTours`).

**If nothing appears**, open the browser developer tools (F12):

| You see | Fix |
|---|---|
| No request to `zfiori_guide` in the *Network* tab | The plugin is not loaded: check the target mapping (semantic object `Shell`, action `plugin`, URL, ID), the role assignment (step 5), the activation (step 4) and clear the caches (step 6). |
| `zfiori_guide/manifest.json` 404 | The BSP upload is wrong (zip uploaded as one file, or zipped with a `dist` folder inside). Repeat step 1 and 2. |
| Plugin loads, but no button | No tour matches the current app. Check the tour's `intent` / `appId` against the app (the URL hash `#SemanticObject-action`). |
| Strange characters in the popups | The BSP was not built with `npm run build`. Rebuild and upload. |
| Error about `n8n` / CORS in the *Console* | The tour database cannot be reached from the browser; file tours still work. See step 7. |

### 7. Set up the tour database in n8n (optional)

With the database, authors press **Publish** in the tour editor and the tour is live for everyone on their next
Launchpad load, without touching the BSP. Without it, tours come only from `tours/index.json` in the BSP
(see [Writing tours by hand](#writing-tours-by-hand)).

The n8n side is two data tables and two workflows. The project's own instance already has them
(`https://n8n.teddybiere.info`, the plugin's default `toursApiUrl`). To set them up on another n8n instance:

1. **Create two data tables** in n8n (*Overview* > *Data tables* > *Create*):
   - `FioriGuideTours` with the string columns `tour_id`, `title`, `entry`, `definition`, `updated_by` and the
     number column `version`.
   - `FioriGuideConfig` with the string column `publish_key`. Add **one row** with a long random value. This is the
     *publishing key* authors type in the editor. Keep it secret; change the value to lock out old keys.
2. **Create the two workflows** from [`n8n/load-tours.workflow.js`](n8n/load-tours.workflow.js) and
   [`n8n/save-tours.workflow.js`](n8n/save-tours.workflow.js) (n8n Workflow SDK code, e.g. with the n8n MCP server
   or by rebuilding them in the editor), and point their data table nodes to your two tables.
   - *Fiori Guide | Load tours (API)*: `GET /webhook/fiori-guide/tours` and `GET /webhook/fiori-guide/tour?id=<id>`
   - *Fiori Guide | Save tours (API)*: `POST /webhook/fiori-guide/save` and `POST /webhook/fiori-guide/delete`
3. **Publish (activate) both workflows.** Inactive workflows only answer on the `webhook-test` URLs.
4. **Allow your Launchpad host.** The users' browsers call n8n directly, so the n8n host must be reachable from
   their network (HTTPS, valid certificate). The webhooks allow any origin (CORS `*`); to narrow it down, set
   *Allowed Origins* on the four webhook nodes to your Launchpad host, e.g. `https://s4dev.example.com`.
5. **Point the plugin to it:** target mapping parameter `toursApiUrl` = `https://<your n8n host>/webhook/fiori-guide`
   (step 3), then clear the caches (step 6).
6. **Check:** `curl https://<your n8n host>/webhook/fiori-guide/tours` returns `{ "tours": [...] }`.

More details on the tables and workflows: [n8n/README.md](n8n/README.md).

### 8. Create tours

**With the editor (recommended).** Open the app, press the Guided Tour button in the shell header, choose
**Add or edit guides** and click the elements a step should point at. Then:

- **Publish** (with the n8n database): the tour is saved in n8n and live for all users. The first time, the editor
  asks for the publishing key from `FioriGuideConfig`.
- **Export** (without the database): download `index.json` with all tours, put it into `webapp/tours/`,
  rebuild and upload the BSP (steps 1, 2 and 6).

See [Tour editor](#tour-editor-no-json-needed) for the details.

**As JSON files.** Put the steps file into `webapp/tours/`, add an entry to `webapp/tours/index.json`, then rebuild
and upload (steps 1, 2 and 6). See [Writing tours by hand](#writing-tours-by-hand). A ready example that walks
through creating a sales order in SAP GUI (`VA01`) is
[`webapp/test/tours/sales-order-gui.json`](webapp/test/tours/sales-order-gui.json) (copy it into `webapp/tours/`
and add its catalog entry to use it).

A tour belongs to an app through its `intent` (the `#SemanticObject-action` part of the app's URL, e.g.
`SalesOrder-manage`) or its `appId`. Use `Shell-home` for the Launchpad home page.

### SAP BTP (Build Work Zone)

The plugin is a standard FLP plugin (`sap.flp.type: "plugin"`), so it can be deployed to the HTML5 Application
Repository with an MTA and added in the Site Manager's Content Manager, then assigned to a role. That needs an
`xs-app.json`, an `mta.yaml` and a `sap.cloud` section in `manifest.json`, which are not part of this version.

## Try it locally

Requires Node.js 18+.

```bash
npm install
npm start          # opens http://localhost:8080/test/flpSandbox.html
```

The sandbox Launchpad has a demo app ("Manage Sales Orders") and a mock SAP GUI for HTML screen
("Create Sales Order (SAP GUI)") for transaction code tours. Open it and its tour starts by itself.
Use the header button (book icon) to start tours again. To see the auto-start once more, run
`localStorage.clear()` in the browser console.

Open `http://localhost:8080/test/flpSandbox.html?fiori-guide-editor=true` to try the tour editor (in the sandbox only, the editor stays off without that flag so the end-user view can be tested).

End-to-end tests (Playwright) drive the sandbox, one for the tours and one for the editor:

```bash
npm run serve &    # dev server on port 8080
npx playwright --version || npm i -D playwright
npm test
```

## Tour editor (no JSON needed)

![Tour editor](docs/editor-step.png)

1. Open the app you want to explain. No special URL is needed.
2. Press the Guided Tour button in the shell header and choose **Add or edit guides**. The editor panel opens on the
   side (the ⟷ button moves it to the other side). The same menu entry closes it again.
3. Choose **+ New tour** (or pick an existing tour to change it) and give it a name.
4. Press **Add step**, then click the element in the app the step should point at. The click does not trigger the app.
   The editor shows what it picked and how reliable the reference is:
   - *stable*: the control has an id from the app's view (e.g. `statusFilter`)
   - *good*: found by type and text (e.g. the Button "Create")
   - *fragile*: only a CSS path; pick a labeled element or its parent instead.
   The ⤢ button switches to the surrounding, larger control (e.g. the whole filter instead of one of its buttons).
5. Type a title and text and choose where the popup appears. Every step can then say what happens in it, all in the
   same form (there are no separate step types):
   - **Who does this step**: *The user* or *The guide, for the user*.
   - **Value**: what the user must type (e.g. `VA01`, several allowed: `VA01, VA02`) or what the guide types in.
     *It is a transaction code* also accepts `/n` and `/o` in front.
   - **Then**: *Nothing more*, *Press Enter* or *Click the element*.
   A line below says how the step continues, e.g. "Continues when the user types the value and presses Enter".
   Picking the SAP GUI command field sets up a transaction code step (the user types it and presses Enter) by itself.
   **Add message** adds a centered step without an element.
6. **Preview** plays the tour, **Save draft** keeps it in this browser (only you see it, as a normal tour in the Guided Tour button).
7. **Export** produces the complete `index.json` (existing tours plus your drafts). Hand it to your Fiori administrator,
   who replaces `tours/index.json` (or the file at `toursUrl`) and deploys. Saving a changed existing tour bumps its
   `version`, so users see the updated tour once.
8. **Import** (in the footer, or its `...` menu) reads tours back: choose an exported `index.json`, single tour files
   (like `sales-order-gui.json`), or both together, or paste JSON. Catalog entries with a `url` take their steps from
   the file of that name if you chose it too. A tour file without `id`/`title` is named after the file, and a tour
   without `intent`/`appId` is added to the app you are in. With the tour database configured, the tours are published
   right away (tick off the option to keep them as drafts); a tour with an existing id replaces it.

9. **Templates**: record a guide once and reuse it for other data. Tick **Template** on a guide: users never see it.
   Where a value changes from guide to guide (sales org, customer, material, ...), write a key in double braces, e.g.
   `{{customer}}`, in a step value, step title or text, the guide title or the start page. **Make key** next to a step
   value does that for you and keeps the old value as the key's example value. For each key you can give a label and an
   example value (Preview runs the template with the example values). Save or publish the template like any guide.
   **From template** (next to the tour list) asks for the template, an optional new title and a value for every key,
   then opens the new guide in the editor with the values filled in; check it, then **Save draft** or **Publish**.
   The new guide gets its own id, so the template and earlier guides made from it stay as they are.

10. **Editing a published guide**: open it from the tour list, or with the search button next to it (**Open any guide**:
   every guide and template, also those of other apps). A line under the list says what users see: *Published* (this
   version), *Changed, not published* (your draft; users keep the published version until you press **Publish**), or
   *Draft*. **Discard draft** goes back to the published version. If someone published the guide after you started
   changing it, Publish tells you who and when and asks before replacing it; a published change always gets a higher
   `version`, so users see it again. The editor asks before you leave a guide with unsaved changes.

Who gets the editor: by default every user. Set `editorUsers` to a comma-separated list of SAP user IDs (case does not
matter) to show it only to them. `enableEditor` can turn it off (`false`) or bring back the old URL switch (`"url"`:
only with `?fiori-guide-editor=true` before the `#`).
Drafts never leave the author's browser until they are published or exported, so the editor is safe to leave on: other users see nothing.

## Guide manager (separate application)

![Guide manager](docs/guide-manager.png)

The guide manager is a web application of its own (folder `manager/`) for looking after every guide and template.
It does not run in the Launchpad and does not need the SAP system: it talks to the same n8n tour database as the
plugin, so it can be hosted on any web server (nginx, Apache, IIS, a container, SAP BTP, ...).

What it does:

- the list shows every guide and template in the tour database and your drafts, with status (*Published*,
  *Changed, not published*, *Draft*), version and who changed it last. Filter by guides, templates or not published, or search;
- **Flow** shows the steps in order with what each step does ("User types "VA01" and presses Enter", "Guide clicks the
  element", ...) and the app it moves to. Reorder with the arrows or by dragging, add message steps, duplicate or delete
  steps, and change a step in the same form as the editor (who does it, value, then, click first, auto next, wait,
  skip, app). The element is shown as JSON; picking elements by clicking still needs the editor in the Launchpad;
- **Diagram** (the default view of **Flow**, switch with the two buttons above the steps) draws the flow from *Start* to
  *End*: every step is a box, a step condition is an amber *Only if ...* line with a dashed arrow around the step (it is
  skipped when the condition does not hold), *After this step* jumps are blue arrows, and each sub flow is a box next to
  its step (when it starts, and which guide it plays or which step it goes to, with an orange arrow). Click a box to
  change that step. The list view shows the same as lines under each step;
- in the step form, **Show this step**, **Sub flow** and **After this step** set step conditions, sub flows and jumps
  with the same choices and format as the editor in the Launchpad (elements typed as JSON or a CSS selector, or
  **Use this step's element**). **Add a sub flow** starts one; **Add another sub flow** switches to the JSON list for several;
- **Settings**: title, app, start page, in-app route, start by itself, listed, dimming, template on/off;
- **Template keys** (templates): label and example value of each `{{key}}`, and **New guide from this template**;
- **JSON**: the whole guide, to read or change by hand;
- **Save draft**, **Publish** (with the same conflict check and version handling as the editor), **Unpublish**,
  **Discard draft**, **Delete draft**, **Duplicate**, **Export** / **Export all**, **Import**, **From template**, and
  **Open in Launchpad** (when `flpUrl` is set).

### Start it with npm

On the server (Node.js 18 or newer), unzip the manager (`fiori-guide-manager-app.zip` from the project's `deploy/`
folder, or `manager/dist` after a build) and start it:

```bash
npm start                                   # http://<server>:8080/
PORT=3000 TOURS_API_URL=https://n8n.example.com/webhook/fiori-guide \
  FLP_URL=https://s4dev.example.com/sap/bc/ui2/flp npm start
```

It has no dependencies, so no `npm install` is needed. From the repository: `npm run start:manager` (or `npm start` in
`manager/`) builds the app on the first run, then starts it. Keep it running with your usual tool (systemd, pm2, a
Windows service, or the container below).

| Environment variable | `config.json` key | Meaning |
|---|---|---|
| `PORT` | | Port (default `8080`). `HOST` sets the address (default all interfaces). |
| `TOURS_API_URL` | `toursApiUrl` | The tour database, e.g. `https://n8n.example.com/webhook/fiori-guide` (same value as the plugin's `toursApiUrl`). |
| `FLP_URL` | `flpUrl` | Your Launchpad, e.g. `https://s4dev.example.com/sap/bc/ui2/flp`, for **Open in Launchpad**. Empty hides the button. |
| `TOURS_URL` | `toursUrl` | Optional: also list a deployed `index.json` (read only). That server must allow CORS from the manager's host. |

Environment variables win over `config.json`; without them, edit `config.json` next to `index.html`. `/health`
answers `{"ok": true}` for monitoring.

To build it yourself: `npm ci && npm run build:manager` (makes `manager/dist`: the app, the server and the OpenUI5
runtime it needs, about 60 MB, no CDN needed). `manager/dist` also works on any static web server (nginx, IIS, ...)
without Node; then edit `config.json` there.

As a container: `docker build -t fiori-guide-manager manager && docker run -p 8080:8080 -e TOURS_API_URL=... fiori-guide-manager`
(see `manager/Dockerfile`).

The manager's host must be allowed by the n8n webhooks (they allow any origin by default; if you set *Allowed
Origins*, add the manager's host). Anyone who can open the page can read the guides, like the plugin's users; publishing
needs the publishing key. Drafts and the publishing key are kept in the author's browser on the manager's host, so
they are separate from the drafts of the editor in the Launchpad: publish a guide to work on it in the other one.

To link it from the Launchpad, set the plugin parameter `guideManagerUrl` to the manager's address: the Guided Tour
menu then shows **Manage all guides and templates** to the users who get the editor.

For development: `npm run serve:manager` and open `http://localhost:8081/index.html` (`?toursApi=<url>` overrides the configuration).

## Tours in a database (n8n)

Instead of exporting `index.json` and redeploying, authors can **Publish** a tour from the editor. It is then saved in
an n8n data table and every user gets it on their next Launchpad load. The plugin reads the tours from n8n
(`toursApiUrl`) and adds them to the tours in `tours/index.json`; a database tour wins over a file tour with the
same id. If n8n cannot be reached, the file tours still work.

- **Publish** saves the draft and sends it to n8n. The first time, the editor asks for the *publishing key* (kept in
  that browser only). The key is the `publish_key` row of the n8n data table `FioriGuideConfig`; change it there to
  lock out old keys.
- **Remove from database** (in the editor footer's ⋯ menu) deletes the tour from n8n.
- **Export** still works and includes the database tours with their steps, so it doubles as a backup.

The n8n side is two workflows and two data tables, described in [n8n/README.md](n8n/README.md).

## Guiding users to type a transaction code

Steps can ask the user to type something specific, such as a transaction code, and only continue once it is right.

**In SAP GUI for HTML transactions** (opened from the Launchpad, shown in an embedded page):

```json
{ "title": "Start the transaction", "text": "Type the transaction code and press Enter.", "tcode": "VA01" }
```

- The step points at the SAP GUI command field (OK-code field) automatically.
- The user types `VA01` (or `/nva01`, `/oVA01`: case and the `/n` and `/o` prefixes are ignored) and presses Enter.
  SAP GUI opens the transaction and the tour moves to the next step, which can point at fields on the new screen.
- A wrong code is stopped before it reaches SAP GUI and the popup says "Please type VA01".
  Set `"blockWrongValue": false` to let it through.
- Fields on SAP GUI screens are targets like `{ "frame": true, "selector": "[title='Sales Document Type']" }`.
  The editor creates these for you when you click a field.

**Any other field** (Launchpad search, a field in a Fiori app):

```json
{ "target": { "controlId": "searchField" }, "expectValue": "VA01", "advanceOn": "enter" }
```

`expectValue` can be one value, a list (`["VA01", "VA02"]`) or a regular expression (`"/^VA0[12]$/"`, with
`expectHint` for what to show the user). `advanceOn: "input"` continues as soon as the value is right, without Enter.

**In the editor:** press **Add step** and click the SAP GUI command field (or any field), enter the value the user
types and set *Then* to *Press Enter* (the command field starts like that). *Then: Nothing more* continues as soon as
the value is typed.

The tour moves on as soon as the transaction screen opens, also when SAP GUI handles the Enter key itself or
loads a new page for the transaction. In that case a wrong code can't be blocked before SAP GUI sees it; the step
simply stays until the right transaction opens.

**Limits:** this works when SAP GUI for HTML (or the other embedded page) comes from the same server as the
Launchpad, which is the normal setup on an ABAP front-end server. Browsers do not let a page look into embedded pages
from a different server, and the desktop SAP GUI (SAP Logon) is outside the browser, so neither can be guided.
The command field is found by its id `ToolbarOkCode` (and older variants); this was tested against a mock SAP GUI page,
so please try it on your system's SAP GUI for HTML first.

## Steps the guide does for the user

A step can fill in a field or click an element itself, so users see a sample value or the tour moves along a
demo without them doing every click:

```json
{ "target": { "controlId": "searchField" }, "fillValue": "Domestic", "pressEnter": true },
{ "target": { "controlType": "sap.m.Button", "text": "Create" }, "autoClick": true },
{ "target": { "controlId": "newCustomer" }, "fillValue": "ACME Corp" }
```

- `fillValue` types the value into the highlighted field. The step stays open with its Next button, so the user can
  check or change the value.
- `pressEnter: true` (with `fillValue`) also presses Enter in the field, and the tour goes on by itself.
- `autoClick: true` clicks the highlighted element (after filling it, if `fillValue` is set) and the tour goes on by itself.
- The step is shown for 1.5 seconds first so the user sees what happens; change that with `actionDelay` (milliseconds).

For UI5 apps the value is set through the control, so the app's data binding and change handlers see it as if the
user typed it. SAP GUI for HTML fields get the browser events typing and clicking cause; this was tested against the
mock SAP GUI page, so try it on your system first. Be careful with `autoClick` on buttons that save or post
something: the guide really presses them.

**In the editor:** set *Who does this step* to *The guide, for the user*, enter the value the guide types in (optional)
and choose *Then*: *Press Enter* or *Click the element* (the tour goes on by itself), or *Nothing more* (the user
checks the value and presses Next).

### Fields that need a click before you can type

Some fields only take input after a click: a ComboBox or Select, a date picker, a MultiInput (tokens), a value-help
field, a table cell or "Add a note" link that turns into an input, a field in a popover, or a SAP GUI for HTML field
that is read-only until clicked. For those the guide clicks first, then types:

```json
{ "target": { "controlId": "priority" }, "fillValue": "Medium", "clickFirst": true },
{ "target": { "controlId": "addNote" }, "fillValue": "Call the customer first" }
```

- `clickFirst: true` (with `fillValue`): the guide clicks the element, waits for the field the click opens or focuses
  (in place, in a popover or dialog) and types the value there. It does this by itself when the highlighted element
  has no editable field, like the link in the second line; `clickFirst: false` turns that off.
- `clickWait`: milliseconds the app gets after the click before the guide types (default 300). The guide then looks
  for the field for 3 more seconds; if none turns up it says so and the user types it.
- `typeKeys: true` types key by key (key events for every character) instead of setting the value, for fields that
  only react to real typing. Fields that are not UI5 controls (SAP GUI for HTML) are always typed key by key after
  the click.
- The value is put in the way the control expects it: a ComboBox, Select or MultiComboBox picks the item whose key or
  text matches (several for MultiComboBox, separated by commas), a MultiInput gets the text plus Enter (so the app
  makes a token), a date picker gets the value with its change event.
- Steps where *the user* types (`expectValue`) work the same way: when the highlighted element has no field to type
  in, the popup says *Click the field, then type* and checks the field that appears after the user's click. Values
  picked from a list (ComboBox, date picker, value help) count too, not only typed ones.

**In the editor:** for a guide step with a value, tick *Click the field first, then type*.

### Filling table rows from a list

A step can type a whole list into a table, one row after the other, e.g. the items of a sales order in VA01. The
target is one cell of the table (the first row to fill); `fillRows` holds the rows:

```json
{
  "target": { "frame": true, "selector": "#M0:46:2:3B256:2:2[1,2]_c" },
  "fillRows": { "rows": [["TG11", "10"], ["TG12", "5"], ["TG13", "1"]], "columns": [2, 3] },
  "pressEnter": true
}
```

- SAP GUI for HTML table controls have cell ids with the cell index, `...[row,column]...`: `[1,2]` is row 1, column 2.
  The guide finds the other cells by changing that index. The id can be written as it is: a selector `#id` that is not
  valid CSS (":", "[" and "," not escaped) is looked up as the element id.
- `rows`: one entry per row; a plain string is one column. Short forms: `"fillRows": ["TG11", "TG12"]` or
  `"fillRows": "TG11; 10\nTG12; 5"` (lines, columns separated by `;` or Tab).
- `columns`: the table columns the values go into, in order. Default: the column of the target cell.
- `skipFilled` (default `true`): rows that already have a value in the first column are skipped, so new rows go below
  the existing ones. `false` overwrites from the target row on.
- When the visible rows are full, the guide pages down: `pageDown` `"P+"` (default) types `P+` into the command field
  and presses Enter, like the page-down button of a table control. SAP GUI numbers the visible rows, so after a page
  the row numbers start at 1 again; the guide then looks for the next empty row. `pageDown` can also be a target to
  click (a scroll button), `"key"` (Page Down key) or `false` (stop and let the user go on).
- `startRow` starts in another row than the target's, `rowDelay` (ms, default 200) is the pause between rows.
- `pressEnter: true` presses Enter after the last row and goes on; without it the user checks the rows and presses Next.
- Other tables (sap.m.Table, grid tables, plain HTML tables) work too: the guide fills the cell in the same position of
  the rows below the target's row (`columns` then counts cells from 1). There is no paging for those.

**In the editor:** pick a cell of the first row to fill, choose *The guide fills table rows*, and type or paste the rows
(paste from Excel keeps the columns). The editor shows the row and column of the picked cell.

## Following the user

Users often do what a step says right in the app instead of pressing Next in the popup. A step with a Next button
therefore also goes on by itself when the user:

- clicks the highlighted button, link, tile or list item,
- enters a value in the highlighted field and presses Enter or Tab or leaves the field, ticks the highlighted
  checkbox, or picks another entry in the highlighted drop-down (clicking into a field alone does not count),
- does something else in the app that leads on: after they clicked or typed, the next step's element appears
  (it was not there when the step opened), or this step's element goes away while the next step's element is on
  the screen (a new screen, a dialog closed, SAP GUI moved on).

This works in UI5 apps and in SAP GUI for HTML (also when SAP GUI swallows the key or loads a new page per screen).
Clicks and keys in the guide's own popup do not count, and the Next button stays. When the user moves on to another
app, the tour already goes on there by itself (see [Tours across apps](#tours-across-apps)).

Turn it off for one step with `"followUser": false`, or for a whole tour with `"followUser": false` on the tour.
Steps with `advanceOn`, `expectValue`, `tcode`, `fillValue` or `autoClick` keep their own rules.

**In the editor:** on a step where the user does it with no value and *Then: Nothing more*, untick *Also continue when the user does this step
directly in the app*.

## Steps that follow a condition

One guide can follow different paths: give a step a condition (`showIf`), and the step is shown only when the
condition holds; otherwise the guide skips it (going forward or with Back). Typical use: the user picks an order
type in step 3; steps 4 to 6 are only for type `OR`, steps 7 to 9 only for the other types, and step 10 is for
everyone again.

```json
{ "id": "orderType", "title": "Order type", "text": "Enter the order type.", "target": { "frame": true, "selector": "[title='Sales Document Type']" } },
{ "title": "Standard order", "text": "...", "showIf": { "step": "orderType", "value": "OR" } },
{ "title": "Other orders", "text": "...", "showIf": { "step": "orderType", "value": "OR", "not": true } },
{ "title": "Error message", "text": "...", "target": { "controlType": "sap.m.Dialog" }, "showIf": { "element": { "controlType": "sap.m.Dialog" } } }
```

| Condition | The step is shown when |
|---|---|
| `{ "step": "orderType", "value": "OR" }` | the field of an earlier step (its `id`, or its number counted from 1) had this value when the user left that step. Works after the screen changed, also in SAP GUI for HTML and after moving to another app or reloading. |
| `{ "field": <target>, "value": "OR" }` | the field on the screen has this value now. For an element that is not an input (a status, a label, a table cell) its text is used. |
| `{ "element": <target> }` | the element is on screen (e.g. a dialog or message that only appears sometimes). |
| `{ "route": "^SalesOrder-manage&/SalesOrder\\(" }` | the address after `#` matches this regular expression (app, in-app route, parameters such as `sap-ui2-tcode=VA01`). |
| `{ "user": ["BIERE", "JSMITH"] }` | the SAP user is one of these. |
| `{ "error": true }` | Fiori shows an error: a field in error state (red, e.g. a wrong date, a missing mandatory value, a value the app rejected), an error dialog or `MessageBox.error`, an error message strip, a message popover that lists an error, or an error in the SAP GUI for HTML status bar. Add `"text": "not exist"` to react only to messages that contain this (or match `"/regex/"`). |
| `{ "error": <target> }` | that field (or element) shows an error, e.g. `{ "error": { "controlId": "deliveryDate" } }`. |
| `{ "any": [ ... ] }` | at least one of the conditions holds. A list `[ ... ]` means all of them. |

- `"not": true` on any condition turns it around (e.g. `"value": "OR", "not": true` = anything but `OR`).
- `value` works like `expectValue`: upper/lower case and surrounding spaces don't matter, a list means any of
  them, and `"/^Z/"` is a regular expression. Without `value`, a field or step condition means "has any value";
  `"value": ""` means "is empty".
- Targets are the same as step targets (see [Targets](#targets)), including SAP GUI fields (`"frame": true`).
- Catching errors: use `{ "error": ... }` in a [sub flow](#sub-flows) to react the moment a field turns red or an error
  message appears (e.g. jump to a "how to fix it" step that goes back with `"next"`), or as `showIf` to show a step
  only when there is (or, with `"not": true`, isn't) an error. SAP GUI status bar messages count as errors when the
  status bar marks them as such (error icon / type); this is only checked against the mock GUI so far.
- The plugin gives the screen up to 1 second to show the field or element (`"wait": 2000` on the condition, or
  `showIfWait` on the step, changes that).
- In the [tour editor](#tour-editor-no-json-needed), **Show this step** at the end of the step form sets the
  condition: *Always*, *Only when an earlier step's value ...* (pick the step, *is* / *is NOT*, values separated
  by commas), *Only when a field on the screen ...*, *Only when an element is (NOT) on the screen* (**Pick** the
  element, or use **This step's element**), *Only when Fiori shows an error* / *... there is no error* (any error, or
  **Pick** one field; optional part of the message), *Only on pages whose address matches ...*, *Only for these users*, or
  a JSON condition. Steps with a condition get a branch icon in the step list. The guide manager shows conditions
  and sub flows in its flow diagram and can set them too.

## Sub flows

While a step is on the screen, its `branches` watch for something and then start a sub flow: another guide
plays, and when the user finishes it, this guide goes on; or the guide jumps to one of its own steps.

```json
{ "id": "pick", "title": "Order", "text": "Check the order.", "target": { "controlId": "orderTable" },
  "branches": [
    { "when": { "click": { "controlId": "creditStatus" } }, "play": "credit-check" },
    { "when": { "field": { "controlId": "orderStatus" }, "value": "Blocked" }, "play": "unblock-order", "then": "same" },
    { "when": { "element": { "controlType": "sap.m.Dialog" } }, "goTo": "dialog-help" }
  ] },
{ "id": "main-end", "title": "Done", "text": "...", "next": "end" },
{ "id": "dialog-help", "title": "About this dialog", "text": "...", "next": "pick" }
```

| Field | Meaning |
|---|---|
| `when` | `{ "click": <target> }`: the user clicks the element (or something inside it). It doesn't have to be the highlighted element; the dimmed area lets clicks through on such a step. Or any [condition](#steps-that-follow-a-condition): it fires as soon as it holds, e.g. `{ "field": <target>, "value": "Blocked" }` (a field's value, or the text of any element such as a status or label), `{ "element": <target> }` (a dialog or message appears), with `"not": true` for the opposite. |
| `play` | Id of another guide that plays as the sub flow. Give that guide `"autoStart": false` (and `"listed": false` if users shouldn't start it on its own). |
| `then` | After `play`, when the user finishes the sub flow: `"next"` (default) goes on with the step after this one, `"same"` shows this step again, `"end"` ends this guide too. Closing the sub flow (Esc or the close button) stops both guides. |
| `goTo` | Id (or number, counted from 1) of a step of this guide to jump to instead. |

The first branch that fires wins, once per showing of the step. Step field `next` sets the step that comes after
a step (an id or number, or `"end"` to end the guide there), so sub paths inside one guide can join the main path
again, and the main path can end before them.

In the [tour editor](#tour-editor-no-json-needed), **Sub flow** (under *Show this step*) sets one sub flow per step:
*When the user clicks an element ...*, *When a field or element on the screen ...* (*is* / *is NOT*, values) or
*When an element appears ...* or *When Fiori shows an error ...* (any error or one field, optional message text);
**Pick** the element (or **This step's element**), then *... play another guide*
(pick the guide, and what happens after it) or *... go to a step of this guide*. Several sub flows on one step are
edited as JSON. **After this step** sets `next`. Steps with a sub flow or `next` get a flow icon in the step list.

## Ready-made tour: creating a sales order (VA01)

[`test/tours/sales-order-gui.json`](webapp/test/tours/sales-order-gui.json) guides a user through a standard sales order in
SAP GUI for HTML, in 15 steps:

1. The guide opens **VA01** directly (start page `#Shell-startGUI?sap-ui2-tcode=VA01`).
2. Initial screen: order type (`OR`), sales organization, distribution channel, division, then Enter.
3. Overview: sold-to party, ship-to party, customer reference (PO number), requested delivery date.
4. First item: material and order quantity, Enter to check price and availability.
5. Save, and where to find the new order number.

The user types every value; the tour only points and explains. In the catalog it has the intent `Shell-startGUI`
and the start page `#Shell-startGUI?sap-ui2-tcode=VA01`, the standard Launchpad way to open a SAP GUI for HTML
transaction. Users start it from **All guides...** in the Guided Tour button (it opens VA01 and begins), and it
starts by itself the first time a user opens VA01 that way. If your users open VA01 from a tile with its own intent,
put that tile's hash (the part after `#` in the browser address) into `start` and its intent into `intent`.

If the Launchpad says it "could not resolve navigation target #Shell-startGUI", the user's roles lack the SAP GUI
start-up target mapping (normally part of the SAP-delivered technical catalogs for SAP GUI transactions, e.g. the
ones behind your VA01 tile); add a role with it, or use the tile's own hash as above.

Fields are found by their SAP GUI tooltip (`title`), ignoring case, with a few alternatives for different
releases, e.g. `[title='Sold-To Party' i], [title='Sold-to party number' i]`. These names were checked against the
mock SAP GUI page only. If a step appears in the middle of the screen instead of next to its field on your system,
open the tour in the [editor](#tour-editor-no-json-needed), pick the field again and export. Example values
(sales organization 1010 and so on) are the S/4HANA sample data; change the texts to your organization's values.

## Tours across apps

A tour keeps going when the user moves from one screen or app to the next:

- **Inside one app** (list to object page, SAP GUI screen to screen): nothing to do. Each step waits up to
  `waitFor` ms for its element.
- **Into another app:** give the first step of the new app an `app` field. Steps after it stay in that app until
  the next `app`. Example ([`test/tours/order-journey.json`](webapp/test/tours/order-journey.json)): Launchpad home, then
  Manage Sales Orders, then SAP GUI.

```json
{ "title": "Open the app", "target": { "controlType": "sap.m.GenericTile", "properties": { "header": "Manage Sales Orders" } }, "advanceOn": "click" },
{ "title": "Check existing orders", "app": "SalesOrder-manage", "target": { "controlId": "searchField" } },
{ "title": "Create the order in SAP GUI", "text": "Press Next to open VA01." },
{ "title": "Order type", "app": { "intent": "Shell-startGUI", "hash": "#Shell-startGUI?sap-ui2-tcode=VA01" }, "target": { "frame": true, "selector": "[title='Sales Document Type']" } }
```

How it behaves:

- When the user clicks a tile or link that opens the next app, the tour goes on there by itself.
- When the user presses **Next** and the next step is in another app, the plugin opens that app (from `hash`, or
  from `intent` when it has no wildcard).
- **Page reload (F5):** the tour comes back at the step the user was on.
- **The user goes somewhere else:** the tour pauses. It goes on by itself when the user opens the app again, and the
  Guided Tour button offers "Continue …" (which opens the right app) or "End the paused tour".
- **Back** is not offered into the previous app. Closing a tour (X or Esc) ends it for good.
- The progress is kept in the browser tab's `sessionStorage` for `resumeMinutes` (default 30). It is not shared with
  other tabs, so an app that opens in a **new browser tab or window** starts without the tour.

![Guided Tour button offering to continue a paused tour](docs/journey-continue.png)

In the [tour editor](#tour-editor-no-json-needed), keep the editor open and go to the next app: the tour stays open,
and steps added there are saved with that app. Once a tour spans several apps, the step list shows each step's app.
**Preview** opens the tour's first app.

| `app` form | Meaning |
|---|---|
| `"SalesOrder-manage"` | An intent, wildcards allowed (`SalesOrder-*`), or a list of them. |
| `{ "intent": "...", "appId": "...", "innerHash": "^SalesOrder\\(", "hash": "#SalesOrder-manage&/orders" }` | Full form: app id, in-app route (regular expression) and the hash that Next / Continue open. |

## Starting a guide from any page

A guide can have a **start page**: the page or URL where its first step is. Users can then start it from anywhere,
and the plugin takes them there first.

```json
{ "id": "sales-order-gui", "title": "Create a sales order", "start": "#Shell-startGUI?sap-ui2-tcode=VA01", "steps": [ ... ] }
```

- **`start`** can be a Launchpad hash (`#SalesOrder-manage`), a hash with parameters
  (`#Shell-startGUI?sap-ui2-tcode=WE02`), a hash with an in-app route (`#SalesOrder-manage&/orders`), or a full or
  relative URL (`/sap/bc/ui2/flp?sap-client=100#SalesOrder-manage`). A URL on another page does a full page load.
- Hash parameters in `start` also narrow where the guide counts as "here": a guide with
  `#Shell-startGUI?sap-ui2-tcode=WE02` is offered and auto-started only in WE02, not in every SAP GUI transaction.
- The Guided Tour button has **All guides...**, a searchable list of every guide that can be opened from the current
  page. Picking one opens its start page and the tour begins there. On a page with no guide of its own, the button
  opens the list directly.
- Guides with `"listed": false` stay out of the list (they still run on their own page). Guides with no `start` and
  no `app.hash` are left out, because the plugin can't open their page.
- In the [tour editor](#tour-editor-no-json-needed), **Start page** is filled with the page the tour was created on.
  **Use the current page** sets it to the page you are on.

## Writing tours by hand

Tours live in [`webapp/tours/`](webapp/tours). `index.json` is the catalog; each entry says which app a tour belongs to.
The plugin ships with an empty catalog. The sample tours used by the sandbox and the tests are in
[`webapp/test/tours/`](webapp/test/tours) (not deployed).

```json
{
  "tours": [
    {
      "id": "salesorder-overview",
      "title": { "en": "Find and create sales orders", "de": "Kundenaufträge suchen und anlegen" },
      "intent": "SalesOrder-manage",
      "version": 1,
      "url": "salesorder-overview.json"
    }
  ]
}
```

| Catalog field | Meaning |
|---|---|
| `id` | Unique id (required). |
| `title` | Shown in the tour chooser. Text or `{ "lang": "text" }`. |
| `intent` | `SemanticObject-action` of the app, wildcard (`SalesOrder-*`) or a list. `Shell-home` is the Launchpad home page. |
| `appId` | Alternative or addition to `intent`: the app's `sap.app/id` (works however the app was opened). |
| `innerHash` | Optional regular expression for the in-app route, i.e. the hash part after `&/` (e.g. `^SalesOrder\\(` for the object page). |
| `autoStart` | `true`/`false`; overrides the plugin-wide setting for this tour. |
| `version` | Number. Users who finished version 1 see the tour again automatically when you set it to 2. |
| `url` | Steps file, relative to `index.json`. Or put a `steps` array directly in the entry. |
| `modal` | `false` turns off dimming of the rest of the screen. |

A steps file:

```json
{
  "steps": [
    { "title": "Welcome", "text": "<p>This tour shows how to create a sales order.</p>" },
    { "title": "Search", "text": "Type a customer name.", "target": { "controlId": "searchField" }, "position": "bottom" },
    { "title": "Create", "text": "Click <b>Create</b>.", "target": { "controlType": "sap.m.Button", "properties": { "text": "Create" } }, "advanceOn": "click" },
    { "title": "Details", "text": "Fill in the form.", "target": { "controlId": "createDialog" }, "position": "right", "waitFor": 3000 }
  ]
}
```

| Step field | Meaning |
|---|---|
| `title`, `text` | Text or `{ "lang": "text" }`. `text` may contain simple HTML. |
| `target` | What to highlight. Leave out for a centered message. See below. |
| `position` | `top`, `bottom`, `left`, `right`, optionally with `-start` / `-end`, or `auto`. Default `bottom`. |
| `waitFor` | Milliseconds to wait for the target to appear (default 5000). If it never appears, the step is shown centered. |
| `skipIfMissing` | `true` skips the step when its target is not on screen. |
| `showIf` | Condition: the step is shown only when it holds, otherwise skipped. See [Steps that follow a condition](#steps-that-follow-a-condition). |
| `showIfWait` | Milliseconds to wait for `showIf` to become true (default 1000). |
| `branches` | Sub flows started by a click or a value on the screen: play another guide or jump to a step. See [Sub flows](#sub-flows). |
| `next` | Id or number of the step that comes after this one, or `"end"`. See [Sub flows](#sub-flows). |
| `advanceOn` | `"click"` (or another DOM event): go to the next step when the user does this on the target. The Next button is hidden unless `showNext: true`. With `expectValue`: `"enter"` (default) or `"input"`. |
| `expectValue` | The user must type this into the target field, e.g. `"VA01"`. See [transaction codes](#guiding-users-to-type-a-transaction-code). |
| `fillValue` | The guide types this into the target field for the user. See [steps the guide does](#steps-the-guide-does-for-the-user). |
| `pressEnter` | With `fillValue`: also press Enter in the field, then go on by itself. |
| `autoClick` | `true`: the guide clicks the target for the user, then goes on by itself. |
| `clickFirst` | With `fillValue`: `true` = click the target first, then type into the field that the click opens or focuses. Automatic when the target has no editable field; `false` turns it off. See [fields that need a click](#fields-that-need-a-click-before-you-can-type). |
| `clickWait` | Click-then-type: milliseconds the app gets after the click before the guide types (default 300). |
| `fillRows` | The guide types a list of values into the rows of a table, row by row, paging down when needed. See [filling table rows](#filling-table-rows-from-a-list). |
| `typeKeys` | `true`: the guide types key by key (key events per character) instead of setting the value. |
| `actionDelay` | Milliseconds the step is shown before the guide fills / clicks (default 1500). |
| `autoNext` | Seconds: the step goes on to the next step by itself after this long (the last step ends the guide). The Next button and the usual ways on still work meanwhile; the popup shows a countdown. Ignored on steps where the guide clicks / presses Enter itself. |
| `tcode` | `"VA01"`: transaction code step in SAP GUI for HTML (command field, ignores `/n` `/o`, continues on Enter). |
| `followUser` | `false`: only the Next button moves on. Default: a Next step also goes on when the user does it in the app, see [Following the user](#following-the-user). |
| `canClickTarget` | `false` blocks clicks on the highlighted element. |
| `classes` | Extra CSS classes for the popup. |
| `app` | The app this step (and the ones after it) is shown in, for [tours across apps](#tours-across-apps). |

Template tours (see [Tour editor](#tour-editor-no-json-needed), step 9) carry `"template": true` and
`"templateFields": [{ "key": "customer", "label": "Customer", "default": "Acme" }]`; `{{key}}` anywhere in their texts
and values is replaced when a guide is made from them, and that guide records `"fromTemplate": "<template id>"`.
Templates are never started or listed for users.

### Targets

| Form | Finds |
|---|---|
| `{ "controlId": "btnCreate" }` | The UI5 control whose id is `btnCreate` or ends with `--btnCreate`. This is the id from the app's XML view, so it survives the Launchpad's id prefixes. Best choice for freestyle apps and Fiori elements apps with stable ids. |
| `{ "controlType": "sap.m.Button", "properties": { "text": "Create" } }` | The first visible control of that type with those property values. Handy when an app has no stable ids. |
| `"#some .css"` or `{ "selector": "..." }` | Plain CSS selector. |
| `{ "frame": true, "selector": "..." }` | CSS selector inside an embedded page from the same server, e.g. a SAP GUI for HTML screen. |
| `{ "webgui": "okcode" }` | The SAP GUI for HTML command field. |
| `{ "frame": true, "selector": "#M0:46:2:3B256:2:2[1,2]_c" }` | An SAP GUI id copied as it is: a `#id` selector that is not valid CSS is looked up as the element id. |
| `"index": 1` | (any object form) take the second visible match instead of the first. |
| `"subSelector": ".sapMInputBaseInner"` | (any object form) highlight an element inside the control. |

Tip: to find control ids, open the app, press `Ctrl+Alt+Shift+S` (UI5 Diagnostics) or use the UI5 Inspector browser extension.

## Plugin configuration

Defaults are in `manifest.json` (`sap.ui5/config/fioriGuide`). The Launchpad can override them per plugin
(target mapping parameters on ABAP, plugin `config` in the sandbox or a CDM site):

| Parameter | Default | Meaning |
|---|---|---|
| `toursUrl` | the plugin's own `tours/` folder | Where `index.json` lives. Point it to a separate BSP or static location so tours can be updated without redeploying the plugin. |
| `toursApiUrl` | `https://n8n.teddybiere.info/webhook/fiori-guide` | Base URL of the tour database API (n8n webhooks). Empty turns the database off and only `index.json` is used. |
| `autoStart` | `true` | Start a tour automatically the first time a user opens its app. |
| `autoStartDelay` | `1000` | Milliseconds to wait after the app loads before auto-starting. |
| `showHeaderButton` | `true` | Show the Guided Tour button in the shell header. |
| `hideButtonWithoutTours` | `true` | Hide the button in apps that have no tour. |
| `showAllTours` | `true` | Offer **All guides...** in the Guided Tour button, so guides can be started from any page. |
| `resumeMinutes` | `30` | How long a paused or interrupted tour can be continued (in this browser tab). |
| `enableEditor` | `true` | Tour editor in the Guided Tour menu: `true`, `false`, or `"url"` (only with `?fiori-guide-editor=true`). |
| `editorUsers` | `""` | Comma-separated SAP user IDs that get the editor. Empty or `*`: every user. |
| `guideManagerUrl` | `""` | Address of the [guide manager](#guide-manager-separate-application); adds **Manage all guides and templates** to the menu of editor users. |

## Starting tours from an app

Apps can start or reset tours through the UI5 EventBus, without depending on the plugin:

```js
sap.ui.getCore().getEventBus().publish("fiori.shepherd.guide", "start", { tourId: "salesorder-overview" });
sap.ui.getCore().getEventBus().publish("fiori.shepherd.guide", "reset", { tourId: "salesorder-overview" }); // or {} for all
```

## Project layout

```
webapp/
  Component.js              plugin entry: config, header button, app tracking, auto-start, EventBus API
  manifest.json             sap.flp.type = plugin, Shell-plugin inbound, default config
  lib/TourRegistry.js       loads the catalog and matches tours to the current app
  lib/TourRunner.js         turns tour JSON into a Shepherd tour (buttons, progress, advanceOn, waiting, pausing)
  lib/TourSession.js        the tour in progress, so it goes on in another app or after a reload (sessionStorage)
  lib/AppMatch.js           does "where the user is" match a tour's or step's app
  lib/TargetResolver.js     finds the DOM element for a step (controlId / controlType / CSS)
  lib/AppContext.js         intent, app id and in-app route of the current app
  lib/SeenStore.js          remembers finished tours (localStorage)
  lib/ShepherdLoader.js     lazy-loads ShepherdJS and its CSS
  lib/DraftStore.js         editor drafts in localStorage
  lib/TourTemplate.js       tour templates: {{key}} placeholders, filling them in for a new guide
  lib/StepCondition.js      step conditions (showIf): field / earlier step value, element, route, user
  lib/StepBranch.js         sub flows (branches): watch clicks / values while a step is shown
  lib/FioriError.js         errors on the screen: fields in error state, error dialogs, messages, SAP GUI status bar
  lib/editor/               tour editor (loaded on demand): TourEditor, ElementPicker, SelectorBuilder, ConditionForm, BranchForm
  lib/thirdparty/           bundled ShepherdJS (generated, see below)
  css/guide.css             Fiori theme for the popups
  css/editor.css            editor panel and element picker
  tours/                    tour catalog (empty by default) and step files
  test/tours/               sample tours used by the sandbox and the tests
  test/flpSandbox.html      local Launchpad sandbox
  test/demoapp/             demo app used by the sandbox and the smoke test
scripts/bundle-shepherd.mjs bundles ShepherdJS into webapp/lib/thirdparty
scripts/smoke-test.mjs      Playwright end-to-end test of tours
scripts/editor-test.mjs     Playwright end-to-end test of the editor
scripts/journey-test.mjs    Playwright test of a tour across apps, reload and pause/continue
scripts/editor-journey-test.mjs  Playwright test of recording a tour across apps in the editor
scripts/gui-strict-test.mjs Playwright test of a T-code step against a stricter SAP GUI mock
scripts/sales-order-test.mjs Playwright test that plays the VA01 sales order tour on the SAP GUI mock
scripts/template-test.mjs   Playwright test of tour templates (Make key, From template, hidden from users)
scripts/edit-published-test.mjs Playwright test of editing and re-publishing published guides
scripts/conditions-test.mjs Playwright test of steps that follow a condition (paths, Back, editor fields)
scripts/sub-flow-test.mjs   Playwright test of sub flows (click / value starts a guide and comes back, goTo, next, editor)
scripts/error-test.mjs      Playwright test of the error condition (invalid date, error message box, SAP GUI status bar)
scripts/admin-test.mjs      Playwright test of the guide manager (built app on its own port) against a mocked tour database
manager/                    guide manager, a separate web app (Admin, GuideSource, StepForm, config.json, Dockerfile)
scripts/build-manager.mjs   builds manager/dist (shared modules from webapp/lib + OpenUI5 runtime)
```

## ShepherdJS version and license

The bundled ShepherdJS is pinned to **13.0.0, the last MIT-licensed release**. From 14.0 on, ShepherdJS is
dual-licensed under AGPL-3.0 or a paid commercial license, which usually does not suit internal SAP landscapes.
To upgrade anyway, change the version in `package.json` and run `npm run build:shepherd`.

The bundled file is committed so the plugin can be deployed without a build step. Its dependencies
(`@floating-ui/dom`, MIT; `deepmerge-ts`, BSD-3-Clause) are included in it.
