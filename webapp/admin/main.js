/**
 * Starts the guide manager: works out where the tour database, the deployed index.json and
 * the Launchpad are (plugin manifest defaults, then URL parameters toursApi / toursUrl / flp),
 * and who the user is (SAP user from the Launchpad start-up service, when there is one).
 */
sap.ui.define(["./Admin"], function (Admin) {
	"use strict";

	function fetchJson(sUrl) {
		return fetch(sUrl, { credentials: "same-origin", headers: { Accept: "application/json" } }).then(function (oResponse) {
			if (!oResponse.ok) {
				throw new Error("HTTP " + oResponse.status);
			}
			return oResponse.json();
		});
	}

	var oParams = new URLSearchParams(window.location.search);
	var bAbap = /\/sap\/bc\/ui5_ui5\//.test(window.location.pathname);
	var oForced = {};
	[["toursApi", "toursApiUrl"], ["toursUrl", "toursUrl"], ["flp", "flpUrl"]].forEach(function (a) {
		if (oParams.has(a[0])) {
			oForced[a[1]] = oParams.get(a[0]);
		}
	});

	var pManifest = fetchJson(sap.ui.require.toUrl("fiori/shepherd/guide/manifest.json")).catch(function () {
		return {};
	});
	var pUser = bAbap ? fetchJson("/sap/bc/ui2/start_up?shellType=FLP&depth=0").then(function (o) {
		return (o && o.id) || "";
	}).catch(function () {
		return "";
	}) : Promise.resolve("");

	Promise.all([pManifest, pUser]).then(function (aResults) {
		var oConfig = ((aResults[0]["sap.ui5"] || {}).config || {}).fioriGuide || {};
		var oAdmin = new Admin({
			toursApiUrl: oConfig.toursApiUrl || "",
			toursUrl: oConfig.toursUrl || sap.ui.require.toUrl("fiori/shepherd/guide/tours") + "/",
			flpUrl: bAbap ? window.location.origin + "/sap/bc/ui2/flp" : sap.ui.require.toUrl("fiori/shepherd/guide/test/flpSandbox.html"),
			user: aResults[1],
			forced: oForced
		});
		window.fioriGuideManager = oAdmin; // for tests and the browser console
		oAdmin.placeAt("content");
	});
});
