// Importing tour JSON in the editor (exported index.json, single tour files, pasted JSON),
// as drafts and into the tour database (mocked n8n API).
// Start the dev server first (npm run serve), then: node scripts/import-test.mjs
import { toggleEditor } from "./editor-menu.mjs";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const API = "https://n8n.mock/webhook/fiori-guide";
const BASE = (process.env.BASE_URL || "http://localhost:8080/test/flpSandbox.html") +
	"?fiori-guide-editor=true&toursApi=" + encodeURIComponent(API);
const SHOTS = "screenshots/import";
const KEY = "secret-key";
mkdirSync(SHOTS, { recursive: true });

// in-memory "data table", same shape as the n8n workflows return
const db = {
	"db-tour": {
		id: "db-tour",
		title: { en: "Tour from the database" },
		intent: "SalesOrder-manage",
		autoStart: false,
		version: 3,
		steps: [{ title: "Hello from n8n", text: "This step was loaded from the tour database." }]
	}
};
let apiDown = false;
const calls = [];

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 });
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
	if (apiDown) {
		return json(500, { message: "down" });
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
		db[body.tour.id] = body.tour;
		return json(200, { ok: true, id: body.tour.id, version: body.tour.version });
	}
	if (path === "/delete") {
		delete db[body.id];
		return json(200, { ok: true, id: body.id });
	}
	return json(404, { ok: false });
});

