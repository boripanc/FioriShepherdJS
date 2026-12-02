// Tour templates: keys like {{customer}}, "Make key", "New guide from template", and templates
// never shown to users. Tour database mocked like the n8n API.
// Start the dev server first (npm run serve), then: node scripts/template-test.mjs
import { toggleEditor } from "./editor-menu.mjs";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const API = "https://n8n.mock/webhook/fiori-guide";
const BASE = (process.env.BASE_URL || "http://localhost:8080/test/flpSandbox.html") +
	"?fiori-guide-editor=true&toursApi=" + encodeURIComponent(API);
const SHOTS = "screenshots/template";
const KEY = "secret-key";
mkdirSync(SHOTS, { recursive: true });

// a template in the "data table": the customer is a key, the search text is still a plain value
const db = {
	"order-template": {
		id: "order-template",
		title: "Find orders of {{customer}}",
		intent: "SalesOrder-manage",
		autoStart: true,
		version: 1,
		template: true,
		templateFields: [{ key: "customer", label: "Customer name", default: "Acme" }],
		steps: [
			{ id: "step-1", title: "Orders of {{customer}}", text: "This guide shows the orders of {{customer}}." },
			{ id: "step-2", title: "Search", text: "The guide types the customer.", target: { controlId: "searchField" }, position: "bottom", fillValue: "{{customer}}" },
			{ id: "step-3", title: "Status", text: "The guide types a status.", target: { controlId: "searchField" }, position: "bottom", fillValue: "Open" }
		]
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
		db[body.tour.id] = body.tour;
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
const byId = (id, fn) => page.evaluate(([i, f]) => new Function("c", "return (" + f + ")(c)")(sap.ui.getCore().byId(i)), [id, fn.toString()]);
const drafts = () => page.evaluate(() => JSON.parse(localStorage.getItem("fiori.shepherd.guide.drafts") || "{}"));
const editorModel = (path) => page.evaluate((p) => sap.ui.getCore().byId("fioriGuideEditorTourTitle").getModel().getProperty(p), path);
const selectStep = (i) => page.evaluate((n) => {
	const oList = sap.ui.getCore().byId("fioriGuideEditorTourTitle").getParent().getItems().find((c) => c.isA && c.isA("sap.m.List"));
	const oItem = oList.getItems()[n];
	oList.setSelectedItem(oItem);
	oList.fireSelectionChange({ listItem: oItem });
}, i);
const visibleGuide = async () => (await page.locator(".shepherd-element:visible .shepherd-title").count())
	? (await page.locator(".shepherd-element:visible .shepherd-title").first().textContent()).trim() : "";

try {
	await page.goto(BASE + "#Shell-home");
	await page.evaluate(() => {
		localStorage.clear();
		localStorage.setItem("fiori.shepherd.guide.seen.salesorder-overview", "1");
	});
	await page.goto(BASE + "#SalesOrder-manage");
	await page.waitForSelector("#fioriShepherdGuideHeaderButton", { timeout: 60000 });
	await page.waitForSelector("[id$='--ordersTable']", { timeout: 30000 });
	await page.waitForTimeout(2500);

	// 1. users never get the template, even with autoStart
	check(!(await visibleGuide()), "The template (autoStart: true) does not start for users");
	await page.click("#fioriShepherdGuideHeaderButton");
	await page.waitForTimeout(800);
	const sMenu = await page.locator(".sapMPopover:visible, .sapMDialog:visible").allTextContents();
	check(!/Find orders of/.test(sMenu.join(" ")), "The template is not in the Guided Tour menu");
	await page.keyboard.press("Escape");
	await page.waitForTimeout(300);

	// 2. the editor shows it as a template with its key
	await toggleEditor(page);
	await page.waitForSelector("#fioriGuideEditor .sapMPage", { timeout: 20000 });
	await page.waitForTimeout(800);
	await page.evaluate(() => {
		const oSelect = sap.ui.getCore().byId("fioriGuideEditorTourTitle").getParent().getItems()
			.map((c) => c.getItems ? c.getItems()[0] : c).find((c) => c && c.isA && c.isA("sap.m.Select"));
		oSelect.setSelectedKey("order-template");
		oSelect.fireChange({ selectedItem: oSelect.getSelectedItem() });
	});
	await page.waitForTimeout(1200);
	const aItems = await page.evaluate(() => sap.ui.getCore().byId("fioriGuideEditorTourTitle").getModel().getProperty("/tours").map((t) => t.text));
	check(aItems.some((s) => s === "Find orders of {{customer}} (template)"), `Template listed as "(template)" in the editor (${aItems.join(" | ")})`);
	check(await byId("fioriGuideEditorTemplate", (c) => c.getSelected()), "Template checkbox is on");
	let aFields = await editorModel("/tour/templateFields");
	check(aFields.length === 1 && aFields[0].key === "customer" && aFields[0].default === "Acme", "Key panel lists {{customer}} with its example value");

	// 3. Make key: step 3 value "Open" becomes {{status}}
	await selectStep(2);
	await page.waitForTimeout(400);
	check(await byId("fioriGuideEditorMakeKey", (c) => c.getVisible() && !!c.getDomRef()), "Make key is offered for a plain value in a template");
	await page.evaluate(() => sap.ui.getCore().byId("fioriGuideEditorMakeKey").firePress());
	await page.waitForSelector("#fioriGuideEditorKeyName-inner", { timeout: 5000 });
	await page.fill("#fioriGuideEditorKeyName-inner", "Status");
	await shot("1-make-key");
	await page.click("#fioriGuideEditorKeyOk");
	await page.waitForTimeout(500);
	check((await editorModel("/tour/steps/2/value")) === "{{status}}", "The value became {{status}}");
	aFields = await editorModel("/tour/templateFields");
	check(aFields.map((f) => f.key + "=" + f.default).join(",") === "customer=Acme,status=Open", `Keys now customer and status, with the old value as example (${JSON.stringify(aFields)})`);
	check(!(await byId("fioriGuideEditorMakeKey", (c) => !!c.getDomRef() && c.getVisible())), "Make key is hidden once the value is a key");
	await shot("2-template-keys");

	// 4. publish the template
	await page.evaluate(() => sap.ui.getCore().byId("fioriGuideEditorPublish").firePress());
	await page.waitForSelector("#fioriGuideEditorPublishKey-inner", { timeout: 10000 });
	await page.fill("#fioriGuideEditorPublishKey-inner", KEY);
	await page.click("#fioriGuideEditorPublishKeyOk");
	await page.waitForTimeout(2000);
	const oTpl = db["order-template"];
	check(oTpl.template === true && oTpl.steps[2].fillValue === "{{status}}" && oTpl.templateFields.length === 2
		&& oTpl.templateFields[0].label === "Customer name", "Template saved in the database with both keys and the label kept");

	// 5. New guide from template
	await page.evaluate(() => sap.ui.getCore().byId("fioriGuideEditorFromTemplate").firePress());
	await page.waitForSelector("#fioriGuideEditorTemplateDialog", { timeout: 10000 });
	await page.waitForTimeout(800);
	check(await page.locator("#fioriGuideEditorTemplateValue-customer-inner").inputValue() === "Acme", "Values start with the example values");
	await page.fill("#fioriGuideEditorTemplateValue-customer-inner", "");
	await page.fill("#fioriGuideEditorTemplateValue-status-inner", "In Process");
	await page.click("#fioriGuideEditorTemplateCreate");
	await page.waitForTimeout(300);
	check(await page.locator("#fioriGuideEditorTemplateDialog").isVisible(), "An empty value keeps the dialog open");
	await page.fill("#fioriGuideEditorTemplateValue-customer-inner", "Blue Sky Ltd");
	await shot("3-from-template");
	await page.click("#fioriGuideEditorTemplateCreate");
	await page.waitForTimeout(800);
	check((await editorModel("/tour/title")) === "Find orders of Blue Sky Ltd", "New guide title has the value filled in");
	check((await editorModel("/tour/steps/1/value")) === "Blue Sky Ltd" && (await editorModel("/tour/steps/2/value")) === "In Process", "Step values filled in");
	check((await editorModel("/tour/steps/0/text")) === "This guide shows the orders of Blue Sky Ltd.", "Step text filled in");
	check(!(await editorModel("/tour/template")) && (await editorModel("/tour/id")) === "", "The new guide is not a template and has no id yet");
	await shot("4-new-guide");

	// 6. save it as a draft: own id, template untouched
	await page.evaluate(() => sap.ui.getCore().byId("fioriGuideEditorSave").firePress());
	await page.waitForTimeout(1500);
	const d = await drafts();
	const oNew = Object.values(d).find((t) => t.fromTemplate === "order-template");
	check(!!oNew && oNew.id !== "order-template" && !oNew.template && !oNew.templateFields, `Saved as its own guide (${oNew && oNew.id}) without template fields`);
	check(!!oNew && oNew.steps[1].fillValue === "Blue Sky Ltd" && oNew.steps[2].fillValue === "In Process", "Saved guide has the values");
	check(db["order-template"].template === true && !d["order-template"], "Template itself unchanged");

	// 7. a second guide with the same title gets another id
	await page.evaluate(() => sap.ui.getCore().byId("fioriGuideEditorFromTemplate").firePress());
	await page.waitForSelector("#fioriGuideEditorTemplateDialog", { timeout: 10000 });
	await page.waitForTimeout(800);
	await page.fill("#fioriGuideEditorTemplateValue-customer-inner", "Blue Sky Ltd");
	await page.click("#fioriGuideEditorTemplateCreate");
	await page.waitForTimeout(800);
	await page.evaluate(() => sap.ui.getCore().byId("fioriGuideEditorSave").firePress());
	await page.waitForTimeout(1500);
	const aFromTpl = Object.values(await drafts()).filter((t) => t.fromTemplate === "order-template");
	check(aFromTpl.length === 2 && aFromTpl[0].id !== aFromTpl[1].id, `Two guides from the template with the same title keep separate ids (${aFromTpl.map((t) => t.id).join(", ")})`);

	// 8. the new guide runs for users; the guide fills the value
	await toggleEditor(page);
	await page.evaluate((id) => sap.ui.getCore().getEventBus().publish("fiori.shepherd.guide", "start", { tourId: id }), oNew.id);
	await page.waitForSelector(".shepherd-element:visible", { timeout: 10000 });
	check((await visibleGuide()) === "Orders of Blue Sky Ltd", "The new guide runs with the filled-in title");
	await page.click(".shepherd-element:visible .shepherd-button:not(.shepherd-button-secondary)");
	await page.waitForTimeout(2500);
	const sSearch = await page.evaluate(() => document.querySelector("[id$='--searchField'] input").value);
	check(sSearch === "Blue Sky Ltd", `The guide typed the filled-in value (${sSearch})`);
	await shot("5-runs");

	// 9. the example template in examples/ imports and makes a guide
	await page.keyboard.press("Escape"); // ends the running guide
	await page.waitForTimeout(800);
	await toggleEditor(page);
	await page.waitForSelector("#fioriGuideEditor .sapMPage", { timeout: 20000 });
	await page.evaluate(() => sap.ui.getCore().byId("fioriGuideEditorImport").firePress());
	await page.waitForSelector("#fioriGuideEditorImportDialog", { timeout: 10000 });
	await page.waitForTimeout(300);
	const sExample = readFileSync(new URL("../examples/sales-order-template.json", import.meta.url), "utf8");
	await page.evaluate((t) => sap.ui.getCore().byId("fioriGuideEditorImportDialog").getModel().setProperty("/publish", false), null);
	await page.fill("#fioriGuideEditorImportText textarea", sExample);
	await page.waitForTimeout(400);
	await page.click("#fioriGuideEditorImportOk");
	await page.waitForTimeout(1500);
	check((await drafts())["sales-order-template"]?.template === true, "The example template imports as a template");
	await page.evaluate(() => sap.ui.getCore().byId("fioriGuideEditorFromTemplate").firePress());
	await page.waitForSelector("#fioriGuideEditorTemplateDialog", { timeout: 10000 });
	await page.waitForTimeout(500);
	await page.evaluate(() => {
		const oSelect = sap.ui.getCore().byId("fioriGuideEditorTemplateSelect");
		oSelect.setSelectedKey("sales-order-template");
		oSelect.fireChange({ selectedItem: oSelect.getSelectedItem() });
	});
	await page.waitForTimeout(800);
	const iKeys = await page.locator("[id^='fioriGuideEditorTemplateValue-'][id$='-inner']").count();
	check(iKeys === 9, `The example template asks for 9 values (${iKeys})`);
	await page.fill("#fioriGuideEditorTemplateValue-customer_name-inner", "Siam Trading Co.");
	await page.fill("#fioriGuideEditorTemplateValue-customer-inner", "17100042");
	await page.fill("#fioriGuideEditorTemplateValue-material-inner", "MAT-77");
	await shot("6-example-template");
	await page.click("#fioriGuideEditorTemplateCreate");
	await page.waitForTimeout(800);
	const aValues = await editorModel("/tour/steps");
	check((await editorModel("/tour/title")) === "Create a sales order for Siam Trading Co."
		&& aValues.some((st) => st.value === "17100042") && aValues.some((st) => st.value === "MAT-77") && aValues.some((st) => st.value === "OR")
		&& !JSON.stringify(aValues).includes("{{"), "Guide from the example template has every key filled in");
} catch (e) {
	check(false, "Unexpected error: " + e.message);
	await page.screenshot({ path: `${SHOTS}/error.png` });
}

check(errors.length === 0, "No page errors" + (errors.length ? ": " + errors.join("; ") : ""));
await browser.close();
process.exit(failed ? 1 : 0);
