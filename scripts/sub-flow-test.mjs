// Sub flows: a click on an element or a value on the screen starts another guide (and comes
// back) or jumps to a step; "next" joins paths. Start the dev server first (npm run serve).
import { toggleEditor } from "./editor-menu.mjs";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = (process.env.BASE_URL || "http://localhost:8080/test/flpSandbox.html") + "?fiori-guide-editor=true";
const SHOTS = "screenshots/sub-flow";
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
const next = () => page.click(".shepherd-element:visible .fioriGuideBtnPrimary");
const ended = (iTimeout = 5000) => page.waitForFunction(() => !document.body.classList.contains("fioriGuideTourRunning"), null, { timeout: iTimeout }).then(() => true, () => false);

const MAIN = {
	id: "main-flow", title: "Main flow", intent: "SalesOrder-manage", autoStart: true, version: 1, followUser: false,
	steps: [
		{ id: "pick", title: "Pick", text: "Click a status to learn about it, or type help.", target: { controlId: "searchField" },
			branches: [
				{ when: { click: { controlId: "statusFilter" } }, play: "status-sub" },
				{ when: { field: { controlId: "searchField" }, value: "help" }, goTo: "help" }
			] },
		{ id: "main2", title: "Main 2", text: "Back on the main path." },
		{ id: "mainEnd", title: "Main end", text: "Done.", next: "end" },
		{ id: "help", title: "Help", text: "Sub path in the same guide.", next: "main2" }
	]
};
const SUB = {
	id: "status-sub", title: "Status sub flow", intent: "SalesOrder-manage", autoStart: false, listed: false, version: 1, followUser: false,
	steps: [
		{ id: "s1", title: "Sub 1", text: "About statuses.", target: { controlId: "statusFilter" } },
		{ id: "s2", title: "Sub 2", text: "Last sub step." }
	]
};

async function start() {
	await page.goto(BASE + "#Shell-home");
	await page.evaluate(([a, b]) => {
		localStorage.clear();
		sessionStorage.clear();
		localStorage.setItem("fiori.shepherd.guide.seen.salesorder-overview", "1");
		localStorage.setItem("fiori.shepherd.guide.drafts", JSON.stringify({ [a.id]: a, [b.id]: b }));
	}, [MAIN, SUB]);
	await page.goto(BASE + "#SalesOrder-manage");
	return waitForStep("Pick", 60000);
}

