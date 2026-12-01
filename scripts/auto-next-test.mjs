// Steps with "autoNext" (seconds) go on by themselves; the Next button still works on them.
// Also checks the editor field. Start the dev server first (npm run serve).
import { toggleEditor } from "./editor-menu.mjs";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = (process.env.BASE_URL || "http://localhost:8080/test/flpSandbox.html") + "?fiori-guide-editor=true";
const SHOTS = "screenshots/auto-next";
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
const nextButtons = () => page.locator(".shepherd-element:visible .fioriGuideBtnPrimary").count();

try {
	await page.goto(BASE + "#Shell-home");
	await page.evaluate(() => {
		localStorage.clear();
		localStorage.setItem("fiori.shepherd.guide.seen.salesorder-overview", "1");
		localStorage.setItem("fiori.shepherd.guide.drafts", JSON.stringify({
			"auto-next": {
				id: "auto-next", title: "Auto next", intent: "SalesOrder-manage", autoStart: true, version: 1,
				steps: [
					{ id: "intro", title: "Intro", text: "Welcome.", autoNext: 2 },
					{ id: "search", title: "Search", text: "The search.", target: { controlId: "searchField" }, autoNext: 3 },
					{ id: "filter", title: "Filter", text: "Waits for Next.", target: { controlId: "statusFilter" } },
					{ id: "end", title: "End", text: "Bye.", autoNext: 1 }
				]
			}
		}));
	});
	await page.goto(BASE + "#SalesOrder-manage");
	check(await waitForStep("Intro", 60000), "Tour started");
	const t0 = Date.now();
	const sCount = await page.locator(".shepherd-element:visible .fioriGuideAutoNext").textContent();
	check(/Next step in \d s/.test(sCount), `Countdown is shown (${sCount})`);
	check(await nextButtons() === 1, "Next button is still there on a delayed step");
	await page.screenshot({ path: `${SHOTS}/countdown.png` });
	check(await waitForStep("Search", 6000), "Delayed step went on by itself");
	const dt = Date.now() - t0;
	check(dt > 1500 && dt < 3500, `...after about 2 seconds (${dt} ms)`);

	// Next before the time is up: goes on right away, and the old timer does not skip a step
	await page.click(".shepherd-element:visible .fioriGuideBtnPrimary");
	check(await waitForStep("Filter", 3000), "Next on a delayed step moves on at once");
	await page.waitForTimeout(4000);
	check(await title() === "Filter", "Step without a delay waits for the user (old timer cleared)");
	check(await page.locator(".shepherd-element:visible .fioriGuideAutoNext").count() === 0, "No countdown without a delay");
	await page.click(".shepherd-element:visible .fioriGuideBtnPrimary");
	check(await waitForStep("End"), "End step");
	const sEnd = await page.locator(".shepherd-element:visible .fioriGuideAutoNext").textContent();
	check(/ends/.test(sEnd), `Last step says the guide ends (${sEnd})`);
	await page.waitForFunction(() => !document.body.classList.contains("fioriGuideTourRunning"), null, { timeout: 4000 })
		.then(() => check(true, "Delayed last step ends the tour"), () => check(false, "Delayed last step ends the tour"));

	// editor: the field shows the saved value and saving keeps / changes it
	await toggleEditor(page);
	await page.waitForSelector("#fioriGuideEditor .sapMPage", { timeout: 20000 });
	await page.click("#fioriGuideEditor .sapMSlt");
	await page.click(".sapMSelectList li:has-text('Auto next')");
	await page.waitForTimeout(800);
	await page.locator("#fioriGuideEditor .sapMList .sapMLIB").nth(1).click();
	await page.waitForTimeout(400);
	check(await page.inputValue("#fioriGuideEditorAutoNext-inner") === "3", "Editor shows the step's delay");
	await page.locator("#fioriGuideEditor .sapMList .sapMLIB").nth(2).click();
	await page.waitForTimeout(400);
	check(await page.inputValue("#fioriGuideEditorAutoNext-inner") === "", "Editor field is empty for a step without delay");
	await page.fill("#fioriGuideEditorAutoNext-inner", "4");
	await page.waitForTimeout(300);
	await page.locator("#fioriGuideEditorAutoNext").scrollIntoViewIfNeeded();
	await page.screenshot({ path: `${SHOTS}/editor-field.png` });
	await page.locator("#fioriGuideEditor .sapMList .sapMLIB").nth(1).click();
	await page.waitForTimeout(300);
	await page.fill("#fioriGuideEditorAutoNext-inner", "");
	await page.click("#fioriGuideEditorSave");
	await page.waitForTimeout(1200);
	const drafts = await page.evaluate(() => JSON.parse(localStorage.getItem("fiori.shepherd.guide.drafts") || "{}"));
	const d = Object.values(drafts).find((x) => x.title === "Auto next");
	check(d && d.steps[0].autoNext === 2, "Saved: untouched delay kept");
	check(d && d.steps[1].autoNext === undefined, "Saved: cleared delay removed");
	check(d && d.steps[2].autoNext === 4, `Saved: new delay stored as a number (${d && JSON.stringify(d.steps[2].autoNext)})`);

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
