// Steps with "showIf" are shown only when their condition holds, so one guide can follow
// different paths. Also checks the editor fields. Start the dev server first (npm run serve).
import { toggleEditor } from "./editor-menu.mjs";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = (process.env.BASE_URL || "http://localhost:8080/test/flpSandbox.html") + "?fiori-guide-editor=true";
const SHOTS = "screenshots/conditions";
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
const title = () => page.evaluate(() => {
	const el = [...document.querySelectorAll(".shepherd-element")].find((e) => e.getClientRects().length > 0);
	return el ? el.querySelector(".shepherd-title")?.textContent.trim() : null;
});
const waitForStep = (sTitle, iTimeout = 15000) => page.waitForFunction((s) => {
	const el = [...document.querySelectorAll(".shepherd-element")].find((e) => e.getClientRects().length > 0);
	return el && el.querySelector(".shepherd-title")?.textContent.trim() === s;
}, sTitle, { timeout: iTimeout }).then(() => true, () => false);
const next = () => page.click(".shepherd-element:visible .fioriGuideBtnPrimary");
const back = () => page.click(".shepherd-element:visible .fioriGuideBtnSecondary");
const running = () => page.evaluate(() => document.body.classList.contains("fioriGuideTourRunning"));

const TOUR = {
	id: "branching", title: "Branching", intent: "SalesOrder-manage", autoStart: true, version: 1, followUser: false,
	steps: [
		{ id: "kind", title: "Kind", text: "Type rush or anything else.", target: { controlId: "searchField" } },
		{ id: "rush", title: "Rush path", text: "Rush.", showIf: { step: "kind", value: "rush" } },
		{ id: "normal", title: "Normal path", text: "Normal.", showIf: { step: "kind", value: "rush", not: true } },
		{ id: "dialog", title: "Dialog open", text: "Only with the dialog.", showIf: { element: { controlId: "createDialog" }, wait: 300 } },
		{ id: "admins", title: "Admins only", text: "Nobody.", showIf: { user: ["NOBODY"] } },
		{ id: "route", title: "Route", text: "In the app.", showIf: { route: "^SalesOrder-manage" } },
		{ id: "field", title: "Field", text: "Search starts with ru.", showIf: { field: { controlId: "searchField" }, value: "/^ru/" } },
		{ id: "anyof", title: "Any of", text: "Any.", showIf: { any: [{ user: "NOBODY" }, { step: 1, value: ["rush", "x"] }] } },
		{ id: "end", title: "End", text: "Bye." },
		{ id: "never", title: "Never", text: "Hidden last step.", showIf: { user: "NOBODY" } }
	]
};

async function startTour() {
	await page.goto(BASE + "#Shell-home");
	await page.evaluate((oTour) => {
		localStorage.clear();
		sessionStorage.clear();
		localStorage.setItem("fiori.shepherd.guide.seen.salesorder-overview", "1");
		localStorage.setItem("fiori.shepherd.guide.drafts", JSON.stringify({ [oTour.id]: oTour }));
	}, TOUR);
	await page.goto(BASE + "#SalesOrder-manage");
	return waitForStep("Kind", 60000);
}

