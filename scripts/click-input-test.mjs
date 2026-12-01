// "Click, then type" steps: fields that take input only after a click. UI5 ComboBox, DatePicker,
// MultiInput, a field that appears after clicking a link (guide and user), and a SAP GUI field
// that is read-only until clicked. Start the dev server first (npm run serve), then: npm test
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = (process.env.BASE_URL || "http://localhost:8080/test/flpSandbox.html") + "?fiori-guide-editor=true";
mkdirSync("screenshots", { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

let failed = false;
function check(cond, msg) {
	console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`);
	if (!cond) failed = true;
}
const waitForStep = (sTitle, iTimeout = 15000) => page.waitForFunction((s) => {
	const el = [...document.querySelectorAll(".shepherd-element")].find((e) => e.getClientRects().length > 0);
	return el && el.querySelector(".shepherd-title")?.textContent.trim() === s;
}, sTitle, { timeout: iTimeout });
const next = () => page.click(".shepherd-element:visible .fioriGuideBtnPrimary");
const control = (sId) => page.evaluate((s) => {
	const o = sap.ui.getCore().byId(document.querySelector(`[id$='--${s}']`).id);
	return {
		value: o.getValue ? o.getValue() : null,
		key: o.getSelectedKey ? o.getSelectedKey() : null,
		tokens: o.getTokens ? o.getTokens().map((t) => t.getText()) : null
	};
}, sId);

try {
	await page.goto(BASE + "#Shell-home");
	await page.evaluate(() => {
		localStorage.clear();
		localStorage.setItem("fiori.shepherd.guide.seen.salesorder-overview", "1");
		localStorage.setItem("fiori.shepherd.guide.seen.sales-order-gui", "2");
		localStorage.setItem("fiori.shepherd.guide.drafts", JSON.stringify({
			"click-ui5": {
				id: "click-ui5", title: "Click UI5", intent: "SalesOrder-manage", autoStart: true, version: 1,
				steps: [
					{ id: "hi", title: "Hi", text: "Start." },
					{ id: "create", title: "Create", text: "Open the dialog.", target: { selector: ".sapMBtn:has(.sapMBtnEmphasized)" }, autoClick: true, actionDelay: 400 },
					{ id: "prio", title: "Priority", text: "Pick from a list.", target: { controlId: "newPriority" }, fillValue: "Medium", clickFirst: true, actionDelay: 300 },
					{ id: "date", title: "Date", text: "A date.", target: { controlId: "newDate" }, fillValue: "2026-12-24", clickFirst: true, actionDelay: 300 },
					{ id: "tags", title: "Tags", text: "A token.", target: { controlId: "newTags" }, fillValue: "urgent", clickFirst: true, actionDelay: 300 },
					{ id: "note-user", title: "Note user", text: "Click the link and type.", target: { controlId: "addNote" }, position: "right", expectValue: "hello", advanceOn: "input" },
					{ id: "end", title: "End", text: "Done." }
				]
			},
			"click-gui": {
				id: "click-gui", title: "Click GUI", intent: "SalesDocument-createGui", autoStart: true, version: 1,
				steps: [
					{ id: "tc", title: "Transaction", text: "VA01.", target: { webgui: "okcode" }, fillValue: "VA01", pressEnter: true, actionDelay: 300, waitFor: 15000 },
					{ id: "go", title: "Go", text: "To the overview.", target: { frame: true, selector: "[id='M0:36::btn[0]']" }, autoClick: true, actionDelay: 300 },
					{ id: "notes", title: "Notes", text: "Read-only until clicked.", target: { frame: true, selector: "[title='Notes']" }, fillValue: "Rush order", actionDelay: 300, waitFor: 8000 },
					{ id: "end", title: "End", text: "Done." }
				]
			}
		}));
	});
	await page.reload();
	await page.waitForSelector("#fioriShepherdGuideHeaderButton", { timeout: 60000 });
	await page.waitForTimeout(1000);

	// UI5 controls
	await page.evaluate(() => { window.location.hash = "#SalesOrder-manage"; });
	// (a guide whose first step clicks for the user can start twice while the app loads)
	await waitForStep("Hi", 30000);
	await page.waitForTimeout(500);
	await next();
	await waitForStep("Priority");
	await page.waitForSelector("[data-shepherd-step-id='prio'] .fioriGuideAutoDone", { timeout: 6000 });
	const prio = await control("newPriority");
	check(prio.key === "2" && prio.value === "Medium", `ComboBox: the guide clicked it and picked the item (${prio.key}/${prio.value})`);
	await next();
	await waitForStep("Date");
	await page.waitForSelector("[data-shepherd-step-id='date'] .fioriGuideAutoDone", { timeout: 6000 });
	const date = await control("newDate");
	check(date.value === "2026-12-24", `DatePicker: the guide clicked and typed the date (${date.value})`);
	await next();
	await waitForStep("Tags");
	await page.waitForSelector("[data-shepherd-step-id='tags'] .fioriGuideAutoDone", { timeout: 6000 });
	const tags = await control("newTags");
	check(tags.tokens && tags.tokens.join() === "urgent", `MultiInput: the typed text became a token (${tags.tokens})`);
	await page.screenshot({ path: "screenshots/click-1-dialog.png" });
	await next();
	await waitForStep("Note user");
	const label = await page.locator(".shepherd-element:visible .fioriGuideExpectLabel").textContent();
	check(/click/i.test(label), `A user step without a field says to click first ("${label}")`);
	await page.click("[id$='--addNote']");
	await page.waitForSelector("[id$='--newNote'] input", { state: "visible", timeout: 3000 });
	await page.waitForTimeout(300);
	await page.keyboard.type("hello");
	await waitForStep("End", 5000);
	check(true, "User step: clicking the link opened the field, typing the value moved on");
	await next();

	// the guide clicks the link and types into the field that appears
	await page.evaluate(() => {
		localStorage.setItem("fiori.shepherd.guide.seen.click-ui5", "1");
		localStorage.setItem("fiori.shepherd.guide.drafts", JSON.stringify(Object.assign(JSON.parse(localStorage.getItem("fiori.shepherd.guide.drafts")), {
			"click-ui5b": {
				id: "click-ui5b", title: "Click UI5 guide", intent: "SalesOrder-manage", autoStart: true, version: 1,
				steps: [
					{ id: "hi2", title: "Hi 2", text: "Start." },
					{ id: "create", title: "Create", text: "Open the dialog.", target: { selector: ".sapMBtn:has(.sapMBtnEmphasized)" }, autoClick: true, actionDelay: 300 },
					{ id: "note", title: "Note guide", text: "The guide clicks the link and types.", target: { controlId: "addNote" }, position: "right", fillValue: "Call first", actionDelay: 300 },
					{ id: "end2", title: "End 2", text: "Done." }
				]
			}
		})));
	});
	await page.reload();
	await waitForStep("Hi 2", 60000);
	await page.waitForTimeout(500);
	await next();
	await waitForStep("Note guide");
	await page.waitForSelector("[data-shepherd-step-id='note'] .fioriGuideAutoDone", { timeout: 6000 });
	const note = await control("newNote");
	check(note.value === "Call first", `Guide step on a link: clicked it, then typed into the field that appeared (${note.value})`);
	await page.screenshot({ path: "screenshots/click-2-note.png" });
	await next();
	await waitForStep("End 2");
	await next();

	// SAP GUI field that is read-only until clicked
	await page.evaluate(() => { window.location.hash = "#SalesDocument-createGui"; });
	await waitForStep("Notes", 40000);
	await page.waitForSelector("[data-shepherd-step-id='notes'] .fioriGuideAutoDone", { timeout: 6000 });
	const gui = page.frameLocator("iframe");
	const notes = await gui.locator("[title='Notes']").inputValue();
	check(notes === "Rush order", `SAP GUI field read-only until clicked: clicked, then typed (${notes})`);
	await page.screenshot({ path: "screenshots/click-3-gui.png" });
} catch (e) {
	failed = true;
	console.error(e);
	console.log(await page.evaluate(() => ({ open: sap.ui.getCore().byId(document.querySelector("[id$='--createDialog']")?.id)?.isOpen(), auto: [...document.querySelectorAll(".fioriGuideAuto")].map((e) => e.textContent), steps: [...document.querySelectorAll(".shepherd-element")].map((e) => e.dataset.shepherdStepId) })));
	await page.screenshot({ path: "screenshots/click-error.png" });
}
const relevant = errors.filter((e) => /shepherd|fiori\.shepherd\.guide|guide/i.test(e));
check(relevant.length === 0, "No plugin errors in the console" + (relevant.length ? ": " + relevant.join(" | ") : ""));
await browser.close();
process.exit(failed ? 1 : 0);
