// Editing published guides: status line, drafts that users don't see until Publish, discard back to
// the published version, "someone published meanwhile" check, opening a guide of another app.
// Tour database mocked like the n8n API. Start the dev server first (npm run serve), then:
// node scripts/edit-published-test.mjs
import { toggleEditor } from "./editor-menu.mjs";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const API = "https://n8n.mock/webhook/fiori-guide";
const BASE = (process.env.BASE_URL || "http://localhost:8080/test/flpSandbox.html") +
	"?fiori-guide-editor=true&toursApi=" + encodeURIComponent(API);
const SHOTS = "screenshots/edit-published";
const KEY = "secret-key";
mkdirSync(SHOTS, { recursive: true });

const db = {
	"pub-tour": {
		id: "pub-tour", title: "Published guide", intent: "SalesOrder-manage", autoStart: false, version: 3, updatedAt: "2026-12-01T10:00:00Z", updatedBy: "ALICE",
		steps: [
			{ id: "step-1", title: "Live step one", text: "First." },
			{ id: "step-2", title: "Search", text: "Search here.", target: { controlId: "searchField" }, position: "bottom" }
		]
	},
	"gui-tour": {
		id: "gui-tour", title: "Guide in another app", intent: "Shell-startGUI", start: "#Shell-startGUI?sap-ui2-tcode=VA01", autoStart: false, version: 1,
		steps: [{ id: "step-1", title: "GUI step", text: "x", target: { selector: "#M0\\:46\\:\\:\\:1\\:34" } }]
	},
	"order-template": {
		id: "order-template", title: "Orders of {{customer}}", intent: "SalesOrder-manage", autoStart: false, version: 1, template: true,
		templateFields: [{ key: "customer", label: "Customer", default: "Acme" }],
		steps: [{ id: "step-1", title: "Orders of {{customer}}", text: "x" }]
	}
};
const calls = [];

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });
await context.route(API + "/**", async (route) => {
	const req = route.request();
	const url = new URL(req.url());
	const path = url.pathname.replace("/webhook/fiori-guide", "");
	calls.push(req.method() + " " + path);
	const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, accept" };
	const json = (status, body) => route.fulfill({ status, headers: Object.assign({ "Content-Type": "application/json" }, cors), body: JSON.stringify(body) });
	if (req.method() === "OPTIONS") {
		return route.fulfill({ status: 204, headers: cors });
	}
	if (req.method() === "GET" && path === "/tours") {
		return json(200, { tours: Object.values(db).map((t) => { const e = Object.assign({}, t); delete e.steps; return e; }) });
	}
	if (req.method() === "GET" && path === "/tour") {
		const t = db[url.searchParams.get("id")];
		return t ? json(200, { tour: t }) : json(404, { ok: false, message: "not found" });
	}
	const body = req.postDataJSON() || {};
	if (body.key !== KEY) {
		return json(401, { ok: false, message: "Wrong publishing key" });
	}
	if (path === "/save") {
		db[body.tour.id] = Object.assign({}, body.tour, { updatedBy: body.user || "ME", updatedAt: new Date().toISOString() });
		return json(200, { ok: true, id: body.tour.id, version: body.tour.version });
	}
	return json(404, { ok: false });
});

