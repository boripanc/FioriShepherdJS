/**
 * Reads tour JSON for the editor's Import dialog. Accepts what Export downloads and what
 * authors keep in files:
 *
 *   - a catalog { "tours": [ ... ] } (index.json, the Export download). Entries with their
 *     steps inline are imported as they are. Entries with a "url" instead take their steps
 *     from the file of that name, if the author selected it too.
 *   - one tour file { "steps": [ ... ] } (e.g. sales-order-gui.json). Without an id or title
 *     the file name is used; without an intent the tour belongs to the app the editor is in.
 *   - a plain array of tours.
 *
 * parse() returns { tours: [full tour with steps], problems: [text] }. It does not save.
 */
sap.ui.define([], function () {
	"use strict";

	// fields the database or the registry adds; they must not travel with an imported tour
	var DROP = ["source", "updatedAt", "updatedBy", "url"];

	function baseName(sPath) {
		return String(sPath || "").split(/[\\/]/).pop();
	}

	function slug(s) {
		return String(s || "").toLowerCase().normalize("NFKD").replace(/[^\w]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
	}

	/** "sales-order-gui.json" -> "Sales order gui" */
	function titleFromName(sName) {
		var s = baseName(sName).replace(/\.json$/i, "").replace(/[-_.]+/g, " ").trim();
		return s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
	}

	function isObject(o) {
		return !!o && typeof o === "object" && !Array.isArray(o);
	}

	function clean(oTour) {
		var oOut = Object.assign({}, oTour);
		DROP.forEach(function (sKey) {
			delete oOut[sKey];
		});
		return oOut;
	}

	/**
	 * @param {Array<{name: string, text: string}>} aSources selected files and/or pasted text (name "")
	 * @param {{intent: string}} [oContext] app the editor is in, for tours that name none
	 * @param {function(string, Array=): string} [fnText] i18n lookup for problem texts
	 */
	function parse(aSources, oContext, fnText) {
		var t = fnText || function (sKey, aArgs) {
			return sKey + (aArgs ? " " + aArgs.join(" ") : "");
		};
		var aProblems = [];
		var aParsed = [];
		(aSources || []).forEach(function (oSource) {
			var sText = String(oSource.text || "").replace(/^﻿/, "").trim();
			if (!sText) {
				return;
			}
			var sLabel = oSource.name || t("editor.importPasted");
			try {
				aParsed.push({ name: oSource.name || "", label: sLabel, data: JSON.parse(sText) });
			} catch (e) {
				aProblems.push(t("editor.importNotJson", [sLabel, e.message]));
			}
		});

		// tour files by name, so catalog entries with a "url" can find their steps
		var mFiles = {};
		aParsed.forEach(function (oFile) {
			if (oFile.name && isObject(oFile.data) && Array.isArray(oFile.data.steps)) {
				mFiles[baseName(oFile.name).toLowerCase()] = oFile;
			}
		});
		var mUsedFiles = {};
		var aTours = [];

		function addEntry(oEntry, sLabel) {
			if (!isObject(oEntry)) {
				aProblems.push(t("editor.importNoTour", [sLabel]));
				return;
			}
			var oTour = oEntry;
			if (!Array.isArray(oEntry.steps)) {
				var oFile = oEntry.url ? mFiles[baseName(oEntry.url).toLowerCase()] : null;
				if (!oFile) {
					aProblems.push(oEntry.url ? t("editor.importNeedsFile", [oEntry.id || sLabel, baseName(oEntry.url)])
						: t("editor.importNoSteps", [oEntry.id || sLabel]));
					return;
				}
				mUsedFiles[baseName(oFile.name).toLowerCase()] = true;
				// the catalog entry wins over the file, as in TourRegistry.loadTour
				oTour = Object.assign({}, oFile.data, oEntry, { steps: oFile.data.steps });
			}
			aTours.push({ tour: oTour, label: sLabel });
		}

		aParsed.forEach(function (oFile) {
			var oData = oFile.data;
			if (isObject(oData) && Array.isArray(oData.tours)) {
				oData.tours.forEach(function (oEntry) {
					addEntry(oEntry, oFile.label);
				});
			} else if (Array.isArray(oData)) {
				oData.forEach(function (oEntry) {
					addEntry(oEntry, oFile.label);
				});
			}
		});
		aParsed.forEach(function (oFile) {
			var oData = oFile.data;
			if (isObject(oData) && Array.isArray(oData.steps)) {
				if (!mUsedFiles[baseName(oFile.name).toLowerCase()] || !oFile.name) {
					aTours.push({ tour: oData, label: oFile.label, fileName: oFile.name });
				}
			} else if (!(isObject(oData) && Array.isArray(oData.tours)) && !Array.isArray(oData)) {
				aProblems.push(t("editor.importNoTour", [oFile.label]));
			}
		});

		var mById = {};
		var aOut = [];
		aTours.forEach(function (oItem) {
			var oTour = clean(oItem.tour);
			var aSteps = (oTour.steps || []).filter(isObject);
			if (!aSteps.length) {
				aProblems.push(t("editor.importNoSteps", [oTour.id || oItem.label]));
				return;
			}
			oTour.steps = aSteps;
			var sFromName = oItem.fileName ? titleFromName(oItem.fileName) : "";
			if (!oTour.title) {
				oTour.title = sFromName || oTour.id || t("editor.importUntitled");
			}
			if (!oTour.id) {
				var sTitle = typeof oTour.title === "object" ? oTour.title.en || oTour.title[Object.keys(oTour.title)[0]] : oTour.title;
				oTour.id = slug(oItem.fileName ? baseName(oItem.fileName).replace(/\.json$/i, "") : sTitle) || "tour-" + Date.now();
			}
			oTour.id = String(oTour.id);
			if (!oTour.intent && !oTour.appId) {
				oTour.intent = (oContext && oContext.intent) || "Shell-home";
			}
			oTour.version = Number(oTour.version) || 1;
			if (mById[oTour.id] !== undefined) {
				aOut[mById[oTour.id]] = oTour; // the same tour twice: the later one wins
			} else {
				mById[oTour.id] = aOut.length;
				aOut.push(oTour);
			}
		});
		return { tours: aOut, problems: aProblems };
	}

	return { parse: parse };
});
