/*!
 * Fiori Guided Tours - SAP Fiori Launchpad plugin powered by ShepherdJS.
 *
 * The plugin is started once by the Launchpad. It
 *   1. reads the tour catalog (tours/index.json, or a URL from the plugin configuration),
 *   2. watches which app the user is in (intent, app id and in-app route),
 *   3. shows a "Guided Tour" button in the shell header when tours exist for that app,
 *   4. auto-starts a tour the first time a user opens the app (optional),
 *   5. lets apps start tours themselves through the UI5 EventBus,
 *   6. offers a point-and-click tour editor to authors (lib/editor, loaded on demand),
 *   7. keeps a tour going when it moves on to another app or the page is reloaded (TourSession).
 */
sap.ui.define([
	"sap/ui/core/Component",
	"sap/base/Log",
	"./lib/TourRegistry",
	"./lib/TourRunner",
	"./lib/AppContext",
	"./lib/SeenStore",
	"./lib/Text",
	"./lib/DraftStore",
	"./lib/TourStore",
	"./lib/TourSession",
	"./lib/AppMatch",
	"./lib/StartPage",
	"./lib/TourTemplate"
], function (Component, Log, TourRegistry, TourRunner, AppContext, SeenStore, Text, DraftStore, TourStore, TourSession, AppMatch, StartPage, TourTemplate) {
	"use strict";

	var LOG_COMPONENT = "fiori.shepherd.guide";
	var HEADER_BUTTON_ID = "fioriShepherdGuideHeaderButton";
	var EDITOR_ENTRY_ID = "fioriShepherdGuideEditorEntry";
	var EVENT_CHANNEL = "fiori.shepherd.guide";

	/** What is kept of a tour to go on later (catalog entries may carry more). */
	function sessionDef(oDef) {
		var oSaved = Object.assign({}, oDef);
		delete oSaved.isDraft;
		return oSaved;
	}

	/**
	 * Calls a shell API method without letting a Launchpad error break the guide (some shell
	 * versions throw from header item visibility calls while they switch state).
	 */
	function safeCall(oObject, sMethod, aArgs) {
		try {
			if (oObject && typeof oObject[sMethod] === "function") {
				var vResult = oObject[sMethod].apply(oObject, aArgs || []);
				if (vResult && typeof vResult.catch === "function") {
					vResult.catch(function (oError) {
						Log.warning("Launchpad call " + sMethod + " failed", oError, LOG_COMPONENT);
					});
				}
			}
		} catch (oError) {
			Log.warning("Launchpad call " + sMethod + " failed", oError, LOG_COMPONENT);
		}
	}

	function getContainer() {
		return sap.ui.require("sap/ushell/Container") || (window.sap && sap.ushell && sap.ushell.Container);
	}

	return Component.extend("fiori.shepherd.guide.Component", {
		metadata: {
			manifest: "json"
		},

		init: function () {
			if (Component.prototype.init) {
				Component.prototype.init.apply(this, arguments);
			}

			this._oConfig = this._readConfig();
			this._oBundle = this.getModel("i18n").getResourceBundle();
			this._oStore = new TourStore(this._oConfig.toursApiUrl);
			this._oRegistry = new TourRegistry(this._oConfig.toursUrl, this._oStore);
			this._oRunner = new TourRunner({ bundle: this._oBundle, getUserId: this._getUserId.bind(this) });
			this._aCurrentTours = [];
			this._aAllTours = [];
			this._iContextSeq = 0;

			this._oHeaderItemReady = this._oConfig.showHeaderButton
				? this._createHeaderButton().catch(function (oError) {
					Log.error("Could not create the guided tour header button", oError, LOG_COMPONENT);
				})
				: Promise.resolve();

			// the editor is an entry in the Guided Tour menu, for the users allowed to edit
			this._bEditorEnabled = false;
			this._oEditorReady = this._isEditorEnabled().then(function (bEnabled) {
				this._bEditorEnabled = bEnabled;
				if (bEnabled) {
					// the author sees their unpublished drafts like normal tours
					this._oRegistry.setOverlay(DraftStore.list);
					this._refreshContext();
				}
				return bEnabled;
			}.bind(this));

			this._onHashChange = this._refreshContext.bind(this);
			window.addEventListener("hashchange", this._onHashChange);
			this._attachAppLoaded();

			var oEventBus = sap.ui.getCore().getEventBus();
			oEventBus.subscribe(EVENT_CHANNEL, "start", this._onStartRequested, this);
			oEventBus.subscribe(EVENT_CHANNEL, "reset", this._onResetRequested, this);

			this._refreshContext();
		},

		exit: function () {
			window.removeEventListener("hashchange", this._onHashChange);
			var oEventBus = sap.ui.getCore().getEventBus();
			oEventBus.unsubscribe(EVENT_CHANNEL, "start", this._onStartRequested, this);
			oEventBus.unsubscribe(EVENT_CHANNEL, "reset", this._onResetRequested, this);
			this._oRunner.cancel();
			if (this._oActionSheet) {
				this._oActionSheet.destroy();
			}
		},

		/* ------------------------------------------------------------------ */
		/* Configuration                                                       */
		/* ------------------------------------------------------------------ */

		/**
		 * Merges the defaults from manifest.json (sap.ui5/config/fioriGuide) with the plugin
		 * configuration the Launchpad passes in (target mapping parameters on ABAP,
		 * "config" of the plugin in the sandbox / CDM site on BTP).
		 */
		_readConfig: function () {
			var oDefaults = this.getManifestEntry("/sap.ui5/config/fioriGuide") || {};
			var oComponentData = this.getComponentData() || {};
			var oFlpConfig = oComponentData.config || {};
			var oConfig = Object.assign({}, oDefaults);

			Object.keys(oFlpConfig).forEach(function (sKey) {
				var vValue = oFlpConfig[sKey];
				// ABAP target mapping parameters arrive as strings
				if (vValue === "true") {
					vValue = true;
				} else if (vValue === "false") {
					vValue = false;
				}
				oConfig[sKey] = vValue;
			});

			if (!oConfig.toursUrl) {
				oConfig.toursUrl = sap.ui.require.toUrl("fiori/shepherd/guide/tours");
			}
			return oConfig;
		},

		/* ------------------------------------------------------------------ */
		/* Header button                                                       */
		/* ------------------------------------------------------------------ */

		_createHeaderButton: function () {
			var that = this;
			return this._createHeaderItem({
				id: HEADER_BUTTON_ID,
				icon: "sap-icon://learning-assistant",
				tooltip: this._oBundle.getText("headerButtonTooltip"),
				text: this._oBundle.getText("headerButtonTooltip"),
				ariaLabel: this._oBundle.getText("headerButtonTooltip"),
				press: function (oEvent) {
					that._onHeaderButtonPress(oEvent);
				}
			}).then(function (oItem) {
				that._fnShowButton = oItem.show;
				that._fnHideButton = oItem.hide;
				that._updateButtonVisibility();
			});
		},

		/**
		 * Adds a button to the end of the shell header.
		 * @returns {Promise<{show: function, hide: function}>}
		 */
		_createHeaderItem: function (oProps) {
			var that = this;
			var oContainer = getContainer();

			// Preferred API (newer UI5 versions): Extension service
			return oContainer.getServiceAsync("Extension").then(function (oExtension) {
				return oExtension.createHeaderItem(oProps, { position: "end" }).then(function (oItem) {
					return {
						show: function () {
							safeCall(oItem, "showOnHome");
							safeCall(oItem, "showForAllApps");
						},
						hide: function () {
							safeCall(oItem, "hideOnHome");
							safeCall(oItem, "hideForAllApps");
						}
					};
				});
			}, function () {
				// Fallback for older Launchpads: renderer API
				return that._getRenderer().then(function (oRenderer) {
					oRenderer.addHeaderEndItem("sap.ushell.ui.shell.ShellHeadItem", oProps, true, false);
					return {
						show: function () {
							safeCall(oRenderer, "showHeaderEndItem", [[oProps.id], false]);
						},
						hide: function () {
							safeCall(oRenderer, "hideHeaderEndItem", [[oProps.id], false]);
						}
					};
				});
			});
		},

		_getRenderer: function () {
			var oContainer = getContainer();
			return new Promise(function (resolve) {
				var oRenderer = oContainer.getRenderer && oContainer.getRenderer("fiori2");
				if (oRenderer) {
					resolve(oRenderer);
					return;
				}
				var fnOnCreated = function (oEvent) {
					oContainer.detachRendererCreatedEvent(fnOnCreated);
					resolve(oEvent.getParameter("renderer"));
				};
				oContainer.attachRendererCreatedEvent(fnOnCreated);
			});
		},

		/**
		 * Shows or hides the Guided Tour button. Only calls the shell when the visibility changes:
		 * some Launchpads throw when an item that is already visible is shown again (e.g. right
		 * after a guide ends, while the shell is switching state).
		 */
		_updateButtonVisibility: function () {
			if (!this._fnShowButton) {
				return;
			}
			var bShow = this._aCurrentTours.length > 0 || !!this._getPausedTour() || this._otherTours().length > 0
				|| this._bEditorEnabled || !this._oConfig.hideButtonWithoutTours;
			if (bShow === this._bButtonShown) {
				return;
			}
			this._bButtonShown = bShow;
			if (bShow) {
				this._fnShowButton();
			} else {
				this._fnHideButton();
			}
		},

		/**
		 * Guides that can be started from anywhere but don't belong to this page ("All guides").
		 * Config showAllTours: false turns the list off; a tour with listed: false is never in it.
		 */
		_otherTours: function () {
			if (this._oConfig.showAllTours === false) {
				return [];
			}
			var mHere = {};
			this._aCurrentTours.forEach(function (oTour) {
				mHere[oTour.id] = true;
			});
			return this._aAllTours.filter(function (oTour) {
				// only guides the plugin can take the user to (a start page, or an intent without wildcards)
				return !mHere[oTour.id] && oTour.listed !== false && !!(oTour.start || AppMatch.hashOf(oTour));
			});
		},

		_onHeaderButtonPress: function (oEvent) {
			var aTours = this._aCurrentTours;
			var oPaused = this._getPausedTour();
			var bOthers = this._otherTours().length > 0;
			if (oPaused || aTours.length > 1 || (aTours.length === 1 && bOthers) || this._bEditorEnabled) {
				this._openTourChooser(oEvent.getSource(), aTours, oPaused, bOthers);
				return;
			}
			if (aTours.length === 1) {
				this.startTour(aTours[0]);
				return;
			}
			if (bOthers) {
				this.openAllGuides();
				return;
			}
			sap.ui.require(["sap/m/MessageToast"], function (MessageToast) {
				MessageToast.show(this._oBundle.getText("noTours"));
			}.bind(this));
		},

		/** A searchable list of every guide; the chosen one takes the user to its start page. */
		openAllGuides: function () {
			var that = this;
			sap.ui.require(["sap/m/SelectDialog", "sap/m/StandardListItem", "sap/ui/model/json/JSONModel",
				"sap/ui/model/Filter", "sap/ui/model/FilterOperator"], function (SelectDialog, StandardListItem, JSONModel, Filter, FilterOperator) {
				var aItems = that._aCurrentTours.concat(that._otherTours()).map(function (oTour) {
					var sWhere = oTour.start ? StartPage.splitHash(StartPage.parse(oTour.start).hash).intent
						: AppMatch.labelOf(oTour);
					return {
						id: oTour.id,
						title: Text.resolve(oTour.title) || oTour.id,
						description: sWhere ? that._oBundle.getText("startsIn", [sWhere]) : ""
					};
				});
				if (that._oAllGuidesDialog) {
					that._oAllGuidesDialog.destroy();
				}
				var fnSearch = function (oEvent) {
					var sValue = oEvent.getParameter("value") || "";
					oEvent.getSource().getBinding("items").filter(sValue ? [new Filter({
						filters: [new Filter("title", FilterOperator.Contains, sValue), new Filter("description", FilterOperator.Contains, sValue)],
						and: false
					})] : []);
				};
				that._oAllGuidesDialog = new SelectDialog("fioriShepherdGuideAllGuidesDialog", {
					title: that._oBundle.getText("allGuidesTitle"),
					noDataText: that._oBundle.getText("noTours"),
					items: {
						path: "/items",
						template: new StandardListItem({ title: "{title}", description: "{description}", icon: "sap-icon://learning-assistant", type: "Active" })
					},
					search: fnSearch,
					liveChange: fnSearch,
					confirm: function (oEvent) {
						var oItem = oEvent.getParameter("selectedItem");
						if (oItem) {
							that.startTour(oItem.getBindingContext().getProperty("id"));
						}
					}
				});
				that._oAllGuidesDialog.setModel(new JSONModel({ items: aItems }));
				that._oAllGuidesDialog.open();
			});
		},

		_openTourChooser: function (oSource, aTours, oPaused, bOthers) {
			var that = this;
			sap.ui.require(["sap/m/ActionSheet", "sap/m/Button"], function (ActionSheet, Button) {
				if (that._oActionSheet) {
					that._oActionSheet.destroy();
				}
				var aButtons = aTours.map(function (oTour) {
					return new Button({
						text: Text.resolve(oTour.title) || oTour.id,
						icon: oTour.icon || "sap-icon://learning-assistant",
						press: function () {
							that.startTour(oTour);
						}
					});
				});
				if (oPaused) {
					aButtons.unshift(new Button("fioriShepherdGuideContinue", {
						text: that._oBundle.getText("continueTour", [
							Text.resolve(oPaused.def.title) || oPaused.def.id,
							oPaused.index + 1,
							oPaused.def.steps.length
						]),
						icon: "sap-icon://media-play",
						type: "Emphasized",
						press: function () {
							that.continueTour();
						}
					}));
					aButtons.push(new Button("fioriShepherdGuideEndPaused", {
						text: that._oBundle.getText("endPausedTour"),
						icon: "sap-icon://decline",
						press: function () {
							TourSession.clear();
							that._updateButtonVisibility();
						}
					}));
				}
				if (bOthers) {
					aButtons.push(new Button("fioriShepherdGuideAllGuides", {
						text: that._oBundle.getText("allGuides"),
						icon: "sap-icon://search",
						press: function () {
							that.openAllGuides();
						}
					}));
				}
				if (that._bEditorEnabled) {
					var bOpen = !!(that._oEditor && that._oEditor.isOpen());
					aButtons.push(new Button(EDITOR_ENTRY_ID, {
						text: that._oBundle.getText(bOpen ? "editorClose" : "editorOpen"),
						icon: bOpen ? "sap-icon://decline" : "sap-icon://edit",
						press: function () {
							that.openEditor();
						}
					}));
					if (that._oConfig.guideManagerUrl) {
						aButtons.push(new Button("fioriShepherdGuideManagerEntry", {
							text: that._oBundle.getText("guideManager"),
							icon: "sap-icon://list",
							press: function () {
								that.openGuideManager();
							}
						}));
					}
				}
				that._oActionSheet = new ActionSheet({
					title: that._oBundle.getText("chooseTour"),
					showCancelButton: true,
					placement: "Bottom",
					buttons: aButtons
				});
				that._oActionSheet.openBy(oSource);
			});
		},

		/* ------------------------------------------------------------------ */
		/* App context tracking                                                */
		/* ------------------------------------------------------------------ */

		_attachAppLoaded: function () {
			var that = this;
			getContainer().getServiceAsync("AppLifeCycle").then(function (oAppLifeCycle) {
				that._oAppLifeCycle = oAppLifeCycle;
				oAppLifeCycle.attachAppLoaded(function () {
					that._refreshContext();
				});
				that._refreshContext();
			}).catch(function (oError) {
				Log.warning("AppLifeCycle service not available; matching by URL hash only", oError, LOG_COMPONENT);
			});
		},

		_refreshContext: function () {
			var that = this;
			var iSeq = ++this._iContextSeq;
			var oContext = AppContext.fromHash(window.location.hash, this._oAppLifeCycle);
			var oPrevious = this._oContext;

			// a step that belongs to another app pauses the tour (in-app navigation keeps it running)
			this._oRunner.notifyContext(oContext);
			if (this._oEditor && this._oEditor.isOpen() && (!oPrevious || oPrevious.intent !== oContext.intent)) {
				this._oContext = oContext;
				this._oEditor.refreshContext();
			}

			Promise.all([this._oRegistry.findTours(oContext), this._oRegistry.loadAll()]).then(function (aResults) {
				var aTours = aResults[0];
				if (iSeq !== that._iContextSeq) {
					return; // the user navigated on in the meantime
				}
				// templates are for authors only: never offered or started for users
				var fnNoTemplate = function (oTour) {
					return !TourTemplate.isTemplate(oTour);
				};
				aTours = aTours.filter(fnNoTemplate);
				that._oContext = oContext;
				that._aCurrentTours = aTours;
				that._aAllTours = aResults[1].filter(fnNoTemplate);
				that._oHeaderItemReady.then(that._updateButtonVisibility.bind(that));
				// a tour the user is in the middle of goes first; never auto-start another one then
				if (!that._maybeResume(oContext) && !that._getPausedTour()) {
					that._maybeAutoStart(aTours);
				}
			});
		},

		/** Where the user is right now (the hash changes before the app is loaded). */
		_currentContext: function () {
			return AppContext.fromHash(window.location.hash, this._oAppLifeCycle);
		},

		/** The tour the user is in the middle of (paused or running), or null. */
		_getPausedTour: function () {
			if (this._oRunner.isBusy()) {
				return null;
			}
			return TourSession.load(this._oConfig.resumeMinutes);
		},

		/**
		 * Goes on with a tour that was paused (other app) or interrupted (page reload) when the
		 * user is now in the app of its next step.
		 * @returns {boolean} true when the tour goes on
		 */
		_maybeResume: function (oContext) {
			var oState = this._getPausedTour();
			if (!oState) {
				return false;
			}
			if (oState.pendingStart) {
				// the guide was started elsewhere: begin once the user is on its start page
				if (!StartPage.isAt(oState.def.start)) {
					return false;
				}
				this._runTour(oState.def, { startAt: 0, resumed: true, preview: oState.preview, parent: oState.parent });
				return true;
			}
			var iIndex = TourRunner.resumeIndex(oState.def, oState.index, oContext);
			if (iIndex < 0) {
				return false;
			}
			this._runTour(oState.def, { startAt: iIndex, resumed: true, preview: oState.preview, values: oState.values,
				parent: oState.parent });
			return true;
		},

		/**
		 * Goes on with the paused tour: right here when it belongs to this app, otherwise opens
		 * the app of its next step (when the tour says which one).
		 */
		continueTour: function () {
			var that = this;
			var oState = this._getPausedTour();
			if (!oState) {
				return;
			}
			if (this._maybeResume(this._currentContext())) {
				return;
			}
			if (oState.def.start && (oState.pendingStart || oState.index === 0)) {
				StartPage.go(oState.def.start); // the guide begins once its start page is open
				return;
			}
			var oApp = TourRunner.stepApps(oState.def)[oState.index];
			var sHash = AppMatch.hashOf(oApp);
			if (sHash) {
				window.location.hash = sHash; // the tour goes on once the app is open
				return;
			}
			sap.ui.require(["sap/m/MessageToast"], function (MessageToast) {
				MessageToast.show(that._oBundle.getText("openAppToContinue", [AppMatch.labelOf(oApp)]));
			});
		},

		_maybeAutoStart: function (aTours) {
			// never interrupt a running tour or an author who is editing
			if (this._oRunner.isBusy() || (this._oEditor && this._oEditor.isOpen())) {
				return;
			}
			var oGlobalAutoStart = this._oConfig.autoStart;
			var oTour = aTours.find(function (oCandidate) {
				var bAuto = oCandidate.autoStart !== undefined ? oCandidate.autoStart : oGlobalAutoStart;
				return bAuto && !SeenStore.hasSeen(oCandidate);
			});
			if (oTour) {
				// give the app a moment to render its first screen
				setTimeout(this.startTour.bind(this, oTour, { auto: true }), this._oConfig.autoStartDelay || 1000);
			}
		},

		/* ------------------------------------------------------------------ */
		/* Tour editor                                                         */
		/* ------------------------------------------------------------------ */

		/**
		 * Who gets the editor entry in the Guided Tour menu:
		 * enableEditor: true (default), false (never) or "url" (only with ?fiori-guide-editor=true
		 * in the Launchpad URL). With true, editorUsers can limit it to some SAP user IDs
		 * (comma-separated, case-insensitive); empty or "*" means every user.
		 */
		_isEditorEnabled: function () {
			var vSetting = this._oConfig.enableEditor === undefined ? true : this._oConfig.enableEditor;
			if (vSetting === false) {
				return Promise.resolve(false);
			}
			if (vSetting === "url") {
				try {
					return Promise.resolve(new URLSearchParams(window.location.search).get("fiori-guide-editor") === "true");
				} catch (e) {
					return Promise.resolve(false);
				}
			}
			var aUsers = String(this._oConfig.editorUsers || "").split(/[\s,;]+/).filter(Boolean).map(function (s) {
				return s.toUpperCase();
			});
			if (aUsers.length === 0 || aUsers.indexOf("*") >= 0) {
				return Promise.resolve(true);
			}
			return getContainer().getServiceAsync("UserInfo").then(function (oUserInfo) {
				return aUsers.indexOf(String(oUserInfo.getId() || "").toUpperCase()) >= 0;
			}).catch(function (oError) {
				Log.warning("UserInfo service not available; tour editor off", oError, LOG_COMPONENT);
				return false;
			});
		},

		/**
		 * Opens the guide manager, a separate web app (manager/ in the repository) hosted on its
		 * own server, at config guideManagerUrl, in a new tab.
		 */
		openGuideManager: function () {
			var sUrl = String(this._oConfig.guideManagerUrl || "");
			if (sUrl) {
				window.open(sUrl, "_blank", "noopener");
			}
		},

		/** Opens (or closes) the tour editor; loads its code on first use. */
		openEditor: function () {
			var that = this;
			if (this._oEditor) {
				this._oEditor.toggle();
				return Promise.resolve(this._oEditor);
			}
			return new Promise(function (resolve, reject) {
				sap.ui.require(["fiori/shepherd/guide/lib/editor/TourEditor"], function (TourEditor) {
					that._oEditor = new TourEditor(that._createEditorApi());
					that._oEditor.open();
					resolve(that._oEditor);
				}, reject);
			});
		},

		/** What the editor may use from the plugin. */
		_createEditorApi: function () {
			var that = this;
			return {
				getBundle: function () {
					return that._oBundle;
				},
				getContext: function () {
					return that._oContext || AppContext.fromHash(window.location.hash, that._oAppLifeCycle);
				},
				getToursForContext: function () {
					return that._oRegistry.findTours(this.getContext());
				},
				/** Every guide and template (catalog file, database, drafts), whatever app it is for. */
				getAllTours: function () {
					return that._oRegistry.loadAll();
				},
				/** The guide as it is in the tour database right now (no cache), or null. */
				getPublishedEntry: function (sId) {
					if (!that._oStore.isEnabled()) {
						return Promise.resolve(null);
					}
					return that._oStore.list().then(function (aTours) {
						return aTours.filter(function (oTour) {
							return oTour.id === sId;
						})[0] || null;
					});
				},
				/** Every tour template (catalog file, database, drafts), whatever app it is for. */
				getTemplates: function () {
					return that._oRegistry.loadAll().then(function (aTours) {
						return aTours.filter(TourTemplate.isTemplate);
					});
				},
				loadTourById: function (sId) {
					return that._oRegistry.getById(sId).then(function (oEntry) {
						return that._oRegistry.loadTour(oEntry);
					});
				},
				previewTour: function (oDef) {
					return that._startDef(oDef, { preview: true });
				},
				onDraftsChanged: function () {
					that._refreshContext();
					return Promise.resolve();
				},
				/** Whether tours can be published to the tour database (config toursApiUrl). */
				isDatabaseEnabled: function () {
					return that._oStore.isEnabled();
				},
				/** Saves the tour in the database for all users and drops the local draft. */
				publishTour: function (oDef) {
					return that._oStore.save(oDef, that._getUserId()).then(function (oResult) {
						DraftStore.remove(oDef.id);
						that._oRegistry.reload();
						that._refreshContext();
						return oResult;
					});
				},
				/** Removes the tour from the database (a tour in index.json shows again). */
				unpublishTour: function (sId) {
					return that._oStore.remove(sId, that._getUserId()).then(function (oResult) {
						that._oRegistry.reload();
						that._refreshContext();
						return oResult;
					});
				},
				/** Ids of the tours in the tour database. */
				getDatabaseIds: function () {
					return that._oRegistry.loadIndex().then(function (aTours) {
						return aTours.filter(function (oTour) {
							return oTour.source === "db";
						}).map(function (oTour) {
							return oTour.id;
						});
					});
				},
				/** Ids of every tour the plugin knows (catalog file, database, drafts), for the Import dialog. */
				getAllTourIds: function () {
					return that._oRegistry.loadIndex().then(function (aTours) {
						return aTours.map(function (oTour) {
							return oTour.id;
						}).concat(DraftStore.list().map(function (oDraft) {
							return oDraft.id;
						}));
					});
				},
				getPublishKey: function () {
					return TourStore.getKey();
				},
				setPublishKey: function (sKey) {
					TourStore.setKey(sKey);
				},
				/** Catalog file content with the drafts merged in (drafts carry their steps inline). */
				buildExportCatalog: function () {
					return that._oRegistry.loadIndex().then(function (aIndex) {
						// database tours go into the file with their steps, so the export is complete
						return Promise.all(aIndex.map(function (oTour) {
							if (oTour.source !== "db") {
								return oTour;
							}
							return that._oRegistry.loadTour(oTour).then(function (oFull) {
								var oOut = Object.assign({}, oFull);
								delete oOut.source;
								delete oOut.updatedAt;
								delete oOut.updatedBy;
								return oOut;
							}, function () {
								return null;
							});
						}));
					}).then(function (aLoaded) {
						var aCatalog = aLoaded.filter(Boolean);
						var aDrafts = DraftStore.list();
						var mDrafts = {};
						aDrafts.forEach(function (oDraft) {
							mDrafts[oDraft.id] = oDraft;
						});
						var aTours = aCatalog.map(function (oTour) {
							return mDrafts[oTour.id] || oTour;
						});
						aDrafts.forEach(function (oDraft) {
							if (!aCatalog.some(function (oTour) {
								return oTour.id === oDraft.id;
							})) {
								aTours.push(oDraft);
							}
						});
						return { tours: aTours };
					});
				}
			};
		},

		_getUserId: function () {
			try {
				var oContainer = getContainer();
				var oUser = oContainer && oContainer.getUser && oContainer.getUser();
				return (oUser && oUser.getId && oUser.getId()) || "";
			} catch (e) {
				return "";
			}
		},

		/* ------------------------------------------------------------------ */
		/* Public API                                                          */
		/* ------------------------------------------------------------------ */

		/**
		 * Starts a tour.
		 * @param {object|string} vTour Catalog entry or tour id
		 * @returns {Promise} resolves when the tour has started
		 */
		startTour: function (vTour) {
			var that = this;
			var pEntry = typeof vTour === "string" ? this._oRegistry.getById(vTour) : Promise.resolve(vTour);
			return pEntry.then(function (oEntry) {
				if (!oEntry) {
					throw new Error("Unknown tour: " + vTour);
				}
				return that._oRegistry.loadTour(oEntry);
			}).then(function (oTour) {
				return that._startDef(oTour, {});
			}).catch(function (oError) {
				Log.error("Could not start guided tour", oError, LOG_COMPONENT);
			});
		},

		/**
		 * Runs a tour and keeps track of its progress, so it can go on in another app or after
		 * a reload.
		 * @param {object} oDef full tour (with steps)
		 * @param {{startAt: number, resumed: boolean, preview: boolean}} mOptions preview: an
		 *        editor preview, which does not count as "seen"
		 */
		/**
		 * Starts a guide from wherever the user is: when it has a start page and the user is
		 * somewhere else, it takes the user there first and the guide begins once that page is open.
		 */
		_startDef: function (oDef, mOptions) {
			if (oDef.start && !StartPage.isAt(oDef.start)) {
				TourSession.save({ def: sessionDef(oDef), index: 0, preview: !!mOptions.preview, pendingStart: true,
					parent: mOptions.parent });
				this._updateButtonVisibility();
				StartPage.go(oDef.start);
				return Promise.resolve(null);
			}
			return this._runTour(oDef, mOptions);
		},

		_runTour: function (oDef, mOptions) {
			var that = this;
			var bPreview = !!mOptions.preview;
			var oSaved = sessionDef(oDef);
			var fnSave = function (iIndex) {
				// field values of the steps so far go along, for steps with a "showIf" condition;
				// a sub flow remembers the guide it came from ("parent")
				TourSession.save({ def: oSaved, index: iIndex, preview: bPreview, values: that._oRunner.getValues(),
					parent: mOptions.parent });
			};
			return this._oRunner.start(oDef, {
				startAt: mOptions.startAt,
				resumed: mOptions.resumed,
				values: mOptions.values,
				getContext: this._currentContext.bind(this),
				onStep: fnSave,
				onPause: function (iIndex, oApp, bNavigate) {
					fnSave(iIndex);
					if (bNavigate && iIndex === 0 && oDef.start) {
						StartPage.go(oDef.start);
					} else {
						var sHash = bNavigate ? AppMatch.hashOf(oApp) : "";
						if (sHash) {
							window.location.hash = sHash; // "Next" into another app opens that app
						}
					}
					setTimeout(that._updateButtonVisibility.bind(that), 0);
				},
				onBranch: function (iIndex, oBranch) {
					that._playSubFlow(oDef, iIndex, oBranch, mOptions);
				},
				onFinish: function (bCompleted) {
					TourSession.clear();
					if (!bPreview) {
						SeenStore.markSeen(oDef);
					}
					// a finished sub flow goes back to the guide it came from (closing it stops both)
					if (bCompleted && mOptions.parent) {
						setTimeout(that._returnToParent.bind(that, mOptions.parent), 0);
					}
					// not while Shepherd is still ending the tour
					setTimeout(that._updateButtonVisibility.bind(that), 0);
				}
			});
		},

		/**
		 * A step started a sub flow (see StepBranch): plays the other guide, and remembers where
		 * to go on in this one when the sub flow is done.
		 */
		_playSubFlow: function (oDef, iIndex, oBranch, mOptions) {
			var that = this;
			var sThen = oBranch.then || "next";
			var oParent = {
				def: sessionDef(oDef),
				index: sThen === "end" ? -1 : sThen === "same" ? iIndex : iIndex + 1,
				values: this._oRunner.getValues(),
				preview: !!mOptions.preview,
				parent: mOptions.parent
			};
			var fnBack = function (oError) {
				Log.error("Could not play the sub flow " + oBranch.play, oError, LOG_COMPONENT);
				that._runTour(oDef, { startAt: iIndex, resumed: true, preview: oParent.preview, values: oParent.values,
					parent: mOptions.parent });
			};
			this._oRegistry.getById(String(oBranch.play)).then(function (oEntry) {
				if (!oEntry) {
					throw new Error("Unknown guide: " + oBranch.play);
				}
				return that._oRegistry.loadTour(oEntry);
			}).then(function (oSub) {
				setTimeout(function () {
					that._startDef(oSub, { preview: oParent.preview, parent: oParent });
				}, 0);
			}).catch(function (oError) {
				setTimeout(fnBack.bind(null, oError), 0);
			});
		},

		/** Goes on with the guide a finished sub flow came from. */
		_returnToParent: function (oParent) {
			var aSteps = (oParent.def && oParent.def.steps) || [];
			if (oParent.index < 0 || oParent.index >= aSteps.length) {
				// that guide is done too
				if (!oParent.preview) {
					SeenStore.markSeen(oParent.def);
				}
				if (oParent.parent) {
					this._returnToParent(oParent.parent);
				}
				return;
			}
			this._runTour(oParent.def, { startAt: oParent.index, resumed: true, preview: oParent.preview,
				values: oParent.values, parent: oParent.parent });
		},

		_onStartRequested: function (sChannel, sEvent, oData) {
			if (oData && oData.tourId) {
				this.startTour(oData.tourId);
			} else if (this._aCurrentTours.length) {
				this.startTour(this._aCurrentTours[0]);
			}
		},

		_onResetRequested: function (sChannel, sEvent, oData) {
			SeenStore.reset(oData && oData.tourId);
		}
	});
});
