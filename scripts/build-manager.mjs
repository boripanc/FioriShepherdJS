// Builds the guide manager (manager/) as a self-contained static web app in manager/dist:
// the app, the plugin modules it shares (copied from webapp/lib) and the OpenUI5 runtime it needs,
// so it can be hosted on any web server without the SAP system or a CDN.
//   node scripts/build-manager.mjs          copy the shared modules, then build
//   node scripts/build-manager.mjs --copy   only copy the shared modules (for npm run serve:manager)
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHARED = ["TourStore.js", "DraftStore.js", "TourTemplate.js", "Text.js", "editor/TourImport.js", "editor/ConditionForm.js", "editor/BranchForm.js"];
const target = join(ROOT, "manager/webapp/lib");

rmSync(target, { recursive: true, force: true });
for (const file of SHARED) {
	mkdirSync(dirname(join(target, file)), { recursive: true });
	cpSync(join(ROOT, "webapp/lib", file), join(target, file));
}
console.log(`build-manager: copied ${SHARED.length} shared modules to manager/webapp/lib`);

if (!process.argv.includes("--copy")) {
	execSync("npx ui5 build self-contained --all --clean-dest --dest dist", { cwd: join(ROOT, "manager"), stdio: "inherit" });
	prune(join(ROOT, "manager/dist"));
	// the server and a package.json go into the build, so on the web server: unzip, npm start
	cpSync(join(ROOT, "manager/server.mjs"), join(ROOT, "manager/dist/server.mjs"));
	writeFileSync(join(ROOT, "manager/dist/package.json"), JSON.stringify({
		name: "fiori-guide-manager",
		version: JSON.parse(readFileSync(join(ROOT, "manager/package.json"), "utf8")).version,
		private: true,
		type: "module",
		engines: { node: ">=18" },
		scripts: { start: "node server.mjs" }
	}, null, 2) + "\n");
	console.log("build-manager: manager/dist is ready: copy it to the server and run npm start there (or serve it with any web server)");
}

/** Drops debug sources, source maps, test files and themes other than Horizon from the build. */
function prune(sDir) {
	let iRemoved = 0;
	(function walk(sPath) {
		for (const sName of readdirSync(sPath)) {
			const sFull = join(sPath, sName);
			const bDir = statSync(sFull).isDirectory();
			const bTheme = bDir && /[\\/]themes$/.test(sPath) && !/^(base|sap_horizon)$/.test(sName);
			if (bTheme || (bDir && /^(test-resources|qunit|demokit|designtime)$/.test(sName)) ||
				(!bDir && (/\.map$/.test(sName) || /-dbg(\.[\w-]+)*\.(js|css)$/.test(sName)))) {
				rmSync(sFull, { recursive: true, force: true });
				iRemoved++;
			} else if (bDir) {
				walk(sFull);
			}
		}
	})(sDir);
	console.log(`build-manager: removed ${iRemoved} debug, map, test and theme entries`);
}