const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => { if (!/sap\/esh\//.test(e.message)) errors.push(e.message); });

let failed = false;
function check(cond, msg) {
	console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`);
	if (!cond) failed = true;
}
const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const drafts = () => page.evaluate(() => JSON.parse(localStorage.getItem("fiori.shepherd.guide.drafts") || "{}"));
const model = (path) => page.evaluate((p) => sap.ui.getCore().byId("fioriGuideEditorTourTitle").getModel().getProperty(p), path);
const setModel = (path, v) => page.evaluate(([p, x]) => sap.ui.getCore().byId("fioriGuideEditorTourTitle").getModel().setProperty(p, x), [path, v]);
const press = (id) => page.evaluate((i) => sap.ui.getCore().byId(i).firePress(), id);
const status = () => model("/status/state");
const selectTour = (key) => page.evaluate((k) => {
	const oSelect = sap.ui.getCore().byId("fioriGuideEditorOpenAny").getParent().getItems()[0];
	oSelect.setSelectedKey(k);
	oSelect.fireChange({ selectedItem: oSelect.getSelectedItem() });
}, key);
const messageBox = async () => {
	await page.waitForSelector(".sapMMessageBox", { timeout: 5000 });
	return (await page.locator(".sapMMessageBox").first().textContent()) || "";
};
const pressInBox = async (text) => {
	await page.locator(".sapMMessageBox .sapMBtn", { hasText: text }).first().click();
	await page.waitForTimeout(800);
};
const editStepTitle = async (i, title) => {
	await setModel(`/tour/steps/${i}/title`, title);
	await page.evaluate(() => sap.ui.getCore().byId("fioriGuideEditorStepTitleInput").fireLiveChange({ value: "" }));
};
const publish = async () => {
	await press("fioriGuideEditorPublish");
	await page.waitForTimeout(1200);
	if (await page.locator("#fioriGuideEditorPublishKey-inner").isVisible().catch(() => false)) {
		await page.fill("#fioriGuideEditorPublishKey-inner", KEY);
		await page.click("#fioriGuideEditorPublishKeyOk");
		await page.waitForTimeout(1500);
	}
};

try {
	await page.goto(BASE + "#Shell-home");
	await page.evaluate(() => {
		localStorage.clear();
		localStorage.setItem("fiori.shepherd.guide.seen.salesorder-overview", "1");
	});
	await page.goto(BASE + "#SalesOrder-manage");
	await page.waitForSelector("#fioriShepherdGuideHeaderButton", { timeout: 60000 });
	await page.waitForSelector("[id$='--ordersTable']", { timeout: 30000 });
	await toggleEditor(page);
	await page.waitForSelector("#fioriGuideEditor .sapMPage", { timeout: 20000 });
	await page.waitForTimeout(800);

	// 1. a published guide says so
	await selectTour("pub-tour");
	await page.waitForTimeout(1200);
	check((await model("/tour/title")) === "Published guide" && (await status()) === "published", `Published guide opens with status "published" (${await status()})`);
	check(await page.locator("#fioriGuideEditorStatus").isVisible(), "Status line is shown");
	await shot("1-published");

	// 2. a change turns it to "changed"; switching guides asks first
	await page.evaluate(() => {
		const oList = sap.ui.getCore().byId("fioriGuideEditorTourTitle").getParent().getItems().find((c) => c.isA && c.isA("sap.m.List"));
		oList.setSelectedItem(oList.getItems()[0]);
		oList.fireSelectionChange({ listItem: oList.getItems()[0] });
	});
	await page.waitForTimeout(300);
	await editStepTitle(0, "Edited step one");
	check((await status()) === "changed", "After a change the status says users still see the published version");
	await selectTour("order-template");
	const sAsk = await messageBox();
	check(/not saved/.test(sAsk), "Switching to another guide with unsaved changes asks first");
	await pressInBox("Cancel");
	check((await model("/tour/id")) === "pub-tour" && (await model("/tour/steps/0/title")) === "Edited step one" && (await model("/selectedTourKey")) === "pub-tour",
		"Cancel keeps the guide and the change");

	// 3. Save draft: users keep the live version
	await press("fioriGuideEditorSave");
	await page.waitForTimeout(1500);
	let d = await drafts();
	check(d["pub-tour"] && d["pub-tour"].steps[0].title === "Edited step one" && d["pub-tour"].version === 4, "Draft saved with the change and the next version");
	check(db["pub-tour"].steps[0].title === "Live step one" && db["pub-tour"].version === 3, "The published version is unchanged");
	check((await status()) === "changed", "Status still says changed, not published");
	await shot("2-changed");

	// 4. Discard draft goes back to the published version of the same guide
	await page.evaluate(() => sap.ui.getCore().byId("fioriGuideEditorUnpublish").getParent().getContent()
		.find((b) => b.getIcon && b.getIcon() === "sap-icon://undo").firePress());
	await page.waitForTimeout(1500);
	check((await model("/tour/id")) === "pub-tour" && (await model("/tour/steps/0/title")) === "Live step one" && (await status()) === "published",
		"Discard draft shows the published version of the same guide again");
	check(!(await drafts())["pub-tour"], "Draft removed");

	// 5. someone else publishes while I edit: Publish warns
	await editStepTitle(0, "My version");
	await press("fioriGuideEditorSave");
	await page.waitForTimeout(1500);
	db["pub-tour"] = Object.assign({}, db["pub-tour"], { version: 4, updatedBy: "BOB", updatedAt: "2026-12-01T12:00:00Z",
		steps: [{ id: "step-1", title: "Bob's version", text: "x" }] });
	await press("fioriGuideEditorPublish");
	const sWarn = await messageBox();
	check(/version 4/.test(sWarn) && /BOB/.test(sWarn), `Publish warns that someone published meanwhile (${sWarn.slice(0, 120)})`);
	await shot("3-newer-published");
	await pressInBox("Cancel");
	check(db["pub-tour"].steps[0].title === "Bob's version" && !!(await drafts())["pub-tour"], "Cancel keeps their version live and my draft");
	await publish();
	await messageBox();
	await pressInBox("Publish mine");
	if (await page.locator("#fioriGuideEditorPublishKey-inner").isVisible().catch(() => false)) {
		await page.fill("#fioriGuideEditorPublishKey-inner", KEY);
		await page.click("#fioriGuideEditorPublishKeyOk");
	}
	await page.waitForTimeout(2000);
	check(db["pub-tour"].steps[0].title === "My version" && db["pub-tour"].version === 5, `"Publish mine" publishes with a higher version than theirs (v${db["pub-tour"].version})`);
	check(!(await drafts())["pub-tour"] && (await status()) === "published", "Draft gone, status published");

	// 6. publishing again without changes does not warn
	await press("fioriGuideEditorPublish");
	await page.waitForTimeout(1500);
	check(!(await page.locator(".sapMMessageBox").isVisible().catch(() => false)), "Publishing the same version again does not warn");

	// 7. open a guide of another app
	await press("fioriGuideEditorOpenAny");
	await page.waitForSelector("#fioriGuideEditorOpenDialog-dialog", { timeout: 10000 });
	await page.waitForTimeout(500);
	const aRows = (await page.locator("#fioriGuideEditorOpenDialog-dialog .sapMLIB").allTextContents()).map((s) => s.trim());
	check(aRows.some((s) => /Guide in another app/.test(s)) && aRows.some((s) => /Orders of \{\{customer\}\} \(template\)/.test(s)),
		`Open any guide lists guides of other apps and templates (${aRows.length} rows)`);
	await shot("4-open-any");
	await page.locator("#fioriGuideEditorOpenDialog-dialog .sapMLIB", { hasText: "Guide in another app" }).click();
	await page.waitForTimeout(1500);
	check((await model("/tour/id")) === "gui-tour" && (await model("/selectedTourKey")) === "gui-tour" && (await status()) === "published",
		"The guide of the other app opens in the editor and is selected in the list");
	check((await model("/tour/steps/0/quality")) === "otherApp", "Its steps are marked as belonging to another app");

	// 8. a published template says guides made from it don't change
	await press("fioriGuideEditorOpenAny");
	await page.waitForSelector("#fioriGuideEditorOpenDialog-dialog", { timeout: 10000 });
	await page.waitForTimeout(500);
	await page.locator("#fioriGuideEditorOpenDialog-dialog .sapMLIB", { hasText: "(template)" }).click();
	await page.waitForTimeout(1500);
	check(/do not change/.test(await model("/status/text")), "A published template notes that guides made from it do not change");
	await shot("5-template");
} catch (e) {
	check(false, "Unexpected error: " + e.message);
	await page.screenshot({ path: `${SHOTS}/error.png` });
}

check(errors.length === 0, "No page errors" + (errors.length ? ": " + errors.join("; ") : ""));
await browser.close();
process.exit(failed ? 1 : 0);
