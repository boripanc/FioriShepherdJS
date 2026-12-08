// The "error" condition: a step or sub flow reacts when Fiori shows an error (field in error
// state, error message box) or SAP GUI shows a status bar error. Start the dev server first.
import { toggleEditor } from "./editor-menu.mjs";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = (process.env.BASE_URL || "http://localhost:8080/test/flpSandbox.html") + "?fiori-guide-editor=true";
const SHOTS = "screenshots/error";
mkdirSync(SHOTS, { recursive: true });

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
}, sTitle, { timeout: iTimeout }).then(() => true, () => false);
const title = () => page.evaluate(() => {
	const el = [...document.querySelectorAll(".shepherd-element")].find((e) => e.getClientRects().length > 0);
	return el ? el.querySelector(".shepherd-title")?.textContent.trim() : null;
});
const next = () => page.click(".shepherd-element:visible .fioriGuideBtnPrimary");
const ended = (iTimeout = 5000) => page.waitForFunction(() => !document.body.classList.contains("fioriGuideTourRunning"), null, { timeout: iTimeout }).then(() => true, () => false);

const FIORI = {
	id: "date-errors", title: "Date errors", intent: "SalesOrder-manage", autoStart: true, version: 1, followUser: false, modal: false,
	steps: [
		{ id: "intro", title: "Intro", text: "Let's create an order." },
		{ id: "create", title: "Create", text: "Click Create.", target: { controlType: "sap.m.Button", properties: { text: "Create" } }, advanceOn: "click" },
		{ id: "date", title: "Date", text: "Enter the delivery date.", target: { controlId: "newDate" }, waitFor: 4000,
			branches: [{ when: { error: { controlId: "newDate" } }, goTo: "dateHelp" }] },
		{ id: "blocked", title: "Blocked", text: "The order is blocked.", showIf: { error: true, text: "blocked" } },
		{ id: "ok", title: "All fine", text: "No errors.", showIf: { error: true, not: true }, next: "end" },
		{ id: "dateHelp", title: "Wrong date", text: "Use yyyy-MM-dd.", showIf: { error: true, text: "valid date" }, next: "date" }
	]
};
const GUI = {
	id: "gui-errors", title: "GUI errors", intent: "SalesDocument-createGui", autoStart: true, version: 1, followUser: false,
	steps: [
		{ id: "type", title: "Type a code", text: "Type a transaction code and press Enter.", target: { webgui: "okcode" }, waitFor: 8000,
			branches: [{ when: { error: true, text: "does not exist" }, goTo: "wrong" }] },
		{ id: "end", title: "End", text: "Bye.", next: "end" },
		{ id: "wrong", title: "Wrong code", text: "That code does not exist.", next: "end" }
	]
};

async function load(oTour, sHash) {
	await page.goto(BASE + "#Shell-home");
	await page.evaluate((o) => {
		localStorage.clear();
		sessionStorage.clear();
		localStorage.setItem("fiori.shepherd.guide.seen.salesorder-overview", "1");
		localStorage.setItem("fiori.shepherd.guide.drafts", JSON.stringify(o));
	}, { [FIORI.id]: FIORI, [GUI.id]: GUI });
	await page.goto(BASE + sHash);
}

