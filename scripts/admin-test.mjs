// Guide manager (manager/, a separate web app) against a mocked tour database API.
// Build it first (npm run build:manager), then: node scripts/admin-test.mjs
// The test starts the built server (manager/dist/server.mjs, what npm start runs) on its own port.
import { createRequire } from "node:module";
import { mkdirSync, existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const API = "https://n8n.mock/webhook/fiori-guide";
// a deployed index.json on another server (the SAP system), which allows CORS
const SAP_TOURS = "https://sap.mock/sap/bc/ui5_ui5/sap/zfiori_guide/tours/";
const DIST = "manager/dist";
const PORT = Number(process.env.MANAGER_PORT || 8091);
if (!existsSync(join(DIST, "index.html"))) {
	console.error("manager/dist is missing: run npm run build:manager first");
	process.exit(1);
}
// the manager's own server (npm start), on its own port like a separate web server
const server = spawn(process.execPath, [join(DIST, "server.mjs")], { env: Object.assign({}, process.env, { PORT: String(PORT) }), stdio: "ignore" });
for (let i = 0; i < 50; i++) {
	try {
		if ((await fetch(`http://localhost:${PORT}/health`)).ok) break;
	} catch (e) { /* not up yet */ }
	await new Promise((r) => setTimeout(r, 200));
}
const BASE = `http://localhost:${PORT}/index.html?toursApi=` + encodeURIComponent(API) + "&toursUrl=" + encodeURIComponent(SAP_TOURS);
const SHOTS = "screenshots/admin";
const KEY = "secret-key";
mkdirSync(SHOTS, { recursive: true });

const now = new Date("2026-12-01T10:00:00Z").toISOString();
// in-memory "data table", same shape as the n8n workflows return
const db = {
	"order-guide": {
		id: "order-guide", title: "Create an order", intent: "SalesOrder-manage", autoStart: false, version: 2,
		steps: [
			{ id: "s1", title: "Welcome", text: "This guide shows how to create an order." },
			{ id: "s2", title: "Press Create", text: "Click Create.", target: { controlId: "btnCreate" }, advanceOn: "click" },
			{ id: "s3", title: "Customer", text: "Type the customer.", target: { controlId: "inpCustomer" }, expectValue: "1000", advanceOn: "enter" }
		]
	},
	"va01-template": {
		id: "va01-template", title: "Sales order {{order_type}}", intent: "Shell-startGUI", autoStart: false, version: 1, template: true,
		templateFields: [{ key: "order_type", label: "Order type", default: "OR" }, { key: "sales_org", label: "Sales organization", default: "1710" }],
		start: "#Shell-startGUI?sap-ui2-tcode=VA01",
		steps: [
			{ title: "Order type", text: "The guide types {{order_type}}.", target: { frame: true, selector: "#auart" }, fillValue: "{{order_type}}" },
			{ title: "Sales org", text: "Type {{sales_org}}.", target: { frame: true, selector: "#vkorg" }, expectValue: "{{sales_org}}", advanceOn: "enter" }
		]
	},
	// a guide with a condition, sub flows and "after this step" jumps (shown as a diagram)
	"rush-guide": {
		id: "rush-guide", title: "Order with rush path", intent: "SalesOrder-manage", autoStart: false, version: 1,
		steps: [
			{ id: "s1", title: "Welcome", text: "Let us create an order." },
			{ id: "s2", title: "Order type", text: "Type the order type.", target: { controlId: "inpType" }, expectValue: ["OR", "RUSH"], advanceOn: "enter",
				branches: [{ when: { field: { controlId: "inpType" }, value: "RUSH" }, goTo: "5" }] },
			{ id: "s3", title: "Customer", text: "Type the customer.", target: { controlId: "inpCustomer" },
				branches: [{ when: { click: { controlId: "btnCredit" } }, play: "order-guide", then: "same" }] },
			{ id: "s4", title: "Save", text: "Save the order.", target: { controlId: "btnSave" }, advanceOn: "click", next: "end" },
			{ title: "Rush delivery", text: "Rush orders need a delivery date.", showIf: { step: "s2", value: "RUSH" }, next: "s4" }
		]
	}
};
const calls = [];
const saves = [];

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
await context.route(SAP_TOURS + "**", async (route) => {
	const sFile = new URL(route.request().url()).pathname.split("/").pop();
	try {
		const body = await readFile(join("webapp/test/tours", sFile));
		return route.fulfill({ status: 200, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }, body });
	} catch (e) {
		return route.fulfill({ status: 404, headers: { "Access-Control-Allow-Origin": "*" } });
	}
});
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
		return json(200, { tours: Object.values(db).map((t) => { const e = Object.assign({}, t, { updatedAt: now, updatedBy: "BIERE" }); delete e.steps; return e; }) });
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
		saves.push(body);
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
page.on("pageerror", (e) => errors.push(e.message));

