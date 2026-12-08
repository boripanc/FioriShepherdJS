// "Fill table rows" steps: the guide types a list of values into the rows of a table, row by row.
// SAP GUI for HTML table control (cell ids like "M0:46:2:3B256:2:2[1,2]_c", 4 visible rows, P+
// pages down), a plain HTML table, and the editor fields. Start the dev server first (npm run serve).
import { toggleEditor } from "./editor-menu.mjs";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = (process.env.BASE_URL || "http://localhost:8080/test/flpSandbox.html") + "?fiori-guide-editor=true";
const SHOTS = "screenshots/table-fill";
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
}, sTitle, { timeout: iTimeout });
const next = () => page.click(".shepherd-element:visible .fioriGuideBtnPrimary");
const guiFrame = () => page.frames().find((f) => /mockgui/.test(f.url()));
const items = () => guiFrame().evaluate(() => items.filter((it) => it && it.material).map((it) => it.material + ":" + it.qty));

const ROWS = [["TG11", "10"], ["TG12", "5"], ["TG13", "1"], ["TG14", "2"], ["TG15", "3"], ["TG16", "4"]];
const TOUR = {
	id: "va01-items", title: "VA01 items", intent: "SalesDocument-createGui", autoStart: true, version: 1,
	steps: [
		{ id: "tc", title: "Transaction", text: "VA01.", target: { webgui: "okcode" }, fillValue: "VA01", pressEnter: true, actionDelay: 300, waitFor: 15000 },
		{ id: "go", title: "Go", text: "To the overview.", target: { frame: true, selector: "[id='M0:36::btn[0]']" }, autoClick: true, actionDelay: 300 },
		// the id exactly as copied from the page: ":", "[" and "," not escaped
		{ id: "items", title: "Items", text: "The guide enters the items.", target: { frame: true, selector: "#M0:46:2:3B256:2:2[1,2]_c" },
			fillRows: { rows: ROWS, columns: [2, 3], rowDelay: 50 }, pressEnter: true, actionDelay: 300, waitFor: 8000 },
		{ id: "more", title: "More items", text: "Two more, below the others.", target: { frame: true, selector: "#M0:46:2:3B256:2:2[1,2]_c" },
			fillRows: "TG17; 7\nTG18; 8", actionDelay: 300 },
		{ id: "plain", title: "Plain table", text: "A plain HTML table.", target: { frame: true, selector: "[id='M0:46:::7:3']" },
			fillRows: ["P-1", "P-2"], actionDelay: 300 },
		{ id: "end", title: "End", text: "Done." }
	]
};