try {
	// click outside the highlighted element starts another guide, which comes back
	check(await start(), "Main guide started");
	await page.locator("#fioriGuideEditor").count();
	await page.click("[id$='statusFilter'] li:has-text('Open'), [id$='statusFilter'] button:has-text('Open')");
	check(await waitForStep("Sub 1", 8000), "Click on an element (outside the highlight) plays the sub flow guide");
	await page.screenshot({ path: `${SHOTS}/sub-flow.png` });
	const st = await page.evaluate(() => JSON.parse(sessionStorage.getItem("fiori.shepherd.guide.session") || "{}"));
	check(st.def && st.def.id === "status-sub" && st.parent && st.parent.def.id === "main-flow" && st.parent.index === 1,
		"Session remembers where the main guide goes on");
	await next();
	check(await waitForStep("Sub 2"), "Sub flow step 2");
	await next();
	check(await waitForStep("Main 2", 8000), "Finished sub flow returns to the main guide (next step)");
	await next();
	check(await waitForStep("Main end"), "Main end");
	const sBtn = await page.locator(".shepherd-element:visible .fioriGuideBtnPrimary").textContent();
	check(/Done/i.test(sBtn), `"next": "end" step says Done (${sBtn.trim()})`);
	await next();
	check(await ended(), "Guide ends there, the Help sub path is not shown");
	check(await page.evaluate(() => !!localStorage.getItem("fiori.shepherd.guide.seen.main-flow")), "Main guide counted as seen");

	// a value on the screen jumps to a step of the same guide, "next" joins the main path
	check(await start(), "Main guide started again");
	await page.fill("[id$='searchField-I']", "HELP");
	check(await waitForStep("Help", 5000), "Field value jumps to a sub path step");
	await next();
	check(await waitForStep("Main 2", 5000), "\"next\" joins the main path again");
	await page.keyboard.press("Escape");
	check(await ended(), "Esc stops the guide");

	// closing a sub flow stops both guides
	check(await start(), "Main guide started a third time");
	await page.click("[id$='statusFilter'] li:has-text('Open'), [id$='statusFilter'] button:has-text('Open')");
	check(await waitForStep("Sub 1", 8000), "Sub flow again");
	await page.keyboard.press("Escape");
	await page.waitForTimeout(1500);
	check(await ended(1000), "Closing the sub flow does not bring the main guide back");

	// editor: the sub flow fields show the step's branches and save changes
	await toggleEditor(page);
	await page.waitForSelector("#fioriGuideEditor .sapMPage", { timeout: 20000 });
	await page.click("#fioriGuideEditor .sapMSlt");
	await page.click(".sapMSelectList:visible li:has-text('Main flow')");
	await page.waitForTimeout(800);
	const items = page.locator("#fioriGuideEditor .sapMList .sapMLIB");
	const label = async (sId) => (await page.locator(`#${sId}-label`).textContent()).trim();
	await items.nth(0).click();
	await page.waitForTimeout(500);
	check(/several sub flows/i.test(await label("fioriGuideEditorBranchWhen")), `Two sub flows are edited as JSON (${await label("fioriGuideEditorBranchWhen")})`);
	await items.nth(2).click();
	await page.waitForTimeout(300);
	check(/guide ends/.test(await label("fioriGuideEditorNextStep")), `"next": "end" shown (${await label("fioriGuideEditorNextStep")})`);
	await items.nth(3).click();
	await page.waitForTimeout(300);
	check(/Step 2: Main 2/.test(await label("fioriGuideEditorNextStep")), `"next": "main2" shown (${await label("fioriGuideEditorNextStep")})`);
	// step 2: a new sub flow on a click of the search field that plays the status guide, then this step again
	await items.nth(1).click();
	await page.waitForTimeout(300);
	await page.click("#fioriGuideEditorBranchWhen");
	await page.click(".sapMSelectList:visible li:has-text('clicks an element')");
	await page.waitForTimeout(300);
	await page.click("#fioriGuideEditorBranchPick");
	await page.waitForTimeout(600);
	await page.click("[id$='searchField']", { force: true });
	await page.waitForTimeout(600);
	await page.click("#fioriGuideEditorBranchPlay");
	await page.click(".sapMSelectList:visible li:has-text('Status sub flow')");
	await page.waitForTimeout(300);
	await page.click("#fioriGuideEditorBranchThen");
	await page.click(".sapMSelectList:visible li:has-text('this step again')");
	await page.waitForTimeout(300);
	await page.click("#fioriGuideEditorNextStep");
	await page.click(".sapMSelectList:visible li:has-text('Step 4: Help')");
	await page.waitForTimeout(300);
	await page.locator("#fioriGuideEditorBranchWhen").scrollIntoViewIfNeeded();
	await page.screenshot({ path: `${SHOTS}/editor-sub-flow.png` });
	await page.click("#fioriGuideEditorSave");
	await page.waitForTimeout(1200);
	const drafts = await page.evaluate(() => JSON.parse(localStorage.getItem("fiori.shepherd.guide.drafts") || "{}"));
	const d = drafts["main-flow"];
	check(d && JSON.stringify(d.steps[0].branches) === JSON.stringify(MAIN.steps[0].branches), "Saved: JSON sub flows kept");
	const b = d && d.steps[1].branches && d.steps[1].branches[0];
	check(b && b.when && b.when.click && b.play === "status-sub" && b.then === "same", `Saved: new sub flow (${JSON.stringify(b)})`);
	check(d && d.steps[1].next === "help", `Saved: then go to Help (${d && d.steps[1].next})`);
	check(d && d.steps[2].next === "end" && d.steps[3].next === "main2", "Saved: other 'after this step' values kept");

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
