/**
 * Starts the guide manager. Where the tour database, an optional deployed index.json and the
 * Launchpad are comes from config.json next to index.html (edit it on the server where the
 * manager is hosted), then from the URL parameters toursApi / toursUrl / flp, then from what
 * the author saved in Settings.
 */
sap.ui.define(["./Admin"], function (Admin) {
	"use strict";

	var oParams = new URLSearchParams(window.location.search);
	var oForced = {};
	[["toursApi", "toursApiUrl"], ["toursUrl", "toursUrl"], ["flp", "flpUrl"]].forEach(function (a) {
		if (oParams.has(a[0])) {
			oForced[a[1]] = oParams.get(a[0]);
		}
	});

	fetch(sap.ui.require.toUrl("fiori/guide/manager/config.json"), { cache: "no-store", headers: { Accept: "application/json" } })
		.then(function (oResponse) {
			return oResponse.ok ? oResponse.json() : {};
		}).catch(function () {
			return {};
		}).then(function (oConfig) {
			var oAdmin = new Admin({
				toursApiUrl: oConfig.toursApiUrl || "",
				toursUrl: oConfig.toursUrl || "",
				flpUrl: oConfig.flpUrl || "",
				user: "",
				forced: oForced
			});
			window.fioriGuideManager = oAdmin; // for tests and the browser console
			oAdmin.placeAt("content");
		});
});