const page = await context.newPage();
const errors = [];
// the sandbox's enterprise search lib is not installed locally; unrelated to tours
page.on("pageerror", (e) => { if (!/sap\/esh\//.test(e.message)) errors.push(e.message); });

let failed = false;
function check(cond, msg) {
	console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`);
	if (!cond) failed = true;
}
const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const tourOptions = async () => {
	await page.click("#fioriGuideEditor .sapMSlt");
	await page.waitForTimeout(300);
	const texts = await page.locator(".sapMSelectList li").allTextContents();
	await page.keyboard.press("Escape");
	await page.waitForTimeout(200);
	return texts.map((s) => s.trim());
};


const salesOrderFile = readFileSync(new URL("../webapp/test/tours/sales-order-gui.json", import.meta.url), "utf8");
const drafts = () => page.evaluate(() => JSON.parse(localStorage.getItem("fiori.shepherd.guide.drafts") || "{}"));
const foundTitles = () => page.evaluate(() => sap.ui.getCore().byId("fioriGuideEditorImportDialog").getModel().getProperty("/tours").map((t) => t.title + (t.replaces ? " [replaces]" : "")));
const problems = () => page.evaluate(() => sap.ui.getCore().byId("fioriGuideEditorImportDialog").getModel().getProperty("/problems"));
const openImport = async () => {
	await page.evaluate(() => sap.ui.getCore().byId("fioriGuideEditorImport").firePress());
	await page.waitForSelector("#fioriGuideEditorImportDialog", { timeout: 10000 });
	await page.waitForTimeout(300);
};
const setPublish = (b) => page.evaluate((v) => sap.ui.getCore().byId("fioriGuideEditorImportDialog").getModel().setProperty("/publish", v), b);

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

	// 1. single tour file without id/title, as drafts
	await openImport();
	check(await page.locator("#fioriGuideEditorImportPublish").isVisible(), "Publish option is offered when the tour database is configured");
	await page.setInputFiles("#fioriGuideEditorImportFile", { name: "sales-order-gui.json", mimeType: "application/json", buffer: Buffer.from(salesOrderFile) });
	await page.waitForTimeout(500);
	let found = await foundTitles();
	check(found.length === 1 && found[0] === "Sales order gui [replaces]", `A single tour file is found, named after the file, and marked as replacing the sandbox tour with that id (${found.join(" | ")})`);
	await shot("1-dialog-file");
	await setPublish(false);
	await page.click("#fioriGuideEditorImportOk");
	await page.waitForTimeout(1500);
	let d = await drafts();
	check(!!d["sales-order-gui"] && d["sales-order-gui"].steps.length === JSON.parse(salesOrderFile).steps.length && d["sales-order-gui"].intent === "SalesOrder-manage",
		"Imported as a draft with all its steps, in the app the editor is in");
	const sSelected = await page.evaluate(() => sap.ui.getCore().byId("fioriGuideEditorTourTitle").getValue());
	check(sSelected === "Sales order gui", `The editor opens the imported tour (${sSelected})`);
	check(!db["sales-order-gui"], "Nothing went to the database without the publish option");
	await shot("2-imported-draft");

	// 2. exported catalog: inline tours + a url entry whose file is missing, then with the file
	const catalog = { tours: [
		{ id: "db-tour", title: { en: "Tour from the database" }, intent: "SalesOrder-manage", version: 4, source: "db", updatedBy: "X",
			steps: [{ title: "Replaced", text: "Imported over the database tour." }] },
		{ id: "imp-gui", title: { en: "GUI tour" }, intent: "Shell-startGUI", version: 2, url: "sales-order-gui.json" }
	] };
	await openImport();
	await page.setInputFiles("#fioriGuideEditorImportFile", { name: "index.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(catalog)) });
	await page.waitForTimeout(500);
	found = await foundTitles();
	check(found.length === 1 && found[0] === "Tour from the database [replaces]", `Catalog tour with steps found and marked as replacing (${found.join(" | ")})`);
	check(/imp-gui.*sales-order-gui\.json/.test(await problems()), "A catalog entry whose file was not chosen is reported");
	await page.setInputFiles("#fioriGuideEditorImportFile", [
		{ name: "index.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(catalog)) },
		{ name: "sales-order-gui.json", mimeType: "application/json", buffer: Buffer.from(salesOrderFile) }
	]);
	await page.waitForTimeout(500);
	found = await foundTitles();
	check(found.length === 2 && found.includes("GUI tour") && !(await problems()), `With the tour file chosen too, the url entry gets its steps (${found.join(" | ")})`);
	await shot("3-dialog-catalog");

	// 3. publish to the database
	await setPublish(true);
	await page.click("#fioriGuideEditorImportOk");
	await page.waitForSelector("#fioriGuideEditorPublishKey-inner", { timeout: 10000 });
	await page.fill("#fioriGuideEditorPublishKey-inner", KEY);
	await page.click("#fioriGuideEditorPublishKeyOk");
	await page.waitForTimeout(2000);
	check(db["db-tour"].steps[0].title === "Replaced" && !("source" in db["db-tour"]) && !("updatedBy" in db["db-tour"]), "Imported tour replaced the database tour, without database bookkeeping fields");
	check(!!db["imp-gui"] && db["imp-gui"].steps.length > 5 && db["imp-gui"].intent === "Shell-startGUI" && !("url" in db["imp-gui"]), "Catalog entry + its file were published as one tour");
	d = await drafts();
	check(!d["db-tour"] && !d["imp-gui"] && !!d["sales-order-gui"], "Published tours leave no drafts; the earlier draft stays");
	await shot("4-published");

	// 4. pasted JSON: invalid, then valid
	await openImport();
	await page.fill("#fioriGuideEditorImportText textarea", "{ not json");
	await page.waitForTimeout(300);
	check(/not valid JSON/.test(await problems()) && (await foundTitles()).length === 0, "Invalid pasted JSON is reported");
	check(await page.evaluate(() => !sap.ui.getCore().byId("fioriGuideEditorImportOk").getEnabled()), "Import is disabled while no tour is found");
	await page.fill("#fioriGuideEditorImportText textarea", JSON.stringify({ id: "pasted", title: "Pasted tour", steps: [{ title: "Hi", text: "x" }] }));
	await page.waitForTimeout(300);
	found = await foundTitles();
	check(found.length === 1 && found[0] === "Pasted tour", "Valid pasted JSON is found");
	await setPublish(false);
	await page.click("#fioriGuideEditorImportOk");
	await page.waitForTimeout(1500);
	d = await drafts();
	check(!!d.pasted && d.pasted.intent === "SalesOrder-manage", "Pasted tour saved as a draft");

	// 5. imported tour plays
	await toggleEditor(page);
	await page.evaluate(() => sap.ui.getCore().getEventBus().publish("fiori.shepherd.guide", "start", { tourId: "pasted" }));
	await page.waitForSelector(".shepherd-element:visible", { timeout: 10000 });
	const sTitle = (await page.locator(".shepherd-element:visible .shepherd-title").textContent()).trim();
	check(sTitle === "Hi", `The imported tour runs (${sTitle})`);
} catch (e) {
	check(false, "Unexpected error: " + e.message);
	await page.screenshot({ path: `${SHOTS}/error.png` });
}

check(errors.length === 0, "No page errors" + (errors.length ? ": " + errors.join("; ") : ""));
await browser.close();
process.exit(failed ? 1 : 0);