try {
	await page.goto(BASE + "#Shell-home");
	await page.evaluate((oTour) => {
		localStorage.clear();
		sessionStorage.clear();
		localStorage.setItem("fiori.shepherd.guide.seen.salesorder-overview", "1");
		localStorage.setItem("fiori.shepherd.guide.seen.sales-order-gui", "2");
		localStorage.setItem("fiori.shepherd.guide.drafts", JSON.stringify({ [oTour.id]: oTour }));
	}, TOUR);
	await page.reload();
	await page.waitForSelector("#fioriShepherdGuideHeaderButton", { timeout: 60000 });
	await page.waitForTimeout(1000);

	// unit level: where a cell sits in its table, and the short forms of fillRows
	const unit = await page.evaluate(() => new Promise((resolve) => {
		sap.ui.require(["fiori/shepherd/guide/lib/TableFill"], (TableFill) => {
			const div = document.createElement("div");
			div.innerHTML = "<span id='A:1[3,2]_c'><input></span>";
			document.body.appendChild(div);
			const loc = TableFill.locate(div.querySelector("input"));
			div.remove();
			resolve({
				loc: loc && [loc.kind, loc.prefix, loc.row, loc.col, loc.suffix],
				text: TableFill.normalize("a\tb\n\nc;d").rows,
				arr: TableFill.normalize(["x", " ", "y"]).rows,
				none: TableFill.normalize([]),
				toText: TableFill.toText({ rows: [["a", "1"], ["b"]] })
			});
		});
	}));
	check(JSON.stringify(unit.loc) === JSON.stringify(["id", "A:1", 3, 2, "_c"]), `Cell id "A:1[3,2]_c" is row 3, column 2 (${unit.loc})`);
	check(JSON.stringify(unit.text) === JSON.stringify([["a", "b"], ["c", "d"]]), "Text rows: lines, Tab or ; between columns, empty lines left out");
	check(JSON.stringify(unit.arr) === JSON.stringify([["x"], ["y"]]) && unit.none === null, "List rows; an empty list is no fill step");
	check(unit.toText === "a; 1\nb", "Rows back to text for the editor");

	await page.evaluate(() => { window.location.hash = "#SalesDocument-createGui"; });
	await waitForStep("Items", 40000);
	await page.waitForTimeout(400);
	await page.screenshot({ path: `${SHOTS}/1-filling.png` });
	await waitForStep("More items", 20000);
	const after6 = await items();
	check(JSON.stringify(after6) === JSON.stringify(ROWS.map((r) => r.join(":"))), `6 rows filled in order over 2 pages (P+), Enter at the end: ${after6.join(", ")}`);
	const info = await guiFrame().evaluate(() => document.getElementById("tcinfo").textContent);
	check(/Entries 4 to 7/.test(info), `The table was paged down (${info})`);

	await page.waitForSelector("[data-shepherd-step-id='more'] .fioriGuideAutoDone", { timeout: 15000 });
	const doneText = await page.locator("[data-shepherd-step-id='more'] .fioriGuideAuto").textContent();
	check(/2 rows/.test(doneText), `Popup says how many rows were filled (${doneText})`);
	await page.screenshot({ path: `${SHOTS}/2-more-rows.png` });
	// no Enter in this step: what is on the screen now
	const screen = await guiFrame().evaluate(() => [1, 2, 3, 4].map((r) => document.getElementById(`M0:46:2:3B256:2:2[${r},2]_c`).value));
	// rows 1-3 (TG14-16) were skipped, TG17 went into row 4, then P+ and TG18 under it
	check(JSON.stringify(screen) === JSON.stringify(["TG17", "TG18", "", ""]), `Filled rows skipped, new rows below them, paged again (screen: ${screen.join(", ")})`);
	await next();

	await page.waitForSelector("[data-shepherd-step-id='plain'] .fioriGuideAutoDone", { timeout: 10000 });
	const plain = await guiFrame().evaluate(() => [document.getElementById("M0:46:::7:3").value, document.getElementById("M0:46:::8:3").value]);
	check(plain.join() === "P-1,P-2", `Plain HTML table: rows below the picked cell, same column (${plain})`);
	await next();
	await waitForStep("End");
	await guiFrame().evaluate(() => document.getElementById("M0:36::btn[11]").click());
	await page.waitForTimeout(300);
	const status = await guiFrame().evaluate(() => document.getElementById("wnd[0]/sbar").textContent);
	check(/8 items/.test(status), `Order saved with all 8 items (${status})`);
	await next();

	// editor: the step shows the rows, columns and the picked cell, and saves them back
	await toggleEditor(page);
	await page.waitForSelector("#fioriGuideEditor .sapMPage", { timeout: 20000 });
	await page.click("#fioriGuideEditor .sapMSlt");
	await page.click(".sapMSelectList li:has-text('VA01 items')");
	await page.waitForTimeout(800);
	const list = page.locator("#fioriGuideEditor .sapMList .sapMLIB");
	await list.nth(2).click();
	await page.waitForTimeout(400);
	check(/table rows/.test(await page.locator("#fioriGuideEditorDoer").textContent()), "Editor: doer 'The guide fills table rows'");
	const rowsText = await page.inputValue("#fioriGuideEditorRows-inner");
	check(rowsText.split("\n").length === 6 && rowsText.startsWith("TG11; 10"), `Editor: one line per row (${JSON.stringify(rowsText.slice(0, 20))}...)`);
	check(await page.inputValue("#fioriGuideEditorRowColumns-inner") === "2, 3", "Editor: columns 2, 3");
	await page.locator("#fioriGuideEditorRows").scrollIntoViewIfNeeded();
	await page.screenshot({ path: `${SHOTS}/3-editor.png` });
	await page.fill("#fioriGuideEditorRows-inner", "M1\t1\nM2\t2");
	await list.nth(3).click();
	await page.waitForTimeout(400);
	await page.click("#fioriGuideEditorSkipFilled");
	await page.waitForTimeout(200);
	await page.click("#fioriGuideEditorSave");
	await page.waitForTimeout(1200);
	const d = await page.evaluate(() => JSON.parse(localStorage.getItem("fiori.shepherd.guide.drafts") || "{}")["va01-items"]);
	check(d && JSON.stringify(d.steps[2].fillRows) === JSON.stringify({ rows: [["M1", "1"], ["M2", "2"]], columns: [2, 3], rowDelay: 50 }) && d.steps[2].pressEnter === true,
		`Saved: pasted rows, columns, hidden options kept (${d && JSON.stringify(d.steps[2].fillRows)})`);
	check(d && JSON.stringify(d.steps[3].fillRows) === JSON.stringify({ rows: [["TG17", "7"], ["TG18", "8"]], skipFilled: false }),
		`Saved: "skip filled rows" off (${d && JSON.stringify(d.steps[3].fillRows)})`);
	check(d && d.steps[0].fillValue === "VA01" && d.steps[1].autoClick === true, "Saved: other steps unchanged");
} catch (e) {
	failed = true;
	console.error(e);
	console.log(await page.evaluate(() => [...document.querySelectorAll(".fioriGuideAuto")].map((e) => e.textContent)));
	await page.screenshot({ path: `${SHOTS}/error.png` });
}
const relevant = errors.filter((e) => /shepherd|fiori\.shepherd\.guide|guide/i.test(e));
check(relevant.length === 0, "No plugin errors in the console" + (relevant.length ? ": " + relevant.join(" | ") : ""));
await browser.close();
process.exit(failed ? 1 : 0);
