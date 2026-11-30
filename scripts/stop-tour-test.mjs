// Esc and the close (X) button stop the tour and leave the page clean (no popup, no dimmed
// overlay, no listeners that move a stopped tour on, nothing left to resume), wherever the
// focus is: in the popup, in a UI5 field / dialog, or inside SAP GUI for HTML. The guide editor
// hides while a tour plays and comes back when it ends.
// Start the dev server first (npm run serve).
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { toggleEditor } from "./editor-menu.mjs";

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
}, sTitle, { timeout: iTimeout }).then(() => true, () => false);
const start = (sId) => page.evaluate((s) => sap.ui.getCore().getEventBus().publish("fiori.shepherd.guide", "start", { tourId: s }), sId);
/** What a stopped tour may have left behind. */
const leftovers = () => page.evaluate(() => ({
	popups: document.querySelectorAll(".shepherd-element").length,
	overlay: [...document.querySelectorAll(".shepherd-modal-overlay-container")].filter((e) => e.getClientRects().length).length,
	proxies: document.querySelectorAll(".fioriGuideFrameProxy").length,
	running: document.body.classList.contains("fioriGuideTourRunning"),
	session: sessionStorage.getItem("fiori.shepherd.guide.session")
}));
async function expectClean(sWhat) {
	await page.waitForTimeout(600);
	const o = await leftovers();
	check(o.popups === 0 && o.overlay === 0 && o.proxies === 0 && !o.running && !o.session,
		`${sWhat}: tour stopped and page clean (${JSON.stringify(o)})`);
}

const ui5Steps = [
	{ id: "intro", title: "Intro", text: "Welcome." },
	{ id: "search", title: "Search", text: "Search for Domestic.", target: { controlId: "searchField" } },
	{ id: "create", title: "Create", text: "Click Create.", target: { selector: ".sapMBtn:has(.sapMBtnEmphasized)" } },
	{ id: "customer", title: "Customer", text: "Enter a customer.", target: { controlId: "newCustomer" } },
	{ id: "save", title: "Save", text: "Save the order.", target: { selector: ".sapMDialog .sapMBtn:has(.sapMBtnEmphasized)" } },
	{ id: "end", title: "End", text: "Done." }
];
const guiSteps = [
	{ id: "tc", title: "Transaction", text: "Type VA01 and press Enter.", target: { webgui: "okcode" }, waitFor: 15000 },
	{ id: "otype", title: "Order type", text: "Enter the order type.", target: { frame: true, selector: "[title='Sales Document Type']" }, waitFor: 8000 },
	{ id: "end", title: "End", text: "Done." }
];