try {
	// path 1: "rush"
	check(await startTour(), "Tour started");
	await page.fill("[id$='searchField-I']", "RUSH");
	await next();
	check(await waitForStep("Rush path", 5000), "Value from an earlier step picks the rush path");
	await page.screenshot({ path: `${SHOTS}/rush-path.png` });
	await next();
	check(await waitForStep("Route", 6000), "Normal path, missing dialog and other users' step are skipped");
	await back();
	check(await waitForStep("Rush path", 6000), "Back skips the hidden steps too");
	await next();
	check(await waitForStep("Route", 6000), "Route condition holds");
	await next();
	check(await waitForStep("Field", 6000), "Field value on screen matches a regular expression");
	await next();
	check(await waitForStep("Any of", 6000), "'any' condition with a step number and a list of values");
	await next();
	check(await waitForStep("End", 6000), "End step");
	await next();
	await page.waitForFunction(() => !document.body.classList.contains("fioriGuideTourRunning"), null, { timeout: 5000 })
		.then(() => check(true, "Hidden last step: the guide ends"), () => check(false, "Hidden last step: the guide ends"));

	// path 2: something else
	check(await startTour(), "Tour started again");
	await page.fill("[id$='searchField-I']", "acme");
	await next();
	check(await waitForStep("Normal path", 5000), "Other value picks the normal path");
	await next();
	check(await waitForStep("Route", 6000), "Paths join again");
	await next();
	check(await waitForStep("End", 6000), "Field and 'any' steps skipped when their values don't match");
	const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem("fiori.shepherd.guide.session") || "{}"));
	check(saved.values && saved.values.kind === "acme" && saved.values["1"] === "acme", "Step values are kept for a reload / other app");
	await next();
	await page.waitForTimeout(800);
	check(!(await running()), "Guide ended");

	// editor: fields show the conditions, and saving writes them back
	await toggleEditor(page);
	await page.waitForSelector("#fioriGuideEditor .sapMPage", { timeout: 20000 });
	await page.click("#fioriGuideEditor .sapMSlt");
	await page.click(".sapMSelectList li:has-text('Branching')");
	await page.waitForTimeout(800);
	const items = page.locator("#fioriGuideEditor .sapMList .sapMLIB");
	const iMarked = await page.locator("#fioriGuideEditor .fioriGuideEditorCondIcon").count();
	check(iMarked === 8, `Step list marks the 8 steps with a condition (${iMarked})`);
	await items.nth(2).click();
	await page.waitForTimeout(400);
	const kindText = async () => (await page.locator("#fioriGuideEditorCondKind .sapMSelectListItemText, #fioriGuideEditorCondKind-label").first().textContent()).trim();
	check(/earlier step/.test(await kindText()), `Normal path: kind 'earlier step' (${await kindText()})`);
	check(await page.inputValue("#fioriGuideEditorCondValue-inner") === "rush", "Normal path: value 'rush'");
	check(/NOT/.test(await page.locator("#fioriGuideEditorCondNot-label").textContent()), "Normal path: 'is NOT'");
	check(/Step 1: Kind/.test(await page.locator("#fioriGuideEditorCondStep-label").textContent()), "Normal path: checks step 1");
	await page.locator("#fioriGuideEditorCondKind").scrollIntoViewIfNeeded();
	await page.screenshot({ path: `${SHOTS}/editor-step-condition.png` });

	// step 5: user list
	await items.nth(4).click();
	await page.waitForTimeout(300);
	await page.fill("#fioriGuideEditorCondUsers-inner", "biere, jsmith");
	// step 7 (field): back to always
	await items.nth(6).click();
	await page.waitForTimeout(300);
	await page.click("#fioriGuideEditorCondKind");
	await page.click(".sapMSelectList li:has-text('Always')");
	await page.waitForTimeout(300);
	// step 8 (any): custom JSON shown as it is
	await items.nth(7).click();
	await page.waitForTimeout(300);
	check(/"any"/.test(await page.inputValue("#fioriGuideEditorCondJson-inner")), "Condition the form can't show is edited as JSON");
	// step 9 (End): new condition on the value of the step before
	await items.nth(8).click();
	await page.waitForTimeout(300);
	await page.click("#fioriGuideEditorCondKind");
	await page.click(".sapMSelectList li:has-text('earlier step')");
	await page.waitForTimeout(300);
	await page.fill("#fioriGuideEditorCondValue-inner", "a, b");
	await page.waitForTimeout(200);
	await page.click("#fioriGuideEditorSave");
	await page.waitForTimeout(1200);
	const drafts = await page.evaluate(() => JSON.parse(localStorage.getItem("fiori.shepherd.guide.drafts") || "{}"));
	const d = drafts.branching;
	check(d && JSON.stringify(d.steps[2].showIf) === JSON.stringify({ step: "kind", value: "rush", not: true }), "Saved: untouched condition kept");
	check(d && JSON.stringify(d.steps[4].showIf) === JSON.stringify({ user: ["BIERE", "JSMITH"] }), `Saved: users (${d && JSON.stringify(d.steps[4].showIf)})`);
	check(d && d.steps[6].showIf === undefined, "Saved: 'Always' removes the condition");
	check(d && JSON.stringify(d.steps[7].showIf) === JSON.stringify(TOUR.steps[7].showIf), "Saved: JSON condition kept");
	check(d && JSON.stringify(d.steps[8].showIf) === JSON.stringify({ step: "anyof", value: ["a", "b"] }), `Saved: new condition on the step before (${d && JSON.stringify(d.steps[8].showIf)})`);
	check(d && JSON.stringify(d.steps[3].showIf) === JSON.stringify(TOUR.steps[3].showIf), "Saved: element condition with wait kept");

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
