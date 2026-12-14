#!/usr/bin/env node
// Guide manager web server: `npm start`. No dependencies, Node 18 or newer.
//
// Serves the built app (manager/dist, or the folder this file is in when it was copied into the
// build). In the repository it builds the app first when there is no build yet.
//
// Environment variables (all optional):
//   PORT            port to listen on (default 8080)
//   HOST            address to listen on (default 0.0.0.0 = every interface)
//   TOURS_API_URL   n8n webhook base of the tour database (overrides config.json toursApiUrl)
//   FLP_URL         your Launchpad, for "Open in Launchpad" (overrides config.json flpUrl)
//   TOURS_URL       optional folder of a deployed index.json (overrides config.json toursUrl)
import http from "node:http";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { execSync } from "node:child_process";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

function findRoot() {
	if (existsSync(join(HERE, "index.html")) && existsSync(join(HERE, "resources"))) {
		return HERE; // copied into the build (deploy zip)
	}
	const sDist = join(HERE, "dist");
	if (!existsSync(join(sDist, "index.html"))) {
		const sBuild = join(HERE, "..", "scripts", "build-manager.mjs");
		if (!existsSync(sBuild)) {
			console.error("No build found next to server.mjs or in dist/.");
			process.exit(1);
		}
		console.log("No build yet: building the guide manager first (takes a minute)...");
		execSync(`node "${sBuild}"`, { stdio: "inherit", cwd: join(HERE, "..") });
	}
	return sDist;
}

const ROOT = resolve(findRoot());
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "0.0.0.0";
const ENV_CONFIG = { toursApiUrl: process.env.TOURS_API_URL, flpUrl: process.env.FLP_URL, toursUrl: process.env.TOURS_URL };

const TYPES = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".properties": "text/plain; charset=utf-8",
	".xml": "application/xml; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".gif": "image/gif",
	".jpg": "image/jpeg",
	".ico": "image/x-icon",
	".woff2": "font/woff2",
	".woff": "font/woff",
	".ttf": "font/ttf"
};

async function config() {
	let oFile = {};
	try {
		oFile = JSON.parse(await readFile(join(ROOT, "config.json"), "utf8"));
	} catch (e) {
		oFile = {};
	}
	const oOut = Object.assign({}, oFile);
	for (const [sKey, sValue] of Object.entries(ENV_CONFIG)) {
		if (sValue !== undefined) {
			oOut[sKey] = sValue;
		}
	}
	return oOut;
}

function send(res, iStatus, sType, vBody, mHeaders) {
	res.writeHead(iStatus, Object.assign({ "Content-Type": sType, "X-Content-Type-Options": "nosniff" }, mHeaders || {}));
	res.end(vBody);
}

const server = http.createServer(async (req, res) => {
	if (req.method !== "GET" && req.method !== "HEAD") {
		return send(res, 405, "text/plain", "Method not allowed", { Allow: "GET, HEAD" });
	}
	let sPath;
	try {
		sPath = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
	} catch (e) {
		return send(res, 400, "text/plain", "Bad request");
	}
	if (sPath === "/health") {
		return send(res, 200, "application/json", JSON.stringify({ ok: true }), { "Cache-Control": "no-store" });
	}
	if (sPath === "/config.json") {
		return send(res, 200, TYPES[".json"], JSON.stringify(await config(), null, 2), { "Cache-Control": "no-store" });
	}
	if (sPath === "/" || sPath === "") {
		sPath = "/index.html";
	}
	const sFile = resolve(join(ROOT, sPath));
	if (sFile !== ROOT && !sFile.startsWith(ROOT + sep)) {
		return send(res, 403, "text/plain", "Forbidden");
	}
	try {
		const oStat = await stat(sFile);
		if (!oStat.isFile() || /(^|[\\/])(server\.mjs|package\.json)$/.test(sFile)) {
			throw new Error("not a file");
		}
		const vBody = await readFile(sFile);
		// the UI5 runtime rarely changes; the app's own files and index.html always load fresh.
		// sap-ui-custom.js is the exception inside resources/: the self-contained build puts the app itself in it,
		// so caching it would keep showing the old app for a day after an upgrade.
		const bLongCache = sFile.startsWith(join(ROOT, "resources") + sep) && !/sap-ui-custom[^\\/]*\.js$/.test(sFile);
		send(res, 200, TYPES[extname(sFile).toLowerCase()] || "application/octet-stream", req.method === "HEAD" ? "" : vBody,
			{ "Cache-Control": bLongCache ? "public, max-age=86400" : "no-cache" });
	} catch (e) {
		send(res, 404, "text/plain", "Not found");
	}
});

server.listen(PORT, HOST, () => {
	console.log(`Guide manager running on http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}/ (serving ${ROOT})`);
});
for (const sSignal of ["SIGINT", "SIGTERM"]) {
	process.on(sSignal, () => server.close(() => process.exit(0)));
}