try {
	await page.goto(BASE + "#Shell-home");
	await page.evaluate(({ ui5, gui }) => {
		localStorage.clear();
		sessionStorage.clear();
		localStorage.setItem("fiori.shepherd.guide.seen.salesorder-overview", "1");
		localStorage.setItem("fiori.shepherd.guide.seen.sales-order-gui", "2");
		localStorage.setItem("fiori.shepherd.guide.drafts", JSON.stringify({
			"stop-ui5": { id: "stop-ui5", title: "Stop UI5", intent: "SalesOrder-manage", version: 1, autoStart: false, steps: ui5 },
			"stop-gui": { id: "stop-gui", title: "Stop GUI", intent: "SalesDocument-createGui", version: 1, autoStart: false, steps: gui }
		}));
	}, { ui5: ui5Steps, gui: guiSteps });
	await page.reload();
	await page.waitForSelector("#fioriShepherdGuideHeaderButton", { timeout: 60000 });
	await page.evaluate(() => { window.location.hash = "#SalesOrder-manage"; });
	await page.waitForSelector("[id$='--ordersTable']", { timeout: 30000 });
	await page.waitForTimeout(800);

	// 1. Esc with the focus in the popup
	await start("stop-ui5");
	check(await waitForStep("Intro"), "UI5 tour started");
	check((await leftovers()).running, "Body is marked while the tour runs");
	await page.keyboard.press("Escape");
	await expectClean("Esc in the popup");

	// 2. Esc with the focus in an app field (Shepherd alone does not see this one)
	await start("stop-ui5");
	await waitForStep("Intro");
	await page.click(".shepherd-element:visible .fioriGuideBtnPrimary");
	check(await waitForStep("Search"), "Search step");
	const search = page.locator("[id$='--searchField'] input").first();
	await search.click();
	await page.keyboard.press("Escape");
	await expectClean("Esc in the app's search field");
	await search.fill("Domestic");
	await search.press("Enter");
	await page.waitForTimeout(1200);
	check((await leftovers()).popups === 0, "Doing the step afterwards does not bring a stopped tour back");

	// 3. Esc inside an app dialog: stops the tour, the same Esc does not also close the dialog
	await start("stop-ui5");
	await waitForStep("Intro");
	await page.click(".shepherd-element:visible .fioriGuideBtnPrimary");
	await waitForStep("Search");
	await page.click(".shepherd-element:visible .fioriGuideBtnPrimary");
	await waitForStep("Create");
	await page.locator(".sapMBtn:has(.sapMBtnEmphasized)").first().click();
	check(await waitForStep("Customer"), "Dialog step");
	await page.locator("[id$='--newCustomer'] input").first().click();
	await page.keyboard.press("Escape");
	await expectClean("Esc in a dialog field");
	check(await page.locator(".sapMDialog:visible").count() === 1, "The dialog stays open (Esc was used to stop the guide)");
	await page.keyboard.press("Escape");
	await page.waitForTimeout(800);
	check(await page.locator(".sapMDialog:visible").count() === 0, "A second Esc closes the dialog as usual");
	await page.waitForTimeout(800);
	check((await leftovers()).popups === 0, "Closing the dialog does not move a stopped tour on");

	// 4. The close (X) button
	await start("stop-ui5");
	await waitForStep("Intro");
	await page.click(".shepherd-element:visible .fioriGuideBtnPrimary");
	await waitForStep("Search");
	await page.click(".shepherd-element:visible .shepherd-cancel-icon");
	await expectClean("Close button");
	await page.locator("[id$='--searchField'] input").first().fill("x");
	await page.locator("[id$='--searchField'] input").first().press("Enter");
	await page.waitForTimeout(1000);
	check((await leftovers()).popups === 0, "Enter in the field after closing does not bring the tour back");

	// 5. SAP GUI for HTML: Esc inside the iframe, and X on a step that points into the iframe
	await page.evaluate(() => { window.location.hash = "#SalesDocument-createGui"; });
	await page.waitForTimeout(1500);
	await start("stop-gui");
	check(await waitForStep("Transaction", 30000), "GUI tour started");
	const gui = page.frameLocator("iframe");
	await gui.locator("#ToolbarOkCode").click();
	await page.keyboard.press("Escape");
	await expectClean("Esc inside SAP GUI");
	await start("stop-gui");
	await waitForStep("Transaction", 30000);
	await gui.locator("#ToolbarOkCode").fill("VA01");
	await gui.locator("#ToolbarOkCode").press("Enter");
	check(await waitForStep("Order type"), "GUI step on the next screen");
	await gui.locator("[title='Sales Document Type']").click();
	await page.keyboard.press("Escape");
	await expectClean("Esc in a field of a new GUI page");
	await page.evaluate(() => { window.location.hash = "#Shell-home"; });
	await page.waitForTimeout(1500);

	// 6. A Launchpad that throws when the Guided Tour button is shown again must not keep the tour
	//    on the screen (real FLP: "Cannot read properties of undefined (reading 'managedObjects')")
	await page.evaluate(() => { window.location.hash = "#SalesOrder-manage"; });
	await page.waitForSelector("[id$='--ordersTable']", { timeout: 30000 });
	await page.evaluate(() => {
		const oComp = sap.ui.core.Component.registry.filter((c) => c.getMetadata().getName() === "fiori.shepherd.guide.Component")[0];
		window.__guideComp = oComp;
		window.__realShow = oComp._fnShowButton;
		oComp._fnShowButton = function () { throw new TypeError("Cannot read properties of undefined (reading 'managedObjects')"); };
		oComp._bButtonShown = false; // forces a show call when the tour ends
	});
	await start("stop-ui5");
	await waitForStep("Intro");
	await page.keyboard.press("Escape");
	await expectClean("Esc while the shell throws on showing the button");
	await start("stop-ui5");
	check(await waitForStep("Intro"), "A new guide starts after that");
	await page.click(".shepherd-element:visible .shepherd-cancel-icon");
	await expectClean("Close button while the shell throws");
	await page.evaluate(() => { window.__guideComp._fnShowButton = window.__realShow; window.__guideComp._bButtonShown = false; });
	errors.splice(0); // the simulated shell error itself

	// 7. The editor steps aside during Preview and comes back when the tour is stopped
	await page.evaluate(() => { window.location.hash = "#SalesOrder-manage"; });
	await page.waitForSelector("[id$='--ordersTable']", { timeout: 30000 });
	await toggleEditor(page);
	await page.waitForSelector("#fioriGuideEditor .sapMPage", { timeout: 20000 });
	await page.click("#fioriGuideEditor .sapMSlt");
	await page.click(".sapMSelectList li:has-text('Stop UI5')");
	await page.waitForTimeout(500);
	await page.click("#fioriGuideEditorPreview");
	check(await waitForStep("Intro"), "Preview started");
	check(!(await page.locator("#fioriGuideEditor").isVisible()), "The editor is hidden while the guide plays");
	await page.screenshot({ path: "screenshots/stop-preview-editor-hidden.png" });
	await page.keyboard.press("Escape");
	await expectClean("Esc during Preview");
	check(await page.locator("#fioriGuideEditor").isVisible(), "The editor is back after Esc");
	await page.click("#fioriGuideEditorPreview");
	await waitForStep("Intro");
	await page.click(".shepherd-element:visible .shepherd-cancel-icon");
	await page.waitForTimeout(500);
	check(await page.locator("#fioriGuideEditor").isVisible(), "The editor is back after the close button");
	await page.screenshot({ path: "screenshots/stop-preview-editor-back.png" });

	const relevant = errors.filter((e) => /shepherd|fiori\.shepherd\.guide|guide/i.test(e));
	check(relevant.length === 0, "No plugin errors in the console" + (relevant.length ? ": " + relevant.join(" | ") : ""));
} catch (e) {
	console.log("FAIL  " + e.message);
	failed = true;
	await page.screenshot({ path: "screenshots/stop-error.png" });
} finally {
	await browser.close();
}
process.exit(failed ? 1 : 0);