let failed = false;
function check(cond, msg) {
	console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`);
	if (!cond) failed = true;
}
const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const rowTexts = async () => (await page.locator("#gmList .sapMObjLItem").allInnerTexts()).map((s) => s.replace(/\s+/g, " ").trim());
const row = (title) => page.locator("#gmList .sapMObjLItem", { hasText: title }).first();
const drafts = () => page.evaluate(() => JSON.parse(localStorage.getItem("fiori.shepherd.guide.drafts") || "{}"));
const fill = async (sel, value) => { await page.fill(sel, value); await page.press(sel, "Tab"); await page.waitForTimeout(200); };
const stepItems = () => page.locator("#gmSteps .sapMCLI");
const stepTitles = async () => (await page.locator("#gmSteps .gmStepTitle").allInnerTexts()).map((s) => s.trim());

try {
	await page.goto(BASE);
	await page.evaluate(() => {
		localStorage.clear();
		localStorage.setItem("fiori.guide.manager.flowView", "list"); // steps 1-12 use the list view
		// a draft made with the editor in the Launchpad (same server, same browser)
		localStorage.setItem("fiori.shepherd.guide.drafts", JSON.stringify({
			"my-draft": { id: "my-draft", title: "Draft from the editor", intent: "Shell-home", version: 1, steps: [{ title: "Hi", text: "Draft step" }] }
		}));
	});
	await page.goto(BASE);
	await page.waitForSelector("#gmList .sapMObjLItem", { timeout: 60000 });
	await page.waitForTimeout(800);

	// 1. one list with database guides, templates, deployed files and drafts, each with its status
	let rows = await rowTexts();
	const has = (title, status) => rows.some((r) => r.includes(title) && r.includes(status));
	check(has("Create an order", "Published"), "Database guide is listed as Published");
	check(has("Sales order {{order_type}}", "Template"), "Template is listed and marked as Template");
	check(has("Draft from the editor", "Draft"), "Draft made with the editor in the Launchpad shows as Draft");
	check(rows.some((r) => r.includes("Deployed with the plugin")), "Guides from the deployed index.json are listed too");
	await shot("1-list");

	await page.click("#gmFilter >> text=Templates");
	await page.waitForTimeout(300);
	rows = await rowTexts();
	check(rows.length === 1 && rows[0].includes("{{order_type}}"), `Templates filter shows only templates (${rows.length})`);
	await page.click("#gmFilter >> text=All");
	await page.waitForTimeout(300);

	// 2. open a published guide: its flow
	await row("Create an order").click();
	await page.waitForSelector("#gmSteps .sapMCLI", { timeout: 10000 });
	await page.waitForTimeout(300);
	check((await stepItems().count()) === 3, "Flow shows the 3 steps");
	const does = (await page.locator("#gmSteps .gmStepDoes").allInnerTexts()).map((s) => s.trim());
	check(does[1] === "User clicks the element" && does[2] === 'User types "1000" and presses Enter',
		`Each step says how it goes on (${does.join(" | ")})`);
	check((await page.locator("#gmStatus").innerText()).includes("Published"), "Status is Published");

	// 3. change the flow: move step 3 up, change what step 2 does
	await stepItems().nth(2).click();
	await page.waitForTimeout(200);
	await shot("2-flow");
	await page.click("#gmStepUp");
	await page.waitForTimeout(300);
	check(JSON.stringify(await stepTitles()) === JSON.stringify(["Welcome", "Customer", "Press Create"]), `Move up reorders the steps (${await stepTitles()})`);
	check(await page.locator("#gmDirty").isVisible(), "Unsaved changes are flagged");

	await stepItems().nth(2).click(); // "Press Create"
	await page.waitForTimeout(200);
	await page.click("#gmStepDoer >> text=The guide");
	await page.waitForTimeout(300);
	await fill("#gmStepTitle-inner", "The guide presses Create");
	let tour = await page.evaluate(() => window.fioriGuideManager._oModel.getProperty("/tour"));
	check(tour.steps[2].autoClick === true && !tour.steps[2].advanceOn, "Who does the step = guide turns a click step into an auto click");
	check((await page.locator("#gmStepContinues").innerText()).includes("Guide clicks the element"), "The step form says how the step goes on");

	await stepItems().nth(1).click(); // "Customer"
	await page.waitForTimeout(200);
	await fill("#gmStepAutoNext-inner", "4");
	tour = await page.evaluate(() => window.fioriGuideManager._oModel.getProperty("/tour"));
	check(tour.steps[1].expectValue === "1000" && tour.steps[1].autoNext === 4, "Auto next seconds are stored on the step");

	// 4. save = draft in this browser, version raised once
	await page.click("#gmSave");
	await page.waitForTimeout(600);
	let d = await drafts();
	check(d["order-guide"] && d["order-guide"].version === 3, `Save keeps a draft in this browser with version 3 (${d["order-guide"] && d["order-guide"].version})`);
	check((await page.locator("#gmStatus").innerText()).includes("Changed, not published"), "Status: Changed, not published");
	check(await row("Create an order").innerText().then((s) => s.includes("Changed, not published")), "List shows the changed status too");
	await shot("3-changed");

	// 5. publish: key once, the database gets the new order, the draft goes away
	await page.click("#gmPublish");
	await page.waitForSelector("#gmPublishKey-inner", { timeout: 10000 });
	await page.fill("#gmPublishKey-inner", KEY);
	await page.click("#gmPublishKeyOk");
	await page.waitForTimeout(1000);
	check(db["order-guide"].version === 3 && db["order-guide"].steps[1].title === "Customer" && db["order-guide"].steps[2].autoClick === true,
		`Publish saves the new flow in the database (v${db["order-guide"].version})`);
	check(!(await drafts())["order-guide"], "Publish drops the local draft");
	check((await page.locator("#gmStatus").innerText()).includes("Published"), "Status back to Published");
	check(!("source" in db["order-guide"]) && !("updatedAt" in db["order-guide"]), "Stored guide carries no list-only fields");

	// 6. someone publishes meanwhile: Publish asks before overwriting
	await page.click("#gmTabSettings");
	await page.waitForTimeout(200);
	await fill("#gmTourTitle-inner", "Create a sales order");
	db["order-guide"] = Object.assign({}, db["order-guide"], { version: 5 });
	await page.click("#gmPublish");
	await page.waitForSelector(".sapMMessageBoxWarning", { timeout: 10000 });
	check((await page.locator(".sapMMessageBoxWarning").innerText()).includes("version 5"), "A newer published version asks before publishing over it");
	await page.click(".sapMMessageBoxWarning button:has-text('Publish mine')");
	await page.waitForTimeout(1000);
	check(db["order-guide"].version === 6 && db["order-guide"].title === "Create a sales order", `Publish mine goes above the live version (v${db["order-guide"].version})`);

	// 7. template: keys tab and New guide from template
	await row("Sales order {{order_type}}").click();
	await page.waitForTimeout(800);
	await page.click("#gmTabKeys");
	await page.waitForTimeout(300);
	const keyCells = (await page.locator("#gmKeys .gmMono").allInnerTexts()).map((s) => s.trim());
	check(JSON.stringify(keyCells) === JSON.stringify(["{{order_type}}", "{{sales_org}}"]), `Template keys tab lists the keys (${keyCells})`);
	await shot("4-template-keys");
	await page.click("#gmKeysMakeGuide");
	await page.waitForSelector("#gmFtDialog", { timeout: 10000 });
	const inputs = page.locator("#gmFtFields input");
	check((await inputs.count()) === 2, "From template asks for each key");
	await inputs.nth(0).fill("ZOR");
	await inputs.nth(1).fill("2000");
	await page.fill("#gmFtTitle-inner", "Rush order in 2000");
	await shot("5-from-template");
	await page.click("#gmFtCreate");
	await page.waitForTimeout(600);
	tour = await page.evaluate(() => window.fioriGuideManager._oModel.getProperty("/tour"));
	check(tour.steps[0].fillValue === "ZOR" && tour.steps[1].expectValue === "2000" && tour.fromTemplate === "va01-template" && !tour.template,
		"New guide has the values in place of the keys and remembers its template");
	await page.click("#gmSave");
	await page.waitForTimeout(600);
	d = await drafts();
	check(!!d["rush-order-in-2000"], `Saved from-template guide gets an id from its title (${Object.keys(d)})`);
	check((await page.locator("#gmStatus").innerText()).includes("Draft"), "New guide is a draft until published");

	// 8. new guide from scratch: message steps, JSON tab
	await page.click("#gmNew");
	await page.waitForTimeout(400);
	await fill("#gmTourTitle-inner", "Welcome tour");
	await page.click("#gmTabFlow");
	await page.click("#gmAddStep");
	await page.waitForTimeout(300);
	await fill("#gmStepTitle-inner", "Hello");
	await page.click("#gmAddStep");
	await page.waitForTimeout(300);
	await fill("#gmStepTitle-inner", "Search here");
	await fill("#gmStepTarget-inner", "{\"controlId\": \"searchField\"");
	check(await page.locator("#gmStepTarget").evaluate((el) => el.classList.contains("sapMInputBaseErrorState") || !!el.querySelector(".sapMInputBaseContentWrapperError")),
		"Broken target JSON is flagged");
	await fill("#gmStepTarget-inner", "{\"controlId\": \"searchField\"}");
	tour = await page.evaluate(() => window.fioriGuideManager._oModel.getProperty("/tour"));
	check(tour.steps[1].target && tour.steps[1].target.controlId === "searchField", "Fixed target JSON is stored");
	await page.click("#gmTabJson");
	await page.waitForTimeout(300);
	const sJson = await page.inputValue("#gmJson-inner");
	check(sJson.includes("\"Search here\""), "JSON tab shows the guide");
	await page.fill("#gmJson-inner", sJson.replace("\"Hello\"", "\"Hello from JSON\""));
	await page.click("#gmJsonApply");
	await page.waitForTimeout(300);
	await page.click("#gmTabFlow");
	check((await stepTitles())[0] === "Hello from JSON", "Apply JSON updates the flow");
	await page.click("#gmPublish");
	await page.waitForTimeout(1200);
	check(!!db["welcome-tour"] && db["welcome-tour"].steps.length === 2 && db["welcome-tour"].version === 1, "New guide published straight away (saved, then published)");
	await shot("6-new-guide");

	// 9. unpublish
	await page.click("#gmUnpublish");
	await page.waitForSelector(".sapMMessageBox", { timeout: 10000 });
	await page.click(".sapMMessageBox button:has-text('OK')");
	await page.waitForTimeout(1000);
	check(!db["welcome-tour"], "Unpublish removes the guide from the database");

	// 10. discard draft goes back to the published version; delete draft
	await row("Draft from the editor").click();
	await page.waitForTimeout(500);
	await page.click("#gmDeleteDraft");
	await page.click(".sapMMessageBox button:has-text('OK')");
	await page.waitForTimeout(600);
	check(!(await drafts())["my-draft"] && !(await rowTexts()).some((r) => r.includes("Draft from the editor")), "Delete draft removes a never-published draft");

	// 11. import pasted JSON as drafts
	await page.click("#gmImport").catch(async () => {
		await page.click("#gmMaster .sapMOTBOverflowButton, #gmMaster button[id*='overflowButton']");
		await page.click("#gmImport");
	});
	await page.waitForSelector("#gmImportDialog", { timeout: 10000 });
	await page.fill("#gmImportText-inner", JSON.stringify({ tours: [{ id: "imported", title: "Imported guide", intent: "Shell-home", steps: [{ title: "One" }] }] }));
	await page.click("#gmImportMode .sapMRb:has-text('drafts')");
	await page.click("#gmImportGo");
	await page.waitForTimeout(800);
	check(!!(await drafts()).imported && (await rowTexts()).some((r) => r.includes("Imported guide") && r.includes("Draft")), "Import saves pasted guides as drafts");

	// 12. leaving with unsaved changes asks first
	await row("Imported guide").click();
	await page.waitForTimeout(500);
	await page.click("#gmTabSettings");
	await fill("#gmTourTitle-inner", "Imported guide changed");
	await row("Create a sales order").click();
	await page.waitForSelector(".sapMMessageBox", { timeout: 5000 });
	check(true, "Switching guides with unsaved changes asks first");
	await page.click(".sapMMessageBox button:has-text('Cancel')");
	await page.waitForTimeout(300);
	check((await page.inputValue("#gmTourTitle-inner")) === "Imported guide changed", "Cancel keeps the unsaved changes");

	await page.click(".sapMMessageBox button:has-text('Cancel')").catch(() => {});

	// 13. flow diagram: conditions, sub flows and jumps; edit a condition and add sub flows
	await page.click("#gmTabFlow");
	await page.evaluate(() => window.fioriGuideManager._oModel.setProperty("/cur/dirty", false));
	await row("Order with rush path").click();
	await page.waitForTimeout(800);
	await page.click("#gmFlowView [title='Diagram']");
	await page.waitForSelector("#gmDiagram .gmDgNode", { timeout: 10000 });
	check((await page.locator("#gmDiagram .gmDgNode").count()) === 5, "Diagram shows a box for each step");
	check((await page.locator("#gmDiagram .gmDgBranch").count()) === 2, "Diagram shows the 2 sub flows next to their steps");
	check((await page.locator("#gmDiagram .gmDgSkip").count()) === 1 && (await page.locator("#gmDiagram .gmDgCond").first().textContent()).includes("step 2 is RUSH"),
		`Diagram shows the step condition (${await page.locator("#gmDiagram .gmDgCond").first().textContent()})`);
	check((await page.locator("#gmDiagram .gmDgNext").count()) === 2 && (await page.locator("#gmDiagram .gmDgGoTo").count()) === 1,
		"Diagram draws the after-this-step jumps and the go-to-step sub flow");
	const branchTexts = (await page.locator("#gmDiagram .gmDgBranch").allTextContents()).join(" | ");
	check(branchTexts.includes("Goes to step 5") && branchTexts.includes("Plays guide: Create a sales order") && branchTexts.includes("then shows this step again"),
		`Sub flow boxes say what they do (${branchTexts.replace(/\s+/g, " ")})`);
	await shot("7-diagram");

	const choose = async (id, text) => {
		await page.click(`#${id}`);
		await page.waitForTimeout(250);
		await page.locator(".sapMSelectList li:visible", { hasText: text }).first().click();
		await page.waitForTimeout(300);
	};
	const stepNow = (i) => page.evaluate((n) => window.fioriGuideManager._oModel.getProperty("/tour/steps")[n], i);

	await page.locator("#gmDiagram .gmDgNode[data-step='2']").click();
	await page.waitForTimeout(300);
	check((await page.evaluate(() => window.fioriGuideManager._oModel.getProperty("/sel"))) === 2, "Clicking a box selects the step");
	check((await page.locator("#gmBranchPlay").innerText()).includes("Create a sales order") && (await page.locator("#gmBranchThen").innerText()).includes("this step again"),
		"Step form shows the sub flow of the step");

	// condition on "Save": only when an element is on the screen
	await page.locator("#gmDiagram .gmDgNode[data-step='3']").click();
	await page.waitForTimeout(300);
	await choose("gmCondKind", "Only when an element is on the screen");
	await page.click("#gmCondSame");
	await page.waitForTimeout(300);
	let st = await stepNow(3);
	check(JSON.stringify(st.showIf) === JSON.stringify({ element: { controlId: "btnSave" } }), `Condition is set from the form (${JSON.stringify(st.showIf)})`);
	check(st.next === "end", "Other flow fields of the step are kept");
	await choose("gmCondKind", "Only when a field or element on the screen");
	await fill("#gmCondTarget-inner", "{\"controlId\": \"inpAmount\"}");
	await choose("gmCondNot", "is NOT one of these");
	await fill("#gmCondValue-inner", "0, 0.00");
	st = await stepNow(3);
	check(JSON.stringify(st.showIf) === JSON.stringify({ field: { controlId: "inpAmount" }, value: ["0", "0.00"], not: true }),
		`Field condition with values (${JSON.stringify(st.showIf)})`);
	check((await page.locator("#gmDiagram .gmDgCond").count()) === 2, "Diagram shows the new condition");
	await shot("8-condition");

	// sub flows on "Welcome": one with the form, a second one as JSON
	await page.locator("#gmDiagram .gmDgNode[data-step='0']").click();
	await page.waitForTimeout(300);
	await page.click("#gmBranchAdd");
	await page.waitForTimeout(300);
	await fill("#gmBranchTarget-inner", "{\"controlId\": \"btnHelp\"}");
	await choose("gmBranchPlay", "Create a sales order");
	st = await stepNow(0);
	check(JSON.stringify(st.branches) === JSON.stringify([{ when: { click: { controlId: "btnHelp" } }, play: "order-guide" }]),
		`Add a sub flow: click plays another guide (${JSON.stringify(st.branches)})`);
	await choose("gmBranchAction", "go to a step of this guide");
	await choose("gmBranchGoTo", "Step 5: Rush delivery");
	st = await stepNow(0);
	let all = await page.evaluate(() => window.fioriGuideManager._oModel.getProperty("/tour/steps"));
	check(st.branches[0].goTo === "step-5" && all[4].id === "step-5", `Go to a step without an id gives that step an id (${JSON.stringify(st.branches)}, ${all[4].id})`);
	await page.click("#gmBranchAdd");
	await page.waitForTimeout(300);
	st = await stepNow(0);
	check(st.branches.length === 2 && (await page.locator("#gmBranchJson").isVisible()), "Add another sub flow switches to the JSON list");
	const sBranchJson = JSON.stringify([st.branches[0], { when: { element: { controlType: "sap.m.Dialog" } }, play: "va01-template-not-a-guide", then: "end" }], null, 2);
	await fill("#gmBranchJson-inner", sBranchJson);
	await choose("gmNextStep", "Step 3: Customer");
	st = await stepNow(0);
	check(st.branches.length === 2 && st.next === "s3", `JSON sub flows and After this step are stored (${st.next})`);
	check((await page.locator("#gmDiagram .gmDgBranch").count()) === 4, "Diagram shows the added sub flows");
	await shot("9-sub-flows");
	await page.evaluate(() => document.querySelector("#gmTabs").scrollIntoView());
	await shot("10-diagram-edited");

	await page.click("#gmFlowView [title='List']");
	await page.waitForTimeout(300);
	const lines = (await page.locator("#gmSteps .gmStepBranch, #gmSteps .gmStepCond, #gmSteps .gmStepNext").allInnerTexts()).join(" | ");
	check(lines.includes("Only if step 2 is RUSH") && lines.includes("After this step: step 3"), `List view shows conditions and jumps too (${lines.slice(0, 160)})`);
	await page.click("#gmFlowView [title='Diagram']");

	await page.click("#gmPublish");
	await page.waitForTimeout(1200);
	const saved = db["rush-guide"];
	check(saved.version === 2 && saved.steps[0].branches.length === 2 && saved.steps[3].showIf.not === true && saved.steps[4].showIf.step === "s2"
		&& saved.steps[2].branches[0].then === "same", "Published guide keeps the plugin format for conditions and sub flows");

	check(calls.includes("GET /tours") && calls.includes("POST /save") && calls.includes("POST /delete"), "Uses the same n8n API as the plugin");
	check(errors.length === 0, `No page errors (${errors.join(" | ")})`);
} catch (e) {
	console.error(e);
	await page.screenshot({ path: `${SHOTS}/error.png` });
	failed = true;
}
await browser.close();
server.kill();
process.exit(failed ? 1 : 0);