try {
	await load(null, "#SalesOrder-manage");
	check(await waitForStep("Intro", 60000), "Fiori guide started");
	await next();
	check(await waitForStep("Create"), "Create step");
	await page.click("button:has-text('Create')");
	check(await waitForStep("Date", 8000), "Date step");
	const date = page.locator("[id$='newDate-inner']");
	await date.fill("not a date");
	await date.press("Enter");
	check(await waitForStep("Wrong date", 5000), "Field in error state (invalid input) starts the sub path");
	await page.screenshot({ path: `${SHOTS}/wrong-date.png` });
	await date.fill("2027-01-15");
	await date.press("Enter");
	await page.waitForTimeout(300);
	await next();
	check(await waitForStep("Date", 5000), "Back on the date step once the date is right");
	await page.waitForTimeout(1000);
	check(await title() === "Date", "No error any more: the sub flow doesn't start again");
	// an error message box: "Blocked" is shown, "All fine" skipped
	await page.evaluate(() => new Promise((r) => sap.ui.require(["sap/m/MessageBox"], (MB) => { MB.error("Order 4711 is blocked for delivery"); r(); })));
	await page.waitForTimeout(500);
	await next();
	check(await waitForStep("Blocked", 5000), "Error message box with the text: step shown");
	await page.screenshot({ path: `${SHOTS}/message-box.png` });
	// the user closes the message (the centered guide popup covers its button in this small sandbox)
	await page.evaluate(() => Object.values(sap.ui.require("sap/ui/core/Element").registry.all())
		.filter((c) => c.isA && c.isA("sap.m.Dialog") && c.isOpen() && c.hasStyleClass("sapMMessageBoxError")).forEach((c) => c.close()));
	await page.waitForTimeout(800);
	await next();
	check(await waitForStep("All fine", 5000), "No error left: 'no error' step shown");
	await next();
	check(await ended(), "Guide ends");

	// SAP GUI status bar error
	await load(null, "#SalesDocument-createGui");
	check(await waitForStep("Type a code", 60000), "GUI guide started");
	const gui = page.frameLocator("iframe");
	await gui.locator("#ToolbarOkCode").fill("XX99");
	await gui.locator("#ToolbarOkCode").press("Enter");
	check(await waitForStep("Wrong code", 6000), "SAP GUI status bar error starts the sub path");
	await page.screenshot({ path: `${SHOTS}/gui-error.png` });
	await next();
	check(await ended(), "GUI guide ends");

	// editor
	await load(null, "#SalesOrder-manage");
	await waitForStep("Intro", 60000);
	await page.keyboard.press("Escape");
	await ended();
	await toggleEditor(page);
	await page.waitForSelector("#fioriGuideEditor .sapMPage", { timeout: 20000 });
	await page.click("#fioriGuideEditor .sapMSlt");
	await page.click(".sapMSelectList:visible li:has-text('Date errors')");
	await page.waitForTimeout(800);
	const items = page.locator("#fioriGuideEditor .sapMList .sapMLIB");
	const label = async (sId) => (await page.locator(`#${sId}-label`).textContent()).trim();
	await items.nth(2).click();
	await page.waitForTimeout(400);
	check(/shows an error/.test(await label("fioriGuideEditorBranchWhen")), `Branch on a field error shown in the form (${await label("fioriGuideEditorBranchWhen")})`);
	await items.nth(5).click();
	await page.waitForTimeout(400);
	check(/shows an error/.test(await label("fioriGuideEditorCondKind")), "Error condition shown in the form");
	check(await page.inputValue("#fioriGuideEditorCondErrText-inner") === "valid date", "Error text shown");
	await items.nth(4).click();
	await page.waitForTimeout(400);
	check(/no error/.test(await label("fioriGuideEditorCondKind")), "'No error' condition shown in the form");
	// step 1 (Intro): new sub path when any error shows
	await items.nth(0).click();
	await page.waitForTimeout(300);
	await page.click("#fioriGuideEditorBranchWhen");
	await page.click(".sapMSelectList:visible li:has-text('shows an error')");
	await page.waitForTimeout(300);
	await page.fill("#fioriGuideEditorBranchErrText-inner", "blocked");
	await page.click("#fioriGuideEditorBranchAction");
	await page.click(".sapMSelectList:visible li:has-text('go to a step')");
	await page.waitForTimeout(300);
	await page.click("#fioriGuideEditorBranchGoTo");
	await page.click(".sapMSelectList:visible li:has-text('Step 4: Blocked')");
	await page.waitForTimeout(300);
	await page.locator("#fioriGuideEditorBranchWhen").scrollIntoViewIfNeeded();
	await page.screenshot({ path: `${SHOTS}/editor-error.png` });
	await page.click("#fioriGuideEditorSave");
	await page.waitForTimeout(1200);
	const d = (await page.evaluate(() => JSON.parse(localStorage.getItem("fiori.shepherd.guide.drafts") || "{}")))["date-errors"];
	check(d && JSON.stringify(d.steps[0].branches) === JSON.stringify([{ when: { error: true, text: "blocked" }, goTo: "blocked" }]), `Saved: new error sub path (${d && JSON.stringify(d.steps[0].branches)})`);
	check(d && JSON.stringify(d.steps[2].branches) === JSON.stringify(FIORI.steps[2].branches), "Saved: field error branch kept");
	check(d && JSON.stringify(d.steps[4].showIf) === JSON.stringify(FIORI.steps[4].showIf), "Saved: 'no error' kept");
	check(d && JSON.stringify(d.steps[5].showIf) === JSON.stringify(FIORI.steps[5].showIf), "Saved: error with text kept");

	const relevant = errors.filter((e) => /shepherd|fiori\.shepherd\.guide|guide/i.test(e));
	check(relevant.length === 0, "No plugin errors in the console" + (relevant.length ? ": " + relevant.join(" | ") : ""));
} catch (e) {
	console.log("FAIL  " + e.message);
	failed = true;
	await page.screenshot({ path: `${SHOTS}/error.png` });
} finally {
	await browser.close();
}
process.exit(failed ? 1 : 0);
