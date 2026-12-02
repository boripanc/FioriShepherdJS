/**
 * Where the guide manager gets guides from and puts them, the same places the plugin and its
 * editor use:
 *   - the tour database (n8n, TourStore): published guides every user gets
 *   - drafts in this browser (DraftStore, localStorage): shared with the editor in the
 *     Launchpad when the manager is opened from the same server (it is part of the same BSP)
 *   - the deployed catalog file (index.json next to the plugin, or config toursUrl): read only
 */
sap.ui.define([
	"../lib/TourStore",
	"../lib/DraftStore",
	"../lib/TourTemplate",
	"../lib/Text"
], function (TourStore, DraftStore, TourTemplate, Text) {
	"use strict";

	function fetchJson(sUrl) {
		return fetch(sUrl, { credentials: "same-origin", headers: { Accept: "application/json" }, cache: "no-store" }).then(function (oResponse) {
			if (!oResponse.ok) {
				throw new Error("HTTP " + oResponse.status + " for " + sUrl);
			}
			return oResponse.json();
		});
	}

	function GuideSource(oConfig) {
		this._oStore = new TourStore(oConfig.toursApiUrl);
		this._sToursUrl = String(oConfig.toursUrl || "").replace(/\/?$/, "/");
		this._mFiles = {};
		this._mDb = {};
	}

	GuideSource.prototype.isDatabaseEnabled = function () {
		return this._oStore.isEnabled();
	};

	GuideSource.prototype._loadFileIndex = function () {
		if (!this._sToursUrl || this._sToursUrl === "/") {
			return Promise.resolve([]);
		}
		return fetchJson(this._sToursUrl + "index.json").then(function (oData) {
			return ((oData && oData.tours) || []).filter(function (oTour) {
				return oTour && oTour.id;
			});
		}).catch(function () {
			return [];
		});
	};

	/**
	 * Every guide and template with where it is. Resolves { rows, dbError }.
	 * A row: { id, entry (what is shown), db, draft, file, status }
	 */
	GuideSource.prototype.list = function () {
		var that = this;
		var pDb = this._oStore.isEnabled() ? this._oStore.list().then(function (a) {
			return { tours: a };
		}, function (oError) {
			return { tours: [], error: oError };
		}) : Promise.resolve({ tours: [] });
		return Promise.all([pDb, this._loadFileIndex()]).then(function (aResults) {
			var mRows = {};
			var aOrder = [];
			function row(sId) {
				if (!mRows[sId]) {
					mRows[sId] = { id: sId };
					aOrder.push(sId);
				}
				return mRows[sId];
			}
			that._mDb = {};
			that._mFiles = {};
			aResults[0].tours.forEach(function (oTour) {
				that._mDb[oTour.id] = oTour;
				row(oTour.id).db = oTour;
			});
			aResults[1].forEach(function (oTour) {
				that._mFiles[oTour.id] = oTour;
				row(oTour.id).file = oTour;
			});
			DraftStore.list().forEach(function (oTour) {
				if (oTour && oTour.id) {
					row(oTour.id).draft = oTour;
				}
			});
			var aRows = aOrder.map(function (sId) {
				var oRow = mRows[sId];
				oRow.entry = oRow.draft || oRow.db || oRow.file;
				oRow.status = GuideSource.statusOf(oRow);
				return oRow;
			});
			return { rows: aRows, dbError: aResults[0].error || null };
		});
	};

	/** published / changed / draft / file */
	GuideSource.statusOf = function (oRow) {
		if (oRow.db) {
			return oRow.draft ? "changed" : "published";
		}
		if (oRow.draft) {
			return "draft";
		}
		return "file";
	};

	/** The full published (or deployed) guide, without the draft. */
	GuideSource.prototype.loadPublished = function (sId) {
		var that = this;
		var oDb = this._mDb[sId];
		if (oDb) {
			return this._oStore.get(sId).then(function (oTour) {
				var oOut = Object.assign({}, oTour, { version: oDb.version || oTour.version || 1 });
				delete oOut.source;
				return oOut;
			});
		}
		var oFile = this._mFiles[sId];
		if (!oFile) {
			return Promise.resolve(null);
		}
		if (Array.isArray(oFile.steps)) {
			return Promise.resolve(Object.assign({}, oFile));
		}
		if (!oFile.url) {
			return Promise.resolve(null);
		}
		var sUrl = new URL(oFile.url, new URL(this._sToursUrl, window.location.href)).toString();
		return fetchJson(sUrl).then(function (oData) {
			var oOut = Object.assign({}, oData, oFile, { steps: oData.steps || [] });
			delete oOut.url;
			return oOut;
		}).catch(function () {
			return that._mFiles[sId] ? Object.assign({}, oFile, { steps: [] }) : null;
		});
	};

	/** The guide as the author edits it: the draft if there is one, else the published one. */
	GuideSource.prototype.load = function (sId) {
		var oDraft = DraftStore.get(sId);
		if (oDraft) {
			var oCopy = JSON.parse(JSON.stringify(oDraft));
			delete oCopy.isDraft;
			return Promise.resolve(oCopy);
		}
		return this.loadPublished(sId);
	};

	/** Live catalog entry in the database right now (no cache), or null. */
	GuideSource.prototype.liveEntry = function (sId) {
		if (!this._oStore.isEnabled()) {
			return Promise.resolve(null);
		}
		return this._oStore.list().then(function (aTours) {
			return aTours.filter(function (oTour) {
				return oTour.id === sId;
			})[0] || null;
		});
	};

	GuideSource.prototype.isPublished = function (sId) {
		return !!this._mDb[sId];
	};

	GuideSource.prototype.isDeployed = function (sId) {
		return !!this._mFiles[sId];
	};

	GuideSource.prototype.hasDraft = function (sId) {
		return !!DraftStore.get(sId);
	};

	GuideSource.prototype.saveDraft = function (oDef) {
		DraftStore.save(clean(oDef));
	};

	GuideSource.prototype.removeDraft = function (sId) {
		DraftStore.remove(sId);
	};

	/** Publishes for every user and drops the local draft. */
	GuideSource.prototype.publish = function (oDef, sUser) {
		var oTour = clean(oDef);
		return this._oStore.save(oTour, sUser).then(function (oResult) {
			DraftStore.remove(oTour.id);
			return oResult;
		});
	};

	GuideSource.prototype.unpublish = function (sId, sUser) {
		return this._oStore.remove(sId, sUser);
	};

	/** Every guide with its steps (for Export all and the template list). */
	GuideSource.prototype.loadAll = function (aIds) {
		var that = this;
		return Promise.all(aIds.map(function (sId) {
			return that.load(sId).catch(function () {
				return null;
			});
		})).then(function (aTours) {
			return aTours.filter(Boolean);
		});
	};

	/** Fields the database or the registry adds; they don't belong in the stored guide. */
	function clean(oDef) {
		var oOut = JSON.parse(JSON.stringify(oDef));
		["source", "isDraft", "updatedAt", "updatedBy", "url"].forEach(function (k) {
			delete oOut[k];
		});
		return oOut;
	}

	GuideSource.clean = clean;
	GuideSource.titleOf = function (oTour) {
		return Text.resolve(oTour && oTour.title) || (oTour && oTour.id) || "";
	};
	GuideSource.isTemplate = TourTemplate.isTemplate;

	return GuideSource;
});
