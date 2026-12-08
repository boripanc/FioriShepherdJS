/**
 * Point-and-click tour editor that runs inside the Launchpad.
 *
 * The author opens the editor in the app they want to explain, clicks "Add step", clicks a
 * control on the screen and types a title and text. The editor works out a stable way to
 * find that control again (see SelectorBuilder), so nobody has to deal with ids or JSON.
 * Tours are saved as drafts in the browser (visible only to the author). From there they are
 * published to the tour database (n8n, config toursApiUrl), so every user gets them at once,
 * or exported as index.json for deployment. Import reads such JSON back (an exported
 * index.json or single tour files) and saves the tours as drafts or in the tour database.
 *
 * A tour can go across apps: the author keeps the editor open, opens the next app and adds
 * more steps there. Those steps remember their app ("app" in the tour JSON).
 *
 * A tour can be a template (see TourTemplate): users never see it, and values that change
 * from guide to guide are keys like {{customer}}. "New guide from template" asks for a value
 * per key and opens the new guide in the editor, ready to save or publish.
 */
sap.ui.define([
	"sap/ui/model/json/JSONModel",
	"sap/m/Page",
	"sap/m/Bar",
	"sap/m/Title",
	"sap/m/Button",
	"sap/m/Label",
	"sap/m/Input",
	"sap/m/TextArea",
	"sap/m/CheckBox",
	"sap/m/Select",
	"sap/m/List",
	"sap/m/CustomListItem",
	"sap/m/HBox",
	"sap/m/VBox",
	"sap/m/Text",
	"sap/m/ObjectStatus",
	"sap/m/Toolbar",
	"sap/m/ToolbarSpacer",
	"sap/m/OverflowToolbar",
	"sap/m/MessageToast",
	"sap/m/MessageBox",
	"sap/m/MessageStrip",
	"sap/m/Dialog",
	"sap/ui/core/Item",
	"sap/ui/core/Icon",
	"sap/ui/dom/includeStylesheet",
	"../Text",
	"../TargetResolver",
	"./ElementPicker",
	"./SelectorBuilder",
	"../DraftStore",
	"../AppMatch",
	"../StartPage",
	"sap/m/FlexItemData",
	"./TourImport",
	"../TourTemplate",
	"./ConditionForm",
	"./BranchForm",
	"../TableFill"
], function (JSONModel, Page, Bar, Title, Button, Label, Input, TextArea, CheckBox, Select, List, CustomListItem,
	HBox, VBox, MText, ObjectStatus, Toolbar, ToolbarSpacer, OverflowToolbar, MessageToast, MessageBox, MessageStrip, Dialog, Item, Icon,
	includeStylesheet, Text, TargetResolver, ElementPicker, SelectorBuilder, DraftStore, AppMatch, StartPage, FlexItemData, TourImport,
	TourTemplate, ConditionForm, BranchForm, TableFill) {
	"use strict";

	var NEW_TOUR_KEY = "__new";
	var POSITIONS = ["bottom", "top", "left", "right", "bottom-start", "bottom-end", "top-start", "top-end", "auto"];

	function slug(s) {
		return String(s || "").toLowerCase().normalize("NFKD").replace(/[^\w]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
	}

	function escapeRegex(s) {
		return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	}

	/** In-app route prefix for "only on this screen", e.g. "SalesOrder('4711')/items" -> "^SalesOrder" */
	function screenPattern(sInnerHash) {
		var sPrefix = (sInnerHash || "").split(/[(/?&]/)[0];
		return sPrefix ? "^" + escapeRegex(sPrefix) : "^$";
	}

	/**
	 * One kind of step: who does it (the user or the guide), an optional value to type, and what
	 * happens then (nothing, Enter, a click on the element). Read from the step JSON fields
	 * (expectValue / tcode / advanceOn / fillValue / pressEnter / autoClick).
	 */
	function actionOf(oStep) {
		if (TableFill.normalize(oStep.fillRows)) {
			var oRows = TableFill.normalize(oStep.fillRows);
			return { doer: "table", value: "", then: oStep.autoClick === true ? "click" : oStep.pressEnter === true ? "enter" : "none",
				rowsText: TableFill.toText(oRows), rowColumns: oRows.columns.join(", "), skipFilled: oRows.skipFilled };
		}
		var sFill = oStep.fillValue === undefined || oStep.fillValue === null ? "" : Text.resolve(oStep.fillValue);
		if (oStep.autoClick === true) {
			return { doer: "guide", value: sFill, then: "click" };
		}
		if (sFill !== "") {
			return { doer: "guide", value: sFill, then: oStep.pressEnter === true ? "enter" : "none" };
		}
		var sExpect = oStep.tcode && typeof oStep.tcode === "string" ? oStep.tcode
			: Array.isArray(oStep.expectValue) ? oStep.expectValue.join(", ") : oStep.expectValue || "";
		if (oStep.tcode || sExpect !== "") {
			return { doer: "user", value: sExpect, then: oStep.advanceOn === "input" ? "none" : "enter" };
		}
		return { doer: "user", value: "", then: oStep.advanceOn === "click" ? "click" : "none" };
	}

	/** Fields of a new step; the SAP GUI command field starts as "the user types the T-code and presses Enter". */
	function newStepFields(oTarget) {
		var bOkCode = !!(oTarget && oTarget.webgui === "okcode");
		return { position: bOkCode ? "bottom-start" : "bottom", doer: "user", value: "", then: bOkCode ? "enter" : "none",
			tcode: bOkCode, followUser: true, autoNext: "", clickFirst: false, condKind: "always",
			brWhen: "none", brAction: "play", brThen: "next", nextStep: "", rowsText: "", rowColumns: "", skipFilled: true };
	}

	/** Row and column of a picked table cell ("fill table rows" steps), or null. */
	function cellOf(oDom) {
		var oCell = oDom ? TableFill.locate(oDom) : null;
		return oCell && oCell.row > 0 && oCell.col > 0 ? { row: oCell.row, col: oCell.col } : null;
	}

	/** Which "the step continues when ..." sentence the editor shows. */
	function continuesKey(sQuality, sDoer, sValue, sThen, bFollow) {
		if (sDoer === "table" && sQuality !== "none") {
			return sThen === "click" ? "guideClick" : sThen === "enter" ? "guideRowsEnter" : "guideRows";
		}
		if (sQuality === "none" || (sDoer === "user" && sThen === "none" && !sValue)) {
			return bFollow === false ? "next" : "nextOrApp";
		}
		if (sDoer === "guide") {
			if (sThen === "click") {
				return "guideClick";
			}
			return sThen === "enter" ? (sValue ? "guideEnter" : "needValue") : sValue ? "guideFill" : "nextOrApp";
		}
		if (sThen === "click") {
			return "userClick";
		}
		return sThen === "enter" ? (sValue ? "userEnter" : "needValue") : "userType";
	}

	function TourEditor(oPlugin) {
		this._oPlugin = oPlugin;
		this._oBundle = oPlugin.getBundle();
		this._oModel = new JSONModel();
		this._oModel.setSizeLimit(500);
		this._oPicker = null;
		this._oPage = null;
		this._oRoot = null;
	}

	TourEditor.prototype.t = function (sKey, aArgs) {
		return this._oBundle.getText(sKey, aArgs);
	};

	TourEditor.prototype.isOpen = function () {
		return !!(this._oRoot && this._oRoot.style.display !== "none");
	};

	TourEditor.prototype.toggle = function () {
		if (this.isOpen()) {
			this.close();
		} else {
			this.open();
		}
	};

	TourEditor.prototype.open = function () {
		includeStylesheet(sap.ui.require.toUrl("fiori/shepherd/guide/css/editor.css"), "fioriShepherdGuideEditorCss");
		if (!this._oRoot) {
			this._oRoot = document.createElement("div");
			this._oRoot.id = "fioriGuideEditor";
			this._oRoot.className = "fioriGuideEditor sapUiSizeCompact";
			document.body.appendChild(this._oRoot);
			this._oPicker = new ElementPicker({
				ignoreRoot: this._oRoot,
				label: function (sQuality) {
					return this.t("editor.quality." + sQuality);
				}.bind(this)
			});
			this._createUi().placeAt(this._oRoot);
		}
		this._oRoot.style.display = "";
		document.body.classList.add("fioriGuideEditorOpen");
		this.refreshContext();
	};

	TourEditor.prototype.close = function () {
		if (this._oPicker) {
			this._oPicker.stop();
		}
		if (this._oRoot) {
			this._oRoot.style.display = "none";
		}
		document.body.classList.remove("fioriGuideEditorOpen");
	};

	/** Called when the editor opens and whenever the user navigates to another app. */
	TourEditor.prototype.refreshContext = function () {
		var that = this;
		var oContext = this._oPlugin.getContext();
		var oPrevious = this._oModel.getProperty("/context");
		if (oPrevious && oPrevious.intent === oContext.intent && this._oModel.getProperty("/dirty")) {
			this._oModel.setProperty("/context", oContext);
			return; // keep unsaved work while moving around inside the same app
		}
		var oTour = this._oModel.getProperty("/tour");
		if (oPrevious && oTour && (this._oModel.getProperty("/dirty") || (oTour.steps || []).length)) {
			// the author went on to another app: keep the tour, the next steps belong to this app
			return this._oPlugin.getToursForContext().then(function (aTours) {
				var sKey = that._oModel.getProperty("/selectedTourKey");
				var aItems = that._tourItems(aTours);
				if (!aItems.some(function (oItem) {
					return oItem.key === sKey;
				})) {
					aItems.push({ key: sKey, text: oTour.title || that.t("editor.untitled") });
				}
				that._oModel.setProperty("/context", oContext);
				that._oModel.setProperty("/tours", aItems);
				that._oModel.setProperty("/selectedTourKey", sKey);
				that._refreshStepStates();
				return that._updateDatabaseIds();
			});
		}
		return this._oPlugin.getToursForContext().then(function (aTours) {
			that._oModel.setData({
				context: oContext,
				tours: that._tourItems(aTours),
				selectedTourKey: aTours.length ? aTours[0].id : NEW_TOUR_KEY,
				tour: null,
				selectedStep: -1,
				dirty: false,
				positions: POSITIONS.map(function (s) {
					return { key: s, text: that.t("editor.position." + s.replace("-", "_")) };
				})
			});
			return Promise.all([that._loadTour(that._oModel.getProperty("/selectedTourKey")), that._updateDatabaseIds()]);
		});
	};

	/** Which tours are in the tour database, for the "Remove from database" button. */
	TourEditor.prototype._updateDatabaseIds = function () {
		var that = this;
		var bEnabled = !!(this._oPlugin.isDatabaseEnabled && this._oPlugin.isDatabaseEnabled());
		this._oModel.setProperty("/dbEnabled", bEnabled);
		if (!bEnabled) {
			this._oModel.setProperty("/dbIds", []);
			return Promise.resolve();
		}
		return this._oPlugin.getDatabaseIds().then(function (aIds) {
			that._oModel.setProperty("/dbIds", aIds);
			that._updateStatus();
		}, function () {
			that._oModel.setProperty("/dbIds", []);
			that._updateStatus();
		});
	};

	TourEditor.prototype._tourItems = function (aTours) {
		var that = this;
		return [{ key: NEW_TOUR_KEY, text: this.t("editor.newTour") }].concat(aTours.map(function (oTour) {
			return { key: oTour.id, text: (Text.resolve(oTour.title) || oTour.id)
				+ (TourTemplate.isTemplate(oTour) ? " " + that.t("editor.templateSuffix") : "")
				+ (DraftStore.get(oTour.id) ? " " + that.t("editor.draftSuffix") : "") };
		}));
	};

	/**
	 * The app of each step as AppMatch descriptions, the same way the tour runner sees it.
	 * New steps carry the app they were picked in (pickContext) until they are saved.
	 */
	TourEditor.prototype._stepApps = function () {
		var oTour = this._oModel.getProperty("/tour") || {};
		var oContext = this._oModel.getProperty("/context") || {};
		var oPrev = { intent: oTour.intent || oContext.intent, appId: oTour.appId };
		return (oTour.steps || []).map(function (oStep) {
			if (oStep.app) {
				oPrev = AppMatch.normalize(oStep.app);
			} else if (oStep.pickContext && !AppMatch.matches(oPrev, oStep.pickContext, true)) {
				oPrev = { intent: oStep.pickContext.intent };
			}
			return oPrev;
		});
	};

	/** Updates "is the element on screen" and "which app" for every step. */
	TourEditor.prototype._refreshStepStates = function () {
		var that = this;
		var oTour = this._oModel.getProperty("/tour");
		if (!oTour) {
			return;
		}
		var oContext = this._oModel.getProperty("/context") || {};
		var oTourApp = { intent: oTour.intent || oContext.intent, appId: oTour.appId };
		var aApps = this._stepApps();
		// label every step with its app once the tour goes across apps
		var bSeveralApps = aApps.some(function (oApp) {
			return JSON.stringify(oApp) !== JSON.stringify(oTourApp);
		});
		(oTour.steps || []).forEach(function (oStep, i) {
			var bHere = AppMatch.matches(aApps[i], oContext, true);
			oStep.appLabel = bSeveralApps ? that.t("editor.stepApp", [AppMatch.labelOf(aApps[i])]) : "";
			if (!oStep.target) {
				oStep.quality = "none";
			} else if (!bHere) {
				oStep.quality = "otherApp";
			} else if (oStep.quality !== "fragile") {
				oStep.quality = TargetResolver.resolve(oStep.target) ? "found" : "missing";
			}
		});
		this._oModel.refresh(true);
	};

	TourEditor.prototype._loadTour = function (sKey) {
		var that = this;
		var oContext = this._oModel.getProperty("/context");
		if (sKey === NEW_TOUR_KEY) {
			this._setTour({
				id: "",
				title: "",
				autoStart: true,
				onlyThisScreen: false,
				intent: oContext.intent,
				// where users are taken when they start the guide from another page
				start: StartPage.suggestion(),
				version: 1,
				template: false,
				templateFields: [],
				steps: []
			});
			return Promise.resolve();
		}
		return this._oPlugin.loadTourById(sKey).then(function (oTour) {
			that._setTour(that._editorTour(oTour));
		});
	};

	/** A tour definition (JSON) as the editor model holds it. */
	TourEditor.prototype._editorTour = function (oTour) {
		var that = this;
		return {
			id: oTour.id,
			title: Text.resolve(oTour.title),
			titleI18n: typeof oTour.title === "object" ? oTour.title : null,
			autoStart: oTour.autoStart !== false,
			onlyThisScreen: oTour.innerHash !== undefined,
			innerHash: oTour.innerHash,
			intent: oTour.intent,
			appId: oTour.appId,
			start: oTour.start || "",
			listed: oTour.listed,
			version: oTour.version || 1,
			// version this edit is based on: a draft's version was raised by one when it was first saved
			baseVersion: oTour.isDraft || DraftStore.get(oTour.id) ? (Number(oTour.version) || 1) - 1 : Number(oTour.version) || 1,
			modal: oTour.modal,
			template: TourTemplate.isTemplate(oTour),
			templateFields: TourTemplate.isTemplate(oTour) ? TourTemplate.fieldsOf(oTour) : [],
			fromTemplate: oTour.fromTemplate,
			steps: (oTour.steps || []).map(function (oStep) {
				var oFound = oStep.target ? TargetResolver.resolve(oStep.target) : null;
				return Object.assign({}, oStep, {
					title: Text.resolve(oStep.title),
					text: Text.resolve(oStep.text),
					titleI18n: typeof oStep.title === "object" ? oStep.title : null,
					textI18n: typeof oStep.text === "object" ? oStep.text : null,
					position: oStep.position || "bottom",
				}, actionOf(oStep), {
					tcode: !!oStep.tcode,
					fillValueI18n: typeof oStep.fillValue === "object" ? oStep.fillValue : null,
					followUser: oStep.followUser !== false,
					clickFirst: oStep.clickFirst === true,
					autoNext: Number(oStep.autoNext) > 0 ? String(oStep.autoNext) : "",
					targetLabel: oStep.target ? that._describeTarget(oStep.target) : that.t("editor.noTarget"),
					tableCell: cellOf(oFound),
					quality: oStep.target ? (oFound ? "found" : "missing") : "none"
				}, ConditionForm.fromCondition(oStep.showIf, that._describeTarget.bind(that)),
				BranchForm.fromBranches(oStep.branches, that._describeTarget.bind(that)),
				{ nextStep: oStep.next === undefined || oStep.next === null ? "" : String(oStep.next) });
			})
		};
	};

	TourEditor.prototype._setTour = function (oTour) {
		this._oModel.setProperty("/tour", oTour);
		this._oModel.setProperty("/selectedStep", -1);
		this._oModel.setProperty("/dirty", false);
		this._refreshStepStates();
		this._showStep(-1);
		this._updateStatus();
	};

	TourEditor.prototype._describeTarget = function (oTarget) {
		if (typeof oTarget === "string") {
			return oTarget;
		}
		if (oTarget.webgui === "okcode") {
			return this.t("editor.okcodeLabel");
		}
		if (oTarget.frame) {
			var oDom = TargetResolver.resolve(oTarget);
			var sName = oDom && (oDom.getAttribute("title") || oDom.getAttribute("aria-label"));
			return sName ? this.t("editor.frameFieldLabel", [sName]) : String(oTarget.selector || "").replace(/\\/g, "");
		}
		if (oTarget.controlId) {
			return "\u201c" + oTarget.controlId + "\u201d";
		}
		if (oTarget.controlType) {
			var aProps = Object.keys(oTarget.properties || {});
			return oTarget.controlType.split(".").pop() + (aProps.length ? " \u201c" + oTarget.properties[aProps[0]] + "\u201d" : "");
		}
		return oTarget.selector || "";
	};

	/* ---------------------------------------------------------------------- */
	/* UI                                                                      */
	/* ---------------------------------------------------------------------- */

	TourEditor.prototype._createUi = function () {
		var that = this;
		var oModel = this._oModel;

		var oTourSelect = new Select({
			width: "100%",
			selectedKey: "{/selectedTourKey}",
			items: { path: "/tours", template: new Item({ key: "{key}", text: "{text}" }), templateShareable: false },
			change: function (oEvent) {
				var sKey = oEvent.getParameter("selectedItem").getKey();
				that._confirmLeave().then(function (bGo) {
					if (bGo) {
						that._loadTour(sKey);
					} else {
						oModel.setProperty("/selectedTourKey", that._oModel.getProperty("/tour/id") || NEW_TOUR_KEY);
					}
				});
			}
		});

		this._oStepList = new List({
			mode: "SingleSelectMaster",
			noDataText: this.t("editor.noSteps"),
			items: {
				path: "/tour/steps",
				templateShareable: false,
				factory: function (sId, oCtx) {
					var iIndex = Number(oCtx.getPath().split("/").pop());
					return new CustomListItem(sId, {
						content: new HBox({
							alignItems: "Center",
							items: [
								new MText({ text: String(iIndex + 1) }).addStyleClass("fioriGuideEditorStepNo"),
								new VBox({
									items: [
										new MText({ text: { path: "title", formatter: function (sTitle) {
											return sTitle || that.t("editor.untitled");
										} }, maxLines: 1 }).addStyleClass("fioriGuideEditorStepTitle"),
										new MText({ text: { parts: ["appLabel", "targetLabel"], formatter: function (sApp, sTarget) {
											return sApp ? sApp + " \u00b7 " + (sTarget || "") : sTarget;
										} }, maxLines: 1 }).addStyleClass("fioriGuideEditorStepTarget")
									]
								}).addStyleClass("fioriGuideEditorStepText"),
								// the step is shown only when its condition holds
								new Icon({
									src: "sap-icon://split",
									visible: "{= !!${condKind} && ${condKind} !== 'always' }",
									tooltip: that.t("editor.cond.listTooltip")
								}).addStyleClass("fioriGuideEditorCondIcon"),
								// the step starts a sub flow (or jumps to another step)
								new Icon({
									src: "sap-icon://process",
									visible: "{= (!!${brWhen} && ${brWhen} !== 'none') || !!${nextStep} }",
									tooltip: that.t("editor.branch.listTooltip")
								}).addStyleClass("fioriGuideEditorCondIcon fioriGuideEditorBranchIcon"),
								new Icon({
									src: { parts: ["quality", "doer", "value", "then"], formatter: function (sQuality, sDoer, sValue, sThen) {
										if (sQuality === "missing" || sQuality === "fragile") {
											return "sap-icon://message-warning";
										}
										if (sQuality === "otherApp") {
											return "sap-icon://chain-link";
										}
										if (sDoer === "table") {
											return "sap-icon://table-view";
										}
										if (sDoer === "guide") {
											return "sap-icon://play";
										}
										if (sValue) {
											return "sap-icon://keyboard-and-mouse";
										}
										return sThen === "click" ? "sap-icon://touch" : "";
									} },
									color: { path: "quality", formatter: function (sQuality) {
										return sQuality === "missing" || sQuality === "fragile" ? "Critical" : "Default";
									} },
									tooltip: { path: "quality", formatter: function (sQuality) {
										if (sQuality === "missing") {
											return that.t("editor.targetMissing");
										}
										if (sQuality === "otherApp") {
											return that.t("editor.otherApp");
										}
										return sQuality === "fragile" ? that.t("editor.quality.fragile") : "";
									} }
								})
							]
						})
					});
				}
			},
			selectionChange: function (oEvent) {
				var oItem = oEvent.getParameter("listItem");
				that._showStep(Number(oItem.getBindingContext().getPath().split("/").pop()));
			}
		});

		this._oStepForm = new VBox({
			visible: "{= ${/selectedStep} >= 0 }",
			items: [
				new Toolbar({
					style: "Clear",
					content: [
						new Title({ text: this.t("editor.stepDetails"), level: "H4" }),
						new ToolbarSpacer(),
						new Button({ icon: "sap-icon://navigation-up-arrow", tooltip: this.t("editor.moveUp"), type: "Transparent", press: this._moveStep.bind(this, -1) }),
						new Button({ icon: "sap-icon://navigation-down-arrow", tooltip: this.t("editor.moveDown"), type: "Transparent", press: this._moveStep.bind(this, 1) }),
						new Button({ icon: "sap-icon://delete", tooltip: this.t("editor.deleteStep"), type: "Transparent", press: this._deleteStep.bind(this) })
					]
				}),
				new Label({ text: this.t("editor.stepTitle"), labelFor: "fioriGuideEditorStepTitleInput" }),
				new Input("fioriGuideEditorStepTitleInput", { value: "{title}", valueLiveUpdate: true, liveChange: this._markDirty.bind(this) }),
				new Label({ text: this.t("editor.stepText") }),
				new TextArea("fioriGuideEditorStepTextInput", { value: "{text}", rows: 4, width: "100%", valueLiveUpdate: true, liveChange: this._markDirty.bind(this), placeholder: this.t("editor.stepTextPlaceholder") }),
				new Label({ text: this.t("editor.highlights") }),
				new HBox({
					alignItems: "Center",
					items: [
						new ObjectStatus({
							text: "{targetLabel}",
							icon: "{= ${quality} === 'none' ? 'sap-icon://message-popup' : 'sap-icon://cursor-arrow' }",
							state: "{= ${quality} === 'stable' || ${quality} === 'found' ? 'Success' : ${quality} === 'good' ? 'Information' : ${quality} === 'none' ? 'None' : 'Warning' }"
						}).addStyleClass("fioriGuideEditorTarget"),
						new Button("fioriGuideEditorRepick", { text: this.t("editor.pickAgain"), type: "Transparent", icon: "sap-icon://touch", press: this._repickTarget.bind(this) }),
						new Button("fioriGuideEditorWiden", { icon: "sap-icon://full-screen", tooltip: this.t("editor.largerArea"), type: "Transparent",
							visible: "{= ${quality} !== 'none' }",
							press: this._widenTarget.bind(this) }),
						new Button({ icon: "sap-icon://show", tooltip: this.t("editor.showElement"), type: "Transparent", enabled: "{= ${quality} !== 'none' }", press: this._flashTarget.bind(this) })
					]
				}),
				new Label({ text: this.t("editor.position"), visible: "{= ${quality} !== 'none' }" }),
				new Select({
					width: "100%",
					visible: "{= ${quality} !== 'none' }",
					selectedKey: "{position}",
					change: this._markDirty.bind(this),
					items: { path: "/positions", template: new Item({ key: "{key}", text: "{text}" }), templateShareable: false }
				}),
				new Label({ text: this.t("editor.doer"), visible: "{= ${quality} !== 'none' }" }),
				new Select("fioriGuideEditorDoer", {
					width: "100%",
					visible: "{= ${quality} !== 'none' }",
					selectedKey: "{doer}",
					change: this._markDirty.bind(this),
					items: [
						new Item({ key: "user", text: this.t("editor.doer.user") }),
						new Item({ key: "guide", text: this.t("editor.doer.guide") }),
						new Item({ key: "table", text: this.t("editor.doer.table") })
					]
				}),
				// "fill table rows": a list of values, one per row (several columns per row)
				new MText("fioriGuideEditorRowCell", {
					visible: "{= ${quality} !== 'none' && ${doer} === 'table' }",
					text: { path: "tableCell", formatter: function (oCell) {
						return oCell ? that.t("editor.rowCell", [oCell.row, oCell.col]) : that.t("editor.rowNoCell");
					} }
				}).addStyleClass("fioriGuideEditorContinues"),
				new Label({ text: this.t("editor.rows"), wrapping: true, labelFor: "fioriGuideEditorRows",
					visible: "{= ${quality} !== 'none' && ${doer} === 'table' }" }),
				new TextArea("fioriGuideEditorRows", { value: "{rowsText}", rows: 5, width: "100%", valueLiveUpdate: true,
					placeholder: this.t("editor.rowsPlaceholder").replace(/\\n/g, "\n"),
					visible: "{= ${quality} !== 'none' && ${doer} === 'table' }",
					liveChange: this._markDirty.bind(this) }),
				new Label({ text: this.t("editor.rowColumns"), wrapping: true, labelFor: "fioriGuideEditorRowColumns",
					visible: "{= ${quality} !== 'none' && ${doer} === 'table' }" }),
				new Input("fioriGuideEditorRowColumns", { value: "{rowColumns}", valueLiveUpdate: true, width: "12rem",
					placeholder: this.t("editor.rowColumnsPlaceholder"),
					visible: "{= ${quality} !== 'none' && ${doer} === 'table' }",
					liveChange: this._markDirty.bind(this) }),
				new CheckBox("fioriGuideEditorSkipFilled", { wrapping: true, text: this.t("editor.skipFilled"), selected: "{skipFilled}",
					visible: "{= ${quality} !== 'none' && ${doer} === 'table' }",
					select: this._markDirty.bind(this) }),
				new Label({ text: { path: "doer", formatter: function (sDoer) {
					return that.t(sDoer === "guide" ? "editor.valueGuide" : "editor.valueUser");
				} }, wrapping: true, visible: "{= ${quality} !== 'none' && ${doer} !== 'table' && !(${doer} === 'user' && ${then} === 'click') }" }),
				new HBox({
					alignItems: "Center",
					visible: "{= ${quality} !== 'none' && ${doer} !== 'table' && !(${doer} === 'user' && ${then} === 'click') }",
					items: [
						new Input("fioriGuideEditorValue", {
							value: "{value}",
							valueLiveUpdate: true,
							placeholder: this.t("editor.valuePlaceholder"),
							liveChange: this._markDirty.bind(this)
						}).setLayoutData(new FlexItemData({ growFactor: 1 })),
						// templates: turn the typed value into a key that is filled in per guide
						new Button("fioriGuideEditorMakeKey", { icon: "sap-icon://key", text: this.t("editor.makeKey"), type: "Transparent",
							tooltip: this.t("editor.makeKeyTooltip"),
							visible: { parts: ["/tour/template", "value"], formatter: function (bTemplate, sValue) {
								return !!bTemplate && !TourTemplate.hasKey(sValue);
							} },
							press: this._makeKey.bind(this) })
					]
				}),
				new CheckBox("fioriGuideEditorTcode", { wrapping: true, text: this.t("editor.tcode"), selected: "{tcode}",
					visible: "{= ${quality} !== 'none' && ${doer} === 'user' && !!${value} && ${then} !== 'click' }",
					select: this._markDirty.bind(this) }),
				// fields that take input only after a click: drop-downs, date pickers, value help,
				// table cells or SAP GUI fields that switch to edit mode, fields in a popover
				new CheckBox("fioriGuideEditorClickFirst", { wrapping: true, text: this.t("editor.clickFirst"), selected: "{clickFirst}",
					visible: "{= ${quality} !== 'none' && ${doer} === 'guide' && !!${value} }",
					select: this._markDirty.bind(this) }),
				new Label({ text: this.t("editor.then"), visible: "{= ${quality} !== 'none' }" }),
				new Select("fioriGuideEditorThen", {
					width: "100%",
					visible: "{= ${quality} !== 'none' }",
					selectedKey: "{then}",
					change: this._markDirty.bind(this),
					items: [
						new Item({ key: "none", text: this.t("editor.then.none") }),
						new Item({ key: "enter", text: this.t("editor.then.enter") }),
						new Item({ key: "click", text: this.t("editor.then.click") })
					]
				}),
				new MText("fioriGuideEditorContinues", {
					text: { parts: ["quality", "doer", "value", "then", "followUser"], formatter: function (sQuality, sDoer, sValue, sThen, bFollow) {
						return that.t("editor.continues." + continuesKey(sQuality, sDoer, sValue, sThen, bFollow));
					} }
				}).addStyleClass("fioriGuideEditorContinues sapUiTinyMarginTop"),
				new CheckBox("fioriGuideEditorFollowUser", { wrapping: true, text: this.t("editor.followUser"), selected: "{followUser}",
					visible: "{= ${quality} === 'none' || (${doer} === 'user' && ${then} === 'none' && !${value}) }",
					select: this._markDirty.bind(this) }),
				// not for steps where the guide clicks / presses Enter: those go on by themselves
				new Label({ text: this.t("editor.autoNext"), wrapping: true, labelFor: "fioriGuideEditorAutoNext",
					visible: "{= ${quality} === 'none' || !(${doer} === 'guide' && (${then} === 'click' || (${then} === 'enter' && !!${value}))) }" }),
				new Input("fioriGuideEditorAutoNext", {
					type: "Number",
					width: "8rem",
					value: "{autoNext}",
					valueLiveUpdate: true,
					description: this.t("editor.autoNextUnit"),
					placeholder: this.t("editor.autoNextPlaceholder"),
					visible: "{= ${quality} === 'none' || !(${doer} === 'guide' && (${then} === 'click' || (${then} === 'enter' && !!${value}))) }",
					liveChange: this._markDirty.bind(this)
				})
			].concat(this._createConditionControls(), this._createBranchControls())
		}).addStyleClass("fioriGuideEditorStepForm");

		this._oPage = new Page({
			customHeader: new Bar({
				contentLeft: [new Icon({ src: "sap-icon://learning-assistant" }), new Title({ text: this.t("editor.title"), level: "H3" })],
				contentRight: [
					new Button("fioriGuideEditorDock", { icon: "sap-icon://resize-horizontal", type: "Transparent", tooltip: this.t("editor.switchSide"), press: this._switchSide.bind(this) }),
					new Button({ icon: "sap-icon://decline", type: "Transparent", tooltip: this.t("editor.close"), press: this.close.bind(this) })
				]
			}),
			content: [
				new VBox({
					items: [
						new MessageStrip({
							text: { path: "/context/intent", formatter: function (sIntent) {
								return that.t("editor.contextInfo", [sIntent || ""]);
							} },
							type: "Information",
							showIcon: true
						}),
						new Label({ text: this.t("editor.tour") }),
						new HBox({
							alignItems: "Center",
							items: [
								oTourSelect.setLayoutData(new FlexItemData({ growFactor: 1 })),
								new Button("fioriGuideEditorOpenAny", { icon: "sap-icon://search", tooltip: this.t("editor.openAny"), type: "Transparent",
									press: this._openAnyTour.bind(this) }),
								new Button("fioriGuideEditorFromTemplate", { icon: "sap-icon://doc-attachment", text: this.t("editor.fromTemplate"),
									tooltip: this.t("editor.fromTemplateTooltip"), type: "Transparent", press: this._openFromTemplate.bind(this) })
							]
						}),
						// published / changed / draft: what users see right now
						new MessageStrip("fioriGuideEditorStatus", { text: "{/status/text}", type: "{/status/type}", showIcon: true,
							visible: "{= !!${/status/text} }" }).addStyleClass("sapUiTinyMarginTop sapUiTinyMarginBottom"),
						new Label({ text: this.t("editor.tourTitle"), required: true }),
						new Input("fioriGuideEditorTourTitle", { value: "{/tour/title}", valueLiveUpdate: true, placeholder: this.t("editor.tourTitlePlaceholder"), liveChange: this._markDirty.bind(this) }),
						new CheckBox({ wrapping: true, text: this.t("editor.autoStart"), selected: "{/tour/autoStart}", select: this._markDirty.bind(this) }),
						new CheckBox({ wrapping: true, text: this.t("editor.onlyThisScreen"), selected: "{/tour/onlyThisScreen}", select: this._markDirty.bind(this) }),
						new CheckBox("fioriGuideEditorTemplate", { wrapping: true, text: this.t("editor.template"), selected: "{/tour/template}",
							select: this._markDirty.bind(this) }),
						this._createTemplatePanel(),
						new Label({ text: this.t("editor.startPage"), wrapping: true, labelFor: "fioriGuideEditorStartPage" }),
						new HBox({
							alignItems: "Center",
							items: [
								new Input("fioriGuideEditorStartPage", { value: "{/tour/start}", valueLiveUpdate: true, placeholder: this.t("editor.startPagePlaceholder"),
									liveChange: this._markDirty.bind(this) }).setLayoutData(new FlexItemData({ growFactor: 1 })),
								new Button("fioriGuideEditorStartHere", { icon: "sap-icon://locate-me", tooltip: this.t("editor.useThisPage"), type: "Transparent",
									press: function () {
										oModel.setProperty("/tour/start", StartPage.suggestion());
										that._markDirty();
									} })
							]
						}),
						new Toolbar({
							style: "Clear",
							content: [
								new Title({ text: { path: "/tour/steps", formatter: function (a) {
									return that.t("editor.steps", [(a || []).length]);
								} }, level: "H4" }),
								new ToolbarSpacer()
							]
						}),
						new HBox({
							wrap: "Wrap",
							items: [
								new Button("fioriGuideEditorAddStep", { text: this.t("editor.addStep"), icon: "sap-icon://touch", type: "Emphasized", press: this._addStepByPicking.bind(this) }).addStyleClass("sapUiTinyMarginEnd"),
								new Button("fioriGuideEditorAddMessage", { text: this.t("editor.addMessage"), icon: "sap-icon://message-popup", press: this._addMessageStep.bind(this) })
							]
						}),
						this._oStepList,
						this._oStepForm
					]
				}).addStyleClass("fioriGuideEditorContent")
			],
			footer: new OverflowToolbar({
				content: [
					new Button("fioriGuideEditorPreview", { text: this.t("editor.preview"), icon: "sap-icon://media-play", press: this._preview.bind(this) }),
					new ToolbarSpacer(),
					new Button("fioriGuideEditorSave", { text: this.t("editor.save"),
						type: { path: "/dbEnabled", formatter: function (b) {
							return b ? "Default" : "Emphasized";
						} },
						press: this._save.bind(this) }),
					new Button("fioriGuideEditorPublish", { text: this.t("editor.publish"), icon: "sap-icon://upload-to-cloud", type: "Emphasized",
						visible: "{/dbEnabled}", press: this._publish.bind(this) }),
					new Button("fioriGuideEditorExport", { text: this.t("editor.export"), icon: "sap-icon://download", press: this._openExport.bind(this) }),
					new Button("fioriGuideEditorImport", { text: this.t("editor.import"), icon: "sap-icon://upload", press: this._openImport.bind(this) }),
					new Button({ text: this.t("editor.discardDraft"), icon: "sap-icon://undo", type: "Transparent",
						visible: { path: "/tour/id", formatter: function (sId) {
							return !!sId && !!DraftStore.get(sId);
						} },
						press: this._discardDraft.bind(this) }),
					new Button("fioriGuideEditorUnpublish", { text: this.t("editor.unpublish"), icon: "sap-icon://delete", type: "Transparent",
						visible: { parts: ["/dbEnabled", "/dbIds", "/tour/id"], formatter: function (bEnabled, aIds, sId) {
							return !!bEnabled && !!sId && (aIds || []).indexOf(sId) >= 0;
						} },
						press: this._unpublish.bind(this) })
				]
			})
		});
		this._oPage.setModel(oModel);
		this._oPage.addStyleClass("fioriGuideEditorPage");
		return this._oPage;
	};

	/* ---------------------------------------------------------------------- */
	/* Step actions                                                            */
	/* ---------------------------------------------------------------------- */

	TourEditor.prototype._markDirty = function () {
		var bWasDirty = this._oModel.getProperty("/dirty");
		this._oModel.setProperty("/dirty", true);
		this._syncTemplateFields();
		if (!bWasDirty) {
			this._updateStatus();
		}
	};

	/**
	 * The line under the tour list: is the tour published, and do users see the version in
	 * the editor or the published one.
	 */
	TourEditor.prototype._tourState = function () {
		var oTour = this._oModel.getProperty("/tour");
		var sId = oTour && oTour.id;
		var bDb = !!this._oModel.getProperty("/dbEnabled");
		var bPublished = !!sId && (this._oModel.getProperty("/dbIds") || []).indexOf(sId) >= 0;
		var bDraft = !!sId && !!DraftStore.get(sId);
		var bDirty = !!this._oModel.getProperty("/dirty");
		if (!oTour || (!sId && !bDirty)) {
			return "";
		}
		if (bPublished) {
			return bDraft || bDirty ? "changed" : "published";
		}
		if (!bDb) {
			return bDraft ? "draftFile" : "";
		}
		return bDraft || bDirty ? "draft" : "file";
	};

	TourEditor.prototype._updateStatus = function () {
		var oTour = this._oModel.getProperty("/tour");
		var sState = this._tourState();
		if (!sState) {
			this._oModel.setProperty("/status", { text: "", type: "None", state: "" });
			return;
		}
		var sText = this.t("editor.status." + sState);
		if (oTour.template && (sState === "published" || sState === "changed")) {
			sText += " " + this.t("editor.status.templateNote");
		}
		if (oTour.fromTemplate) {
			sText += " " + this.t("editor.status.fromTemplate", [oTour.fromTemplate]);
		}
		this._oModel.setProperty("/status", {
			text: sText,
			type: sState === "published" ? "Success" : sState === "changed" ? "Warning" : "Information",
			state: sState
		});
	};

	/** Resolves true when there are no unsaved changes or the author wants to drop them. */
	TourEditor.prototype._confirmLeave = function () {
		var that = this;
		if (!this._oModel.getProperty("/dirty")) {
			return Promise.resolve(true);
		}
		return new Promise(function (resolve) {
			MessageBox.confirm(that.t("editor.unsavedConfirm"), {
				actions: [MessageBox.Action.OK, MessageBox.Action.CANCEL],
				emphasizedAction: MessageBox.Action.CANCEL,
				onClose: function (sAction) {
					resolve(sAction === MessageBox.Action.OK);
				}
			});
		});
	};

	/** Keeps the template's key list in line with the {{keys}} the steps use. */
	TourEditor.prototype._syncTemplateFields = function () {
		var oTour = this._oModel.getProperty("/tour");
		if (!oTour || !oTour.template) {
			return;
		}
		var aOld = oTour.templateFields || [];
		var aNew = TourTemplate.fieldsOf({
			title: oTour.title,
			start: oTour.start,
			steps: (oTour.steps || []).map(function (oStep) {
				return { title: oStep.title, text: oStep.text, value: oStep.value };
			}),
			templateFields: aOld
		});
		var fnKeys = function (a) {
			return a.map(function (o) {
				return o.key;
			}).join("\n");
		};
		if (fnKeys(aOld) !== fnKeys(aNew)) {
			this._oModel.setProperty("/tour/templateFields", aNew);
		}
	};

	TourEditor.prototype._steps = function () {
		return this._oModel.getProperty("/tour/steps") || [];
	};

	TourEditor.prototype._showStep = function (iIndex) {
		this._oModel.setProperty("/selectedStep", iIndex);
		if (!this._oStepForm) {
			return;
		}
		if (iIndex < 0) {
			this._oStepForm.unbindElement();
			this._oStepList.removeSelections(true);
			return;
		}
		this._oModel.setProperty("/condSteps", this._earlierSteps(iIndex));
		this._oModel.setProperty("/otherSteps", this._otherSteps(iIndex));
		this._updateNextChoices(iIndex);
		this._loadSubGuides();
		this._oStepForm.bindElement("/tour/steps/" + iIndex);
		var oItem = this._oStepList.getItems()[iIndex];
		if (oItem) {
			this._oStepList.setSelectedItem(oItem);
		}
	};

	TourEditor.prototype._switchSide = function () {
		this._oRoot.classList.toggle("fioriGuideEditorLeft");
	};

	/** The app a new step is added in. */
	TourEditor.prototype._pickContext = function () {
		var oContext = this._oPlugin.getContext() || this._oModel.getProperty("/context") || {};
		return { intent: oContext.intent, appId: oContext.appId || undefined };
	};

	/** Adds a new step and selects it. */
	TourEditor.prototype._appendStep = function (oStep) {
		var aSteps = this._steps().slice();
		aSteps.push(Object.assign({ pickContext: this._pickContext() }, oStep));
		this._oModel.setProperty("/tour/steps", aSteps);
		this._markDirty();
		this._refreshStepStates();
		this._showStep(aSteps.length - 1);
	};

	TourEditor.prototype._fromPick = function (oPick) {
		// the picked control is kept outside the model (not serializable) for "Larger area"
		this._mPicks = this._mPicks || {};
		var sPickId = "pick" + Date.now() + Math.random().toString(36).slice(2, 6);
		this._mPicks[sPickId] = oPick;
		return {
			pickId: sPickId,
			target: oPick.target,
			targetLabel: oPick.label,
			quality: oPick.quality,
			tableCell: cellOf(oPick.element)
		};
	};

	TourEditor.prototype._pick = function () {
		var that = this;
		MessageToast.show(this.t("editor.pickHint"), { duration: 4000 });
		this._oRoot.classList.add("fioriGuideEditorPicking");
		return this._oPicker.pick().then(function (oPick) {
			that._oRoot.classList.remove("fioriGuideEditorPicking");
			return oPick;
		});
	};

	TourEditor.prototype._addStepByPicking = function () {
		var that = this;
		this._pick().then(function (oPick) {
			if (!oPick) {
				return;
			}
			var bOkCode = !!(oPick.target && oPick.target.webgui === "okcode");
			that._appendStep(Object.assign({
				title: bOkCode ? that.t("editor.tcodeDefaultTitle") : "",
				text: bOkCode ? that.t("editor.tcodeDefaultText") : ""
			}, newStepFields(oPick.target), that._fromPick(oPick)));
			that._focusStepTitle();
			if (oPick.quality === "fragile") {
				MessageToast.show(that.t("editor.fragileHint"), { duration: 6000 });
			}
		});
	};

	TourEditor.prototype._addMessageStep = function () {
		this._appendStep(Object.assign({ title: "", text: "" }, newStepFields(null), { target: null, targetLabel: this.t("editor.noTarget"), quality: "none" }));
		this._focusStepTitle();
	};

	TourEditor.prototype._focusStepTitle = function () {
		setTimeout(function () {
			var oInput = sap.ui.getCore().byId("fioriGuideEditorStepTitleInput");
			if (oInput) {
				oInput.focus();
			}
		}, 100);
	};

	TourEditor.prototype._repickTarget = function () {
		var that = this;
		var iIndex = this._oModel.getProperty("/selectedStep");
		this._pick().then(function (oPick) {
			if (!oPick) {
				return;
			}
			var sPath = "/tour/steps/" + iIndex;
			var oStep = Object.assign({}, that._oModel.getProperty(sPath), that._fromPick(oPick));
			that._oModel.setProperty(sPath, oStep);
			that._markDirty();
			that._showStep(iIndex);
		});
	};

	TourEditor.prototype._widenTarget = function () {
		var iIndex = this._oModel.getProperty("/selectedStep");
		var sPath = "/tour/steps/" + iIndex;
		var oStep = this._oModel.getProperty(sPath);
		var oPrevious = oStep && this._mPicks && this._mPicks[oStep.pickId];
		if (!oPrevious && oStep && oStep.target) {
			var oDom = TargetResolver.resolve(oStep.target);
			oPrevious = oDom && SelectorBuilder.build(oDom);
		}
		var oPick = oPrevious && SelectorBuilder.buildParent(oPrevious);
		if (!oPick) {
			MessageToast.show(this.t("editor.noLargerArea"));
			return;
		}
		this._oModel.setProperty(sPath, Object.assign({}, oStep, this._fromPick(oPick)));
		this._markDirty();
		this._showStep(iIndex);
		this._flashTarget();
	};

	TourEditor.prototype._flashTarget = function () {
		var oStep = this._oModel.getProperty("/tour/steps/" + this._oModel.getProperty("/selectedStep"));
		var oDom = oStep && oStep.target && TargetResolver.resolve(oStep.target);
		if (!oDom) {
			MessageToast.show(this.t("editor.targetMissing"));
			return;
		}
		oDom.scrollIntoView({ block: "center", behavior: "smooth" });
		oDom.classList.add("fioriGuideFlash");
		setTimeout(function () {
			oDom.classList.remove("fioriGuideFlash");
		}, 1600);
	};

	TourEditor.prototype._moveStep = function (iDelta) {
		var iIndex = this._oModel.getProperty("/selectedStep");
		var aSteps = this._steps().slice();
		var iNew = iIndex + iDelta;
		if (iIndex < 0 || iNew < 0 || iNew >= aSteps.length) {
			return;
		}
		var oStep = aSteps.splice(iIndex, 1)[0];
		aSteps.splice(iNew, 0, oStep);
		this._oModel.setProperty("/tour/steps", aSteps);
		this._refreshStepStates();
		this._markDirty();
		this._showStep(iNew);
	};

	TourEditor.prototype._deleteStep = function () {
		var iIndex = this._oModel.getProperty("/selectedStep");
		var aSteps = this._steps().slice();
		if (iIndex < 0) {
			return;
		}
		aSteps.splice(iIndex, 1);
		this._oModel.setProperty("/tour/steps", aSteps);
		this._refreshStepStates();
		this._markDirty();
		this._showStep(Math.min(iIndex, aSteps.length - 1));
	};

	/* ---------------------------------------------------------------------- */
	/* Tour actions                                                            */
	/* ---------------------------------------------------------------------- */

	function i18nValue(vOriginal, sValue) {
		if (vOriginal && typeof vOriginal === "object") {
			var oCopy = Object.assign({}, vOriginal);
			oCopy[Text.getLanguage().split(/[-_]/)[0].toLowerCase()] = sValue;
			return oCopy;
		}
		return sValue;
	}

	/** The tour in the format TourRegistry / TourRunner understand. */
	TourEditor.prototype._toDefinition = function () {
		var oTour = this._oModel.getProperty("/tour");
		var oContext = this._oModel.getProperty("/context");
		var sId = oTour.id || slug(oContext.intent + "-" + oTour.title) || "tour-" + Date.now();
		// a guide made from a template never takes the id of the template or of another guide
		if (!oTour.id && (oTour.takenIds || []).indexOf(sId) >= 0) {
			var sBase = sId.slice(0, 36);
			for (var n = 2; (oTour.takenIds || []).indexOf(sId) >= 0; n++) {
				sId = sBase + "-" + n;
			}
		}
		var oDef = {
			id: sId,
			title: i18nValue(oTour.titleI18n, oTour.title),
			intent: oTour.intent || oContext.intent,
			autoStart: !!oTour.autoStart,
			version: oTour.version || 1
		};
		if (oTour.appId) {
			oDef.appId = oTour.appId;
		}
		if (oTour.modal === false) {
			oDef.modal = false;
		}
		if (oTour.start && String(oTour.start).trim()) {
			oDef.start = String(oTour.start).trim();
		}
		if (oTour.listed === false) {
			oDef.listed = false;
		}
		if (oTour.fromTemplate) {
			oDef.fromTemplate = oTour.fromTemplate;
		}
		if (oTour.onlyThisScreen) {
			oDef.innerHash = oTour.innerHash !== undefined ? oTour.innerHash : screenPattern(oContext.innerHash);
		}
		var oPrevApp = { intent: oDef.intent, appId: oDef.appId };
		oDef.steps = (oTour.steps || []).map(function (oStep, i) {
			var oOut = {
				id: oStep.id || "step-" + (i + 1),
				title: i18nValue(oStep.titleI18n, oStep.title || ""),
				text: i18nValue(oStep.textI18n, oStep.text || "")
			};
			// a step added in another app than the step before it belongs to that app
			if (oStep.app) {
				oOut.app = oStep.app;
				oPrevApp = AppMatch.normalize(oStep.app);
			} else if (oStep.pickContext && oStep.pickContext.intent && !AppMatch.matches(oPrevApp, oStep.pickContext, true)) {
				oOut.app = oStep.pickContext.intent;
				oPrevApp = { intent: oOut.app };
			}
			if (oStep.target) {
				oOut.target = oStep.target;
				oOut.position = oStep.position || "bottom";
				var sValue = String(oStep.value || "");
				var oRows = oStep.doer === "table" ? TableFill.normalize({ rows: String(oStep.rowsText || "") }) : null;
				if (oRows) {
					oOut.fillRows = { rows: oRows.rows };
					var aCols = TableFill.normalize({ rows: ["x"], columns: String(oStep.rowColumns || "") }).columns;
					if (aCols.length) {
						oOut.fillRows.columns = aCols;
					}
					if (oStep.skipFilled === false) {
						oOut.fillRows.skipFilled = false;
					}
					// keep what the editor does not show (startRow, pageDown, rowDelay)
					var oOld = oStep.fillRows && typeof oStep.fillRows === "object" && !Array.isArray(oStep.fillRows) ? oStep.fillRows : {};
					["startRow", "pageDown", "rowDelay"].forEach(function (sKey) {
						if (oOld[sKey] !== undefined) {
							oOut.fillRows[sKey] = oOld[sKey];
						}
					});
					if (oStep.then === "enter") {
						oOut.pressEnter = true;
					} else if (oStep.then === "click") {
						oOut.autoClick = true;
					}
				} else if (oStep.doer === "table") {
					// no rows yet: nothing for the guide to do
				} else if (oStep.doer === "guide") {
					if (sValue !== "") {
						oOut.fillValue = i18nValue(oStep.fillValueI18n, sValue);
						if (oStep.then === "enter") {
							oOut.pressEnter = true;
						}
						if (oStep.clickFirst === true) {
							oOut.clickFirst = true;
						}
					}
					if (oStep.then === "click") {
						oOut.autoClick = true;
					}
				} else if (oStep.then === "click") {
					oOut.advanceOn = "click";
				} else if (sValue.trim()) {
					var aValues = sValue.split(",").map(function (s) {
						return s.trim();
					}).filter(Boolean);
					oOut.expectValue = aValues.length === 1 ? aValues[0] : aValues;
					oOut.advanceOn = oStep.then === "enter" ? "enter" : "input";
					if (oStep.tcode) {
						oOut.tcode = true;
					}
				}
			}
			// "follow the user" is on by default for Next steps; only the opt-out is stored
			if (oStep.followUser === false && !oOut.advanceOn && !oOut.fillValue && !oOut.fillRows && !oOut.autoClick) {
				oOut.followUser = false;
			}
			// seconds after which the step goes on by itself (the Next button stays)
			var fAutoNext = Number(String(oStep.autoNext === undefined || oStep.autoNext === null ? "" : oStep.autoNext).replace(",", "."));
			if (fAutoNext > 0 && !(oOut.autoClick || oOut.pressEnter)) {
				oOut.autoNext = Math.round(fAutoNext * 10) / 10;
			}
			// shown only when this holds (one guide, different paths)
			var vShowIf = ConditionForm.toCondition(oStep, oStep.showIf);
			if (vShowIf !== undefined) {
				oOut.showIf = vShowIf;
			}
			// sub flows started by a click / a value on the screen, and the step that comes next
			var aBranches = BranchForm.toBranches(oStep, oStep.branches);
			if (aBranches !== undefined) {
				oOut.branches = aBranches;
			}
			if (oStep.nextStep !== undefined && oStep.nextStep !== null && String(oStep.nextStep) !== "") {
				oOut.next = String(oStep.nextStep);
			}
			["waitFor", "skipIfMissing", "canClickTarget", "classes", "showNext", "expectHint", "blockWrongValue", "actionDelay", "showIfWait"].forEach(function (sKey) {
				if (oStep[sKey] !== undefined && oStep[sKey] !== null) {
					oOut[sKey] = oStep[sKey];
				}
			});
			return oOut;
		});
		if (oTour.template) {
			oDef.template = true;
			// keys still in use, with the label and example value the author gave them
			oDef.templateFields = TourTemplate.fieldsOf(Object.assign({}, oDef, { templateFields: oTour.templateFields || [] }));
		}
		return oDef;
	};

	TourEditor.prototype._validate = function () {
		var oTour = this._oModel.getProperty("/tour");
		if (!oTour.title || !oTour.title.trim()) {
			MessageToast.show(this.t("editor.needTitle"));
			var oInput = sap.ui.getCore().byId("fioriGuideEditorTourTitle");
			if (oInput) {
				oInput.setValueState("Error");
				oInput.focus();
			}
			return false;
		}
		sap.ui.getCore().byId("fioriGuideEditorTourTitle").setValueState("None");
		if (!(oTour.steps || []).length) {
			MessageToast.show(this.t("editor.needSteps"));
			return false;
		}
		var iMissing = (oTour.steps || []).findIndex(function (oStep) {
			return oStep.target && oStep.then === "enter" && oStep.doer !== "table" && !String(oStep.value || "").trim();
		});
		if (iMissing >= 0) {
			this._showStep(iMissing);
			MessageToast.show(this.t("editor.needExpectValue", [iMissing + 1]));
			return false;
		}
		return true;
	};

	TourEditor.prototype._preview = function () {
		if (!(this._steps().length)) {
			MessageToast.show(this.t("editor.needSteps"));
			return;
		}
		var oDef = this._toDefinition();
		if (oDef.template) {
			// a template runs with its example values
			oDef = Object.assign(TourTemplate.fill(oDef, TourTemplate.defaults(oDef)), { id: oDef.id });
		}
		this._oPicker.stop();
		this._oPlugin.previewTour(oDef);
	};

	/** Saves the tour as a draft in this browser. Resolves with the saved definition. */
	TourEditor.prototype._save = function () {
		var that = this;
		if (!this._validate()) {
			return Promise.resolve(null);
		}
		var oDef = this._toDefinition();
		var sOldId = this._oModel.getProperty("/tour/id");
		var bChanged = !!sOldId && this._oModel.getProperty("/dirty");
		// make users who already finished the tour see the new version
		if (bChanged && !DraftStore.get(oDef.id)) {
			oDef.version = (Number(oDef.version) || 1) + 1;
		}
		DraftStore.save(oDef);
		this._oModel.setProperty("/tour/id", oDef.id);
		this._oModel.setProperty("/tour/version", oDef.version);
		this._oModel.setProperty("/dirty", false);
		return this._oPlugin.onDraftsChanged().then(function () {
			return that.refreshContext();
		}).then(function () {
			that._oModel.setProperty("/selectedTourKey", oDef.id);
			return that._loadTour(oDef.id);
		}).then(function () {
			MessageToast.show(that.t(that._oModel.getProperty("/dbEnabled") ? "editor.savedDb" : "editor.saved"));
			return oDef;
		});
	};

	/** Asks for the publishing key once and keeps it in this browser. */
	TourEditor.prototype._ensurePublishKey = function () {
		var that = this;
		var sKey = this._oPlugin.getPublishKey();
		if (sKey) {
			return Promise.resolve(sKey);
		}
		return new Promise(function (resolve, reject) {
			var oInput = new Input("fioriGuideEditorPublishKey", { type: "Password", width: "100%", placeholder: that.t("editor.publishKeyPlaceholder") });
			var bDone = false;
			var oDialog = new Dialog({
				title: that.t("editor.publishKeyTitle"),
				contentWidth: "24rem",
				content: [
					new VBox({
						items: [
							new MText({ text: that.t("editor.publishKeyInfo") }).addStyleClass("sapUiSmallMarginBottom"),
							oInput
						]
					}).addStyleClass("sapUiSmallMargin")
				],
				beginButton: new Button("fioriGuideEditorPublishKeyOk", { text: that.t("editor.publish"), type: "Emphasized", press: function () {
					var sValue = String(oInput.getValue() || "").trim();
					if (!sValue) {
						return;
					}
					bDone = true;
					that._oPlugin.setPublishKey(sValue);
					oDialog.close();
					resolve(sValue);
				} }),
				endButton: new Button({ text: that.t("editor.cancel"), press: function () {
					oDialog.close();
				} }),
				afterClose: function () {
					oDialog.destroy();
					if (!bDone) {
						reject(new Error("cancelled"));
					}
				}
			});
			oDialog.addStyleClass("sapUiSizeCompact");
			oDialog.open();
		});
	};

	TourEditor.prototype._showDatabaseError = function (oError) {
		if (oError && oError.status === 401) {
			this._oPlugin.setPublishKey("");
			MessageBox.error(this.t("editor.publishKeyWrong"));
			return;
		}
		MessageBox.error(this.t("editor.databaseFailed", [(oError && oError.message) || ""]));
	};

	/** Saves the tour in the tour database, so every user gets it right away. */
	TourEditor.prototype._publish = function () {
		var that = this;
		if (!this._validate()) {
			return Promise.resolve();
		}
		var sId = this._oModel.getProperty("/tour/id");
		var iBase = Number(this._oModel.getProperty("/tour/baseVersion")) || 0;
		var pDef = this._oModel.getProperty("/dirty") || !sId ? this._save() : Promise.resolve(this._toDefinition());
		var oDef;
		return pDef.then(function (oSaved) {
			if (!oSaved) {
				throw new Error("cancelled");
			}
			oDef = oSaved;
			that._oPage.setBusy(true);
			return that._oPlugin.getPublishedEntry(oDef.id).catch(function () {
				return null;
			});
		}).then(function (oLive) {
			that._oPage.setBusy(false);
			var iLive = oLive ? Number(oLive.version) || 1 : 0;
			// users only see a changed guide again when its version goes up
			if (iLive && oDef.version <= iLive) {
				oDef = Object.assign({}, oDef, { version: iLive + 1 });
			}
			if (oLive && iLive > iBase && sId) {
				return that._confirmOverwrite(oLive);
			}
		}).then(function () {
			return that._ensurePublishKey();
		}).then(function () {
			that._oPage.setBusy(true);
			return that._oPlugin.publishTour(oDef);
		}).then(function () {
			that._oPage.setBusy(false);
			return that.refreshContext();
		}).then(function () {
			that._oModel.setProperty("/selectedTourKey", oDef.id);
			return that._loadTour(oDef.id);
		}).then(function () {
			MessageToast.show(that.t("editor.published"));
		}).catch(function (oError) {
			that._oPage.setBusy(false);
			if (oError && oError.message === "cancelled") {
				return;
			}
			that._showDatabaseError(oError);
		});
	};

	/** Someone published the guide after this edit started: publish over it? */
	TourEditor.prototype._confirmOverwrite = function (oLive) {
		var that = this;
		var sWhen = oLive.updatedAt ? new Date(oLive.updatedAt).toLocaleString() : "";
		var sWho = oLive.updatedBy || "";
		return new Promise(function (resolve, reject) {
			MessageBox.warning(that.t("editor.newerPublished", [oLive.version || "", sWho || "-", sWhen || "-"]), {
				actions: [that.t("editor.publishAnyway"), MessageBox.Action.CANCEL],
				emphasizedAction: MessageBox.Action.CANCEL,
				onClose: function (sAction) {
					if (sAction === MessageBox.Action.CANCEL || !sAction) {
						reject(new Error("cancelled"));
					} else {
						resolve();
					}
				}
			});
		});
	};

	TourEditor.prototype._unpublish = function () {
		var that = this;
		var sId = this._oModel.getProperty("/tour/id");
		MessageBox.confirm(this.t("editor.unpublishConfirm", [this._oModel.getProperty("/tour/title") || sId]), {
			onClose: function (sAction) {
				if (sAction !== MessageBox.Action.OK) {
					return;
				}
				that._ensurePublishKey().then(function () {
					that._oPage.setBusy(true);
					return that._oPlugin.unpublishTour(sId);
				}).then(function () {
					that._oPage.setBusy(false);
					that._oModel.setProperty("/dirty", false);
					that._oModel.setProperty("/tour", null);
					return that.refreshContext();
				}).then(function () {
					MessageToast.show(that.t("editor.unpublished"));
				}).catch(function (oError) {
					that._oPage.setBusy(false);
					if (oError && oError.message === "cancelled") {
						return;
					}
					that._showDatabaseError(oError);
				});
			}
		});
	};

	TourEditor.prototype._discardDraft = function () {
		var that = this;
		var sId = this._oModel.getProperty("/tour/id");
		DraftStore.remove(sId);
		this._oModel.setProperty("/dirty", false);
		this._oPlugin.onDraftsChanged().then(function () {
			return that._oPlugin.loadTourById(sId).then(function (oTour) {
				return !!oTour;
			}, function () {
				return false;
			});
		}).then(function (bStillThere) {
			if (!bStillThere) {
				return that.refreshContext().then(function () {
					MessageToast.show(that.t("editor.discarded"));
				});
			}
			// a published (or deployed) guide: show the version users have
			return that._openTour(sId).then(function () {
				MessageToast.show(that.t("editor.discardedBack"));
			});
		});
	};

	TourEditor.prototype._openExport = function () {
		var that = this;
		if (this._oModel.getProperty("/dirty") && this._oModel.getProperty("/tour/title")) {
			this._save();
		}
		this._oPlugin.buildExportCatalog().then(function (oCatalog) {
			var sJson = JSON.stringify(oCatalog, null, 2);
			var iDrafts = DraftStore.list().length;
			var oDialog = new Dialog({
				title: that.t("editor.exportTitle"),
				contentWidth: "40rem",
				resizable: true,
				draggable: true,
				content: [
					new VBox({
						items: [
							new MessageStrip({ text: that.t("editor.exportInfo", [iDrafts]), type: "Information", showIcon: true }).addStyleClass("sapUiSmallMarginBottom"),
							// setValue, not the constructor: the JSON's braces would be read as a binding
							new TextArea({ width: "100%", rows: 18, editable: false }).setValue(sJson).addStyleClass("fioriGuideEditorJson")
						]
					}).addStyleClass("sapUiSmallMargin")
				],
				buttons: [
					new Button({ text: that.t("editor.download"), type: "Emphasized", icon: "sap-icon://download", press: function () {
						var oBlob = new Blob([sJson], { type: "application/json" });
						var oLink = document.createElement("a");
						oLink.href = URL.createObjectURL(oBlob);
						oLink.download = "index.json";
						document.body.appendChild(oLink);
						oLink.click();
						setTimeout(function () {
							URL.revokeObjectURL(oLink.href);
							oLink.remove();
						}, 0);
					} }),
					new Button({ text: that.t("editor.copy"), icon: "sap-icon://copy", press: function () {
						navigator.clipboard.writeText(sJson).then(function () {
							MessageToast.show(that.t("editor.copied"));
						});
					} }),
					new Button({ text: that.t("editor.close"), press: function () {
						oDialog.close();
					} })
				],
				afterClose: function () {
					oDialog.destroy();
				}
			});
			oDialog.addStyleClass("sapUiSizeCompact");
			oDialog.open();
		});
	};

	/**
	 * Import: the author chooses tour JSON files (an exported index.json and/or single tour
	 * files) or pastes JSON. The tours found are saved as drafts, or published to the tour
	 * database when it is configured.
	 */
	TourEditor.prototype._openImport = function () {
		var that = this;
		var pReady = this._oModel.getProperty("/dirty") && this._oModel.getProperty("/tour") ? this._save() : Promise.resolve(true);
		return pReady.then(function (oSaved) {
			if (!oSaved) {
				return; // the current tour could not be saved (toast shown); keep the author's work
			}
			return that._oPlugin.getAllTourIds().catch(function () {
				return [];
			}).then(function (aIds) {
				that._showImportDialog(aIds);
			});
		});
	};

	TourEditor.prototype._showImportDialog = function (aExistingIds) {
		var that = this;
		var bDb = !!this._oModel.getProperty("/dbEnabled");
		var mExisting = {};
		(aExistingIds || []).forEach(function (sId) {
			mExisting[sId] = true;
		});
		var oDialogModel = new JSONModel({ tours: [], problems: "", files: "", pasted: "", dbEnabled: bDb, publish: bDb });
		var aFileSources = [];
		var aParsed = [];

		function reparse() {
			var aSources = aFileSources.concat([{ name: "", text: oDialogModel.getProperty("/pasted") }]);
			var oResult = TourImport.parse(aSources, that._oModel.getProperty("/context"), that.t.bind(that));
			aParsed = oResult.tours;
			oDialogModel.setProperty("/tours", aParsed.map(function (oTour) {
				return {
					id: oTour.id,
					title: Text.resolve(oTour.title) || oTour.id,
					info: that.t("editor.importTourInfo", [oTour.id, oTour.steps.length, AppMatch.labelOf({ intent: oTour.intent, appId: oTour.appId })]),
					replaces: !!mExisting[oTour.id]
				};
			}));
			oDialogModel.setProperty("/problems", oResult.problems.join("\n"));
		}

		var oFileInput = document.createElement("input");
		oFileInput.type = "file";
		oFileInput.id = "fioriGuideEditorImportFile";
		oFileInput.accept = ".json,application/json";
		oFileInput.multiple = true;
		oFileInput.style.display = "none";
		oFileInput.addEventListener("change", function () {
			var aFiles = Array.prototype.slice.call(oFileInput.files || []);
			Promise.all(aFiles.map(function (oFile) {
				return oFile.text().then(function (sText) {
					return { name: oFile.name, text: sText };
				});
			})).then(function (aSources) {
				aFileSources = aSources;
				oDialogModel.setProperty("/files", aSources.map(function (o) {
					return o.name;
				}).join(", "));
				reparse();
			});
		});
		document.body.appendChild(oFileInput);

		var oList = new List({
			noDataText: this.t("editor.importNothing"),
			items: {
				path: "/tours",
				template: new CustomListItem({
					content: new VBox({
						items: [
							new MText({ text: "{title}" }).addStyleClass("fioriGuideEditorImportTitle"),
							new MText({ text: "{info}" }),
							new ObjectStatus({ text: this.t("editor.importReplaces"), state: "Warning", visible: "{replaces}" })
						]
					}).addStyleClass("sapUiTinyMargin")
				})
			}
		});
		var oImportButton = new Button("fioriGuideEditorImportOk", {
			text: this.t("editor.importDo"),
			type: "Emphasized",
			enabled: { path: "/tours", formatter: function (a) {
				return !!(a && a.length);
			} },
			press: function () {
				var aTours = aParsed.slice();
				var bPublish = !!oDialogModel.getProperty("/publish");
				oDialog.close();
				that._importTours(aTours, bPublish);
			}
		});
		var oDialog = new Dialog("fioriGuideEditorImportDialog", {
			title: this.t("editor.importTitle"),
			contentWidth: "36rem",
			resizable: true,
			draggable: true,
			content: [
				new VBox({
					items: [
						new MessageStrip({ text: this.t("editor.importInfo"), type: "Information", showIcon: true }).addStyleClass("sapUiSmallMarginBottom"),
						new HBox({
							alignItems: "Center",
							items: [
								new Button("fioriGuideEditorImportChoose", { text: this.t("editor.importChoose"), icon: "sap-icon://open-folder", press: function () {
									oFileInput.value = "";
									oFileInput.click();
								} }).addStyleClass("sapUiTinyMarginEnd"),
								new MText({ text: { path: "/files", formatter: function (s) {
									return s || that.t("editor.importNoFile");
								} } })
							]
						}),
						new Label({ text: this.t("editor.importPaste"), labelFor: "fioriGuideEditorImportText" }).addStyleClass("sapUiSmallMarginTop"),
						new TextArea("fioriGuideEditorImportText", { width: "100%", rows: 6, valueLiveUpdate: true, value: "{/pasted}",
							liveChange: function (oEvent) {
								oDialogModel.setProperty("/pasted", oEvent.getParameter("value"));
								reparse();
							} }).addStyleClass("fioriGuideEditorJson"),
						new MessageStrip({ text: "{/problems}", type: "Warning", showIcon: true, visible: "{= !!${/problems} }" }).addStyleClass("sapUiTinyMarginTop"),
						new Title({ text: { path: "/tours", formatter: function (a) {
							return that.t("editor.importFound", [(a || []).length]);
						} }, level: "H5" }).addStyleClass("sapUiSmallMarginTop"),
						oList,
						new CheckBox("fioriGuideEditorImportPublish", { wrapping: true, text: this.t("editor.importPublish"), selected: "{/publish}", visible: "{/dbEnabled}" })
					]
				}).addStyleClass("sapUiSmallMargin")
			],
			beginButton: oImportButton,
			endButton: new Button({ text: this.t("editor.cancel"), press: function () {
				oDialog.close();
			} }),
			afterClose: function () {
				oDialog.destroy();
				oFileInput.remove();
			}
		});
		oDialog.setModel(oDialogModel);
		oDialog.addStyleClass("sapUiSizeCompact");
		oDialog.open();
		return oDialog;
	};

	/** Saves imported tours as drafts and, when asked, publishes them one after the other. */
	TourEditor.prototype._importTours = function (aTours, bPublish) {
		var that = this;
		aTours.forEach(function (oTour) {
			DraftStore.save(oTour);
		});
		var iPublished = 0;
		var pPublish = Promise.resolve();
		if (bPublish) {
			pPublish = this._ensurePublishKey().then(function () {
				that._oPage.setBusy(true);
				return aTours.reduce(function (p, oTour) {
					return p.then(function () {
						return that._oPlugin.publishTour(oTour);
					}).then(function () {
						iPublished++;
					});
				}, Promise.resolve());
			}).then(function () {
				that._oPage.setBusy(false);
			}, function (oError) {
				that._oPage.setBusy(false);
				if (!oError || oError.message !== "cancelled") {
					that._showDatabaseError(oError);
				}
			});
		}
		return pPublish.then(function () {
			return that._oPlugin.onDraftsChanged();
		}).then(function () {
			return that.refreshContext();
		}).then(function () {
			var aKeys = (that._oModel.getProperty("/tours") || []).map(function (oItem) {
				return oItem.key;
			});
			var oHere = aTours.filter(function (oTour) {
				return aKeys.indexOf(oTour.id) >= 0;
			})[0];
			if (oHere) {
				that._oModel.setProperty("/selectedTourKey", oHere.id);
				return that._loadTour(oHere.id);
			}
		}).then(function () {
			var iDrafts = aTours.length - iPublished;
			MessageToast.show(iPublished && !iDrafts ? that.t("editor.importedDb", [iPublished])
				: iPublished ? that.t("editor.importedMixed", [iPublished, iDrafts])
					: that.t("editor.importedDrafts", [iDrafts]), { duration: 4000 });
		});
	};

	/** Loads a guide into the editor, also one of another app, and selects it in the list. */
	TourEditor.prototype._openTour = function (sId) {
		var that = this;
		return this._oPlugin.loadTourById(sId).then(function (oTour) {
			var aItems = (that._oModel.getProperty("/tours") || []).slice();
			if (!aItems.some(function (oItem) {
				return oItem.key === sId;
			})) {
				aItems = aItems.concat(that._tourItems([oTour]).slice(1));
				that._oModel.setProperty("/tours", aItems);
			}
			that._setTour(that._editorTour(oTour));
			that._oModel.setProperty("/selectedTourKey", sId);
			return that._updateDatabaseIds();
		});
	};

	/** "Open guide": every guide (published, deployed, drafts, templates), whatever app it is for. */
	TourEditor.prototype._openAnyTour = function () {
		var that = this;
		return this._confirmLeave().then(function (bGo) {
			if (!bGo) {
				return null;
			}
			that._oPage.setBusy(true);
			return Promise.all([that._oPlugin.getAllTours(), that._updateDatabaseIds()]).then(function (aResults) {
				that._oPage.setBusy(false);
				return that._showOpenDialog(aResults[0]);
			}, function (oError) {
				that._oPage.setBusy(false);
				that._showDatabaseError(oError);
			});
		});
	};

	TourEditor.prototype._showOpenDialog = function (aTours) {
		var that = this;
		var aDbIds = this._oModel.getProperty("/dbIds") || [];
		var aItems = aTours.map(function (oTour) {
			var bPublished = aDbIds.indexOf(oTour.id) >= 0;
			var bDraft = !!DraftStore.get(oTour.id);
			var sState = bPublished ? (bDraft ? "changed" : "published") : bDraft ? "draft" : "file";
			return {
				id: oTour.id,
				title: (Text.resolve(oTour.title) || oTour.id) + (TourTemplate.isTemplate(oTour) ? " " + that.t("editor.templateSuffix") : ""),
				info: that.t("editor.openState." + sState),
				infoState: sState === "changed" ? "Warning" : sState === "published" ? "Success" : "None",
				where: AppMatch.labelOf(oTour)
			};
		}).sort(function (a, b) {
			return a.title.localeCompare(b.title);
		});
		return new Promise(function (resolve) {
			sap.ui.require(["sap/m/SelectDialog", "sap/m/StandardListItem", "sap/ui/model/Filter", "sap/ui/model/FilterOperator"],
				function (SelectDialog, StandardListItem, Filter, FilterOperator) {
					var oDialog = new SelectDialog("fioriGuideEditorOpenDialog", {
						title: that.t("editor.openAny"),
						noDataText: that.t("editor.openNone"),
						items: {
							path: "/items",
							template: new StandardListItem({ title: "{title}", description: "{where}", info: "{info}",
								infoState: "{infoState}" })
						},
						search: function (oEvent) {
							var sValue = oEvent.getParameter("value");
							oEvent.getSource().getBinding("items").filter(sValue ? [new Filter({
								filters: [new Filter("title", FilterOperator.Contains, sValue), new Filter("where", FilterOperator.Contains, sValue),
									new Filter("id", FilterOperator.Contains, sValue)],
								and: false
							})] : []);
						},
						confirm: function (oEvent) {
							var oItem = oEvent.getParameter("selectedItem");
							var sId = oItem && oItem.getBindingContext().getProperty("id");
							oDialog.destroy();
							resolve(sId ? that._openTour(sId) : null);
						},
						cancel: function () {
							oDialog.destroy();
							resolve(null);
						}
					});
					oDialog.setModel(new JSONModel({ items: aItems }));
					oDialog.addStyleClass("sapUiSizeCompact");
					oDialog.open();
				});
		});
	};

	/* ---------------------------------------------------------------------- */
	/* Templates                                                               */
	/* ---------------------------------------------------------------------- */

	/** The keys of a template with their label and example value (shown while "template" is on). */
	/* ---------------------------------------------------------------------- */
	/* Step conditions ("showIf"): one guide, different paths                   */
	/* ---------------------------------------------------------------------- */

	/** Form fields for "Show this step only when ...", bound to the selected step. */
	TourEditor.prototype._createConditionControls = function () {
		var that = this;
		var fnChange = this._markDirty.bind(this);
		var fnKindChange = function () {
			that._markDirty();
			// "the value from step ...": preselect the step just before this one
			var oCtx = that._oStepForm.getBindingContext();
			var oStep = oCtx && oCtx.getObject();
			var aEarlier = that._oModel.getProperty("/condSteps") || [];
			if (oStep && oStep.condKind === "step" && !oStep.condStep && aEarlier.length) {
				that._setConditionStep(aEarlier[aEarlier.length - 1].key);
			}
		};
		var bValueKinds = "{= ${condKind} === 'step' || ${condKind} === 'field' }";
		var bTargetKinds = "{= ${condKind} === 'field' || ${condKind} === 'element' || ${condKind} === 'noElement' || ${condKind} === 'error' || ${condKind} === 'noError' }";
		var bErrorKinds = "{= ${condKind} === 'error' || ${condKind} === 'noError' }";
		return [
			new Label({ text: this.t("editor.cond.label"), wrapping: true, labelFor: "fioriGuideEditorCondKind" }).addStyleClass("sapUiSmallMarginTop"),
			new Select("fioriGuideEditorCondKind", {
				width: "100%",
				selectedKey: "{condKind}",
				change: fnKindChange,
				items: ConditionForm.KINDS.map(function (sKind) {
					return new Item({ key: sKind, text: that.t("editor.cond.kind." + sKind) });
				})
			}),
			new Select("fioriGuideEditorCondStep", {
				width: "100%",
				visible: "{= ${condKind} === 'step' }",
				selectedKey: "{condStep}",
				forceSelection: false,
				change: function (oEvent) {
					that._setConditionStep(oEvent.getParameter("selectedItem").getKey());
				},
				items: { path: "/condSteps", template: new Item({ key: "{key}", text: "{text}" }), templateShareable: false }
			}),
			new MText({ text: this.t("editor.cond.noEarlierStep"), visible: { parts: ["condKind", "/condSteps"], formatter: function (sKind, aSteps) {
				return sKind === "step" && !(aSteps && aSteps.length);
			} } })
				.addStyleClass("fioriGuideEditorContinues"),
			new HBox({
				alignItems: "Center",
				visible: bTargetKinds,
				items: [
					new ObjectStatus({
						text: { parts: ["condTargetLabel", "condKind"], formatter: function (sLabel, sKind) {
							return sLabel || that.t(sKind === "error" || sKind === "noError" ? "editor.error.anyField" : "editor.cond.noTarget");
						} },
						icon: "sap-icon://cursor-arrow",
						state: "{= ${condTarget} || ${condKind} === 'error' || ${condKind} === 'noError' ? 'Success' : 'Warning' }"
					}).addStyleClass("fioriGuideEditorTarget"),
					new Button("fioriGuideEditorCondAnyError", { text: this.t("editor.error.any"), type: "Transparent",
						visible: "{= !!${condTarget} && (${condKind} === 'error' || ${condKind} === 'noError') }",
						press: function () {
							var oCtx = that._oStepForm.getBindingContext();
							that._oModel.setProperty(oCtx.getPath() + "/condTarget", null);
							that._oModel.setProperty(oCtx.getPath() + "/condTargetLabel", "");
							that._markDirty();
						} }),
					new Button("fioriGuideEditorCondPick", { text: this.t("editor.cond.pick"), type: "Transparent", icon: "sap-icon://touch",
						press: this._pickConditionTarget.bind(this) }),
					new Button("fioriGuideEditorCondSame", { text: this.t("editor.cond.sameAsStep"), type: "Transparent",
						visible: "{= !!${target} }",
						press: function () {
							var oCtx = that._oStepForm.getBindingContext();
							var oStep = oCtx && oCtx.getObject();
							if (oStep && oStep.target) {
								that._oModel.setProperty(oCtx.getPath() + "/condTarget", oStep.target);
								that._oModel.setProperty(oCtx.getPath() + "/condTargetLabel", oStep.targetLabel || that._describeTarget(oStep.target));
								that._markDirty();
							}
						} })
				]
			}),
			new Select("fioriGuideEditorCondNot", {
				width: "100%",
				visible: bValueKinds,
				selectedKey: "{= ${condNot} ? 'not' : 'is' }",
				change: function (oEvent) {
					var oCtx = that._oStepForm.getBindingContext();
					that._oModel.setProperty(oCtx.getPath() + "/condNot", oEvent.getParameter("selectedItem").getKey() === "not");
					that._markDirty();
				},
				items: [
					new Item({ key: "is", text: this.t("editor.cond.is") }),
					new Item({ key: "not", text: this.t("editor.cond.isNot") })
				]
			}),
			new Input("fioriGuideEditorCondValue", {
				visible: bValueKinds,
				value: "{condValue}",
				valueLiveUpdate: true,
				placeholder: this.t("editor.cond.valuePlaceholder"),
				liveChange: fnChange
			}),
			new Input("fioriGuideEditorCondErrText", {
				visible: bErrorKinds,
				value: "{condErrText}",
				valueLiveUpdate: true,
				placeholder: this.t("editor.error.textPlaceholder"),
				liveChange: fnChange
			}),
			new Input("fioriGuideEditorCondRoute", {
				visible: "{= ${condKind} === 'route' }",
				value: "{condRoute}",
				valueLiveUpdate: true,
				placeholder: this.t("editor.cond.routePlaceholder"),
				liveChange: fnChange
			}),
			new Button("fioriGuideEditorCondRouteHere", { text: this.t("editor.cond.routeHere"), type: "Transparent", icon: "sap-icon://map",
				visible: "{= ${condKind} === 'route' }",
				press: function () {
					var oCtx = that._oStepForm.getBindingContext();
					var sHash = String(window.location.hash || "").replace(/^#/, "").split("?")[0].split("&/")[0];
					that._oModel.setProperty(oCtx.getPath() + "/condRoute", "^" + escapeRegex(sHash));
					that._markDirty();
				} }),
			new Input("fioriGuideEditorCondUsers", {
				visible: "{= ${condKind} === 'user' }",
				value: "{condUsers}",
				valueLiveUpdate: true,
				placeholder: this.t("editor.cond.usersPlaceholder"),
				liveChange: fnChange
			}),
			new TextArea("fioriGuideEditorCondJson", {
				visible: "{= ${condKind} === 'custom' }",
				value: "{condJson}",
				rows: 5,
				width: "100%",
				valueLiveUpdate: true,
				valueState: { parts: ["condKind", "condJson"], formatter: function (sKind, sJson) {
					return ConditionForm.jsonError({ condKind: sKind, condJson: sJson }) ? "Error" : "None";
				} },
				valueStateText: this.t("editor.cond.jsonError"),
				liveChange: fnChange
			}),
			new MText("fioriGuideEditorCondHint", {
				visible: "{= !!${condKind} && ${condKind} !== 'always' }",
				text: { path: "condKind", formatter: function (sKind) {
					return sKind && sKind !== "always" ? that.t("editor.cond.hint." + sKind) : "";
				} }
			}).addStyleClass("fioriGuideEditorContinues sapUiTinyMarginTop")
		];
	};

	/**
	 * Steps before iIndex, for "the value from step ...". Keys are step ids (a step without one
	 * gets it when it is chosen, so moving steps later doesn't change what is checked).
	 */
	TourEditor.prototype._earlierSteps = function (iIndex) {
		var that = this;
		return this._steps().slice(0, Math.max(iIndex, 0)).map(function (oStep, i) {
			return {
				key: oStep.id || "step-" + (i + 1),
				text: that.t("editor.cond.stepItem", [i + 1, oStep.title || that.t("editor.untitled")])
					+ (oStep.target && oStep.quality !== "none" ? "" : " " + that.t("editor.cond.stepNoField"))
			};
		});
	};

	/** Sets the step whose value the selected step checks, and gives that step a fixed id. */
	TourEditor.prototype._setConditionStep = function (sKey) {
		var iIndex = this._oModel.getProperty("/selectedStep");
		var aSteps = this._steps();
		var aEarlier = this._earlierSteps(iIndex);
		var iRef = aEarlier.map(function (o) {
			return o.key;
		}).indexOf(sKey);
		if (iRef >= 0 && !aSteps[iRef].id) {
			sKey = this._fixStepId(iRef, sKey);
			this._oModel.setProperty("/condSteps", this._earlierSteps(iIndex));
		}
		this._oModel.setProperty("/tour/steps/" + iIndex + "/condStep", sKey);
		this._markDirty();
	};

	/** Picks the field / element the condition looks at. */
	TourEditor.prototype._pickConditionTarget = function () {
		var that = this;
		var iIndex = this._oModel.getProperty("/selectedStep");
		this._pick().then(function (oPick) {
			if (!oPick) {
				return;
			}
			var sPath = "/tour/steps/" + iIndex;
			that._oModel.setProperty(sPath + "/condTarget", oPick.target);
			that._oModel.setProperty(sPath + "/condTargetLabel", oPick.label);
			that._markDirty();
			that._showStep(iIndex);
		});
	};

	/** Gives step iRef the id sKey (or sKey-2, ... when another step has it) and returns it. */
	TourEditor.prototype._fixStepId = function (iRef, sKey) {
		var mUsed = {};
		this._steps().forEach(function (oStep) {
			if (oStep.id) {
				mUsed[oStep.id] = true;
			}
		});
		var sId = sKey;
		for (var n = 2; mUsed[sId]; n++) {
			sId = sKey + "-" + n;
		}
		this._oModel.setProperty("/tour/steps/" + iRef + "/id", sId);
		return sId;
	};

	/* ---------------------------------------------------------------------- */
	/* Sub flows ("branches") and "Then go to"                                  */
	/* ---------------------------------------------------------------------- */

	/** Every step but iIndex, for "go to step" (keys are step ids, see _setStepRef). */
	TourEditor.prototype._otherSteps = function (iIndex) {
		var that = this;
		var aOut = [];
		this._steps().forEach(function (oStep, i) {
			if (i !== iIndex) {
				aOut.push({ key: oStep.id || "step-" + (i + 1),
					text: that.t("editor.cond.stepItem", [i + 1, oStep.title || that.t("editor.untitled")]) });
			}
		});
		return aOut;
	};

	/** "Then go to": the next step (default), the guide ends, or any other step. */
	TourEditor.prototype._updateNextChoices = function (iIndex) {
		this._oModel.setProperty("/nextChoices", [
			{ key: "", text: this.t("editor.next.default") },
			{ key: "end", text: this.t("editor.next.end") }
		].concat(this._otherSteps(iIndex)));
	};

	/** Guides a sub flow can play (not templates, not this guide). */
	TourEditor.prototype._loadSubGuides = function () {
		var that = this;
		if (!this._oPlugin.getAllTours) {
			return;
		}
		this._oPlugin.getAllTours().then(function (aTours) {
			var sOwn = that._oModel.getProperty("/tour/id");
			var mSeen = {};
			that._oModel.setProperty("/subGuides", (aTours || []).filter(function (oTour) {
				if (!oTour || !oTour.id || oTour.id === sOwn || TourTemplate.isTemplate(oTour) || mSeen[oTour.id]) {
					return false;
				}
				mSeen[oTour.id] = true;
				return true;
			}).map(function (oTour) {
				return { key: oTour.id, text: Text.resolve(oTour.title) || oTour.id };
			}));
		}, function () {
			// the list stays as it was
		});
	};

	/** Sets a "go to step" field (brGoTo / nextStep) of the selected step; the step gone to gets a fixed id. */
	TourEditor.prototype._setStepRef = function (sProperty, sKey) {
		var iIndex = this._oModel.getProperty("/selectedStep");
		if (sKey && sKey !== "end") {
			var aSteps = this._steps();
			var iRef = this._otherSteps(iIndex).map(function (o) {
				return o.key;
			}).indexOf(sKey);
			if (iRef >= 0) {
				var iStep = iRef >= iIndex ? iRef + 1 : iRef;
				if (!aSteps[iStep].id) {
					sKey = this._fixStepId(iStep, sKey);
					this._oModel.setProperty("/otherSteps", this._otherSteps(iIndex));
					this._updateNextChoices(iIndex);
				}
			}
		}
		this._oModel.setProperty("/tour/steps/" + iIndex + "/" + sProperty, sKey);
		this._markDirty();
	};

	TourEditor.prototype._pickBranchTarget = function () {
		var that = this;
		var iIndex = this._oModel.getProperty("/selectedStep");
		this._pick().then(function (oPick) {
			if (!oPick) {
				return;
			}
			var sPath = "/tour/steps/" + iIndex;
			that._oModel.setProperty(sPath + "/brTarget", oPick.target);
			that._oModel.setProperty(sPath + "/brTargetLabel", oPick.label);
			that._markDirty();
			that._showStep(iIndex);
		});
	};

	/** Form fields for "Sub flow" and "Then go to", bound to the selected step. */
	TourEditor.prototype._createBranchControls = function () {
		var that = this;
		var fnChange = this._markDirty.bind(this);
		var fnPath = function () {
			var oCtx = that._oStepForm.getBindingContext();
			return oCtx ? oCtx.getPath() : null;
		};
		var bOn = "{= !!${brWhen} && ${brWhen} !== 'none' && ${brWhen} !== 'custom' }";
		return [
			new Label({ text: this.t("editor.branch.label"), wrapping: true, labelFor: "fioriGuideEditorBranchWhen" }).addStyleClass("sapUiSmallMarginTop"),
			new Select("fioriGuideEditorBranchWhen", {
				width: "100%",
				selectedKey: "{brWhen}",
				change: fnChange,
				items: BranchForm.WHENS.map(function (sWhen) {
					return new Item({ key: sWhen, text: that.t("editor.branch.when." + sWhen) });
				})
			}),
			new HBox({
				alignItems: "Center",
				visible: bOn,
				items: [
					new ObjectStatus({
						text: { parts: ["brTargetLabel", "brWhen"], formatter: function (sLabel, sWhen) {
							return sLabel || that.t(sWhen === "error" ? "editor.error.anyField" : "editor.cond.noTarget");
						} },
						icon: "sap-icon://cursor-arrow",
						state: "{= ${brTarget} || ${brWhen} === 'error' ? 'Success' : 'Warning' }"
					}).addStyleClass("fioriGuideEditorTarget"),
					new Button("fioriGuideEditorBranchAnyError", { text: this.t("editor.error.any"), type: "Transparent",
						visible: "{= !!${brTarget} && ${brWhen} === 'error' }",
						press: function () {
							var sPath = fnPath();
							that._oModel.setProperty(sPath + "/brTarget", null);
							that._oModel.setProperty(sPath + "/brTargetLabel", "");
							that._markDirty();
						} }),
					new Button("fioriGuideEditorBranchPick", { text: this.t("editor.cond.pick"), type: "Transparent", icon: "sap-icon://touch",
						press: this._pickBranchTarget.bind(this) }),
					new Button("fioriGuideEditorBranchSame", { text: this.t("editor.cond.sameAsStep"), type: "Transparent",
						visible: "{= !!${target} }",
						press: function () {
							var sPath = fnPath();
							var oStep = sPath && that._oModel.getProperty(sPath);
							if (oStep && oStep.target) {
								that._oModel.setProperty(sPath + "/brTarget", oStep.target);
								that._oModel.setProperty(sPath + "/brTargetLabel", oStep.targetLabel || that._describeTarget(oStep.target));
								that._markDirty();
							}
						} })
				]
			}),
			new Select("fioriGuideEditorBranchNot", {
				width: "100%",
				visible: "{= ${brWhen} === 'value' }",
				selectedKey: "{= ${brNot} ? 'not' : 'is' }",
				change: function (oEvent) {
					that._oModel.setProperty(fnPath() + "/brNot", oEvent.getParameter("selectedItem").getKey() === "not");
					that._markDirty();
				},
				items: [
					new Item({ key: "is", text: this.t("editor.cond.is") }),
					new Item({ key: "not", text: this.t("editor.cond.isNot") })
				]
			}),
			new Input("fioriGuideEditorBranchValue", {
				visible: "{= ${brWhen} === 'value' }",
				value: "{brValue}",
				valueLiveUpdate: true,
				placeholder: this.t("editor.cond.valuePlaceholder"),
				liveChange: fnChange
			}),
			new Input("fioriGuideEditorBranchErrText", {
				visible: "{= ${brWhen} === 'error' }",
				value: "{brErrText}",
				valueLiveUpdate: true,
				placeholder: this.t("editor.error.textPlaceholder"),
				liveChange: fnChange
			}),
			new Select("fioriGuideEditorBranchAction", {
				width: "100%",
				visible: bOn,
				selectedKey: "{brAction}",
				change: fnChange,
				items: [
					new Item({ key: "play", text: this.t("editor.branch.action.play") }),
					new Item({ key: "goTo", text: this.t("editor.branch.action.goTo") })
				]
			}),
			new Select("fioriGuideEditorBranchPlay", {
				width: "100%",
				visible: "{= " + bOn.slice(3, -1) + " && ${brAction} === 'play' }",
				selectedKey: "{brPlay}",
				forceSelection: false,
				change: fnChange,
				items: { path: "/subGuides", template: new Item({ key: "{key}", text: "{text}" }), templateShareable: false }
			}),
			new Select("fioriGuideEditorBranchThen", {
				width: "100%",
				visible: "{= " + bOn.slice(3, -1) + " && ${brAction} === 'play' }",
				selectedKey: "{brThen}",
				change: fnChange,
				items: [
					new Item({ key: "next", text: this.t("editor.branch.then.next") }),
					new Item({ key: "same", text: this.t("editor.branch.then.same") }),
					new Item({ key: "end", text: this.t("editor.branch.then.end") })
				]
			}),
			new Select("fioriGuideEditorBranchGoTo", {
				width: "100%",
				visible: "{= " + bOn.slice(3, -1) + " && ${brAction} === 'goTo' }",
				selectedKey: "{brGoTo}",
				forceSelection: false,
				change: function (oEvent) {
					that._setStepRef("brGoTo", oEvent.getParameter("selectedItem").getKey());
				},
				items: { path: "/otherSteps", template: new Item({ key: "{key}", text: "{text}" }), templateShareable: false }
			}),
			new TextArea("fioriGuideEditorBranchJson", {
				visible: "{= ${brWhen} === 'custom' }",
				value: "{brJson}",
				rows: 6,
				width: "100%",
				valueLiveUpdate: true,
				valueState: { parts: ["brWhen", "brJson"], formatter: function (sWhen, sJson) {
					return BranchForm.jsonError({ brWhen: sWhen, brJson: sJson }) ? "Error" : "None";
				} },
				valueStateText: this.t("editor.cond.jsonError"),
				liveChange: fnChange
			}),
			new MText("fioriGuideEditorBranchHint", {
				visible: "{= !!${brWhen} && ${brWhen} !== 'none' }",
				text: { path: "brWhen", formatter: function (sWhen) {
					return sWhen && sWhen !== "none" ? that.t("editor.branch.hint." + sWhen) : "";
				} }
			}).addStyleClass("fioriGuideEditorContinues sapUiTinyMarginTop"),
			new Label({ text: this.t("editor.next.label"), wrapping: true, labelFor: "fioriGuideEditorNextStep" }).addStyleClass("sapUiSmallMarginTop"),
			new Select("fioriGuideEditorNextStep", {
				width: "100%",
				selectedKey: "{nextStep}",
				change: function (oEvent) {
					that._setStepRef("nextStep", oEvent.getParameter("selectedItem").getKey());
				},
				items: {
					path: "/nextChoices",
					template: new Item({ key: "{key}", text: "{text}" }),
					templateShareable: false
				}
			})
		];
	};

	TourEditor.prototype._createTemplatePanel = function () {
		var that = this;
		return new VBox("fioriGuideEditorTemplatePanel", {
			visible: "{= !!${/tour/template} }",
			items: [
				// setText, not the constructor: the braces of {{key}} would be read as a binding
				new MessageStrip({ type: "Information", showIcon: true }).setText(this.t("editor.templateInfo", [TourTemplate.placeholder("customer")]))
					.addStyleClass("sapUiTinyMarginBottom"),
				new MText({ text: this.t("editor.templateNoKeys"), visible: "{= !(${/tour/templateFields} || []).length }" }),
				new VBox({
					items: {
						path: "/tour/templateFields",
						templateShareable: false,
						factory: function (sId) {
							return new VBox(sId, {
								items: [
									new Label({ text: { path: "key", formatter: function (sKey) {
										return that.t("editor.templateKey", [TourTemplate.placeholder(sKey)]);
									} }, wrapping: true }),
									new HBox({
										items: [
											new Input({ value: "{label}", valueLiveUpdate: true, placeholder: that.t("editor.templateLabel"),
												tooltip: that.t("editor.templateLabel"), liveChange: that._markDirty.bind(that) })
												.setLayoutData(new FlexItemData({ growFactor: 1 })).addStyleClass("sapUiTinyMarginEnd"),
											new Input({ value: "{default}", valueLiveUpdate: true, placeholder: that.t("editor.templateExample"),
												tooltip: that.t("editor.templateExample"), liveChange: that._markDirty.bind(that) })
												.setLayoutData(new FlexItemData({ growFactor: 1 }))
										]
									})
								]
							}).addStyleClass("fioriGuideEditorTemplateKey");
						}
					}
				})
			]
		}).addStyleClass("fioriGuideEditorTemplatePanel");
	};

	/** Replaces the selected step's value with a {{key}}; the old value becomes its example. */
	TourEditor.prototype._makeKey = function () {
		var that = this;
		var iIndex = this._oModel.getProperty("/selectedStep");
		var sPath = "/tour/steps/" + iIndex;
		var oStep = this._oModel.getProperty(sPath);
		if (!oStep) {
			return null;
		}
		var sValue = String(oStep.value || "");
		var oInput = new Input("fioriGuideEditorKeyName", { width: "100%", value: TourTemplate.keyFrom(oStep.title) || "value" + (iIndex + 1) });
		var oDialog = new Dialog("fioriGuideEditorKeyDialog", {
			title: this.t("editor.makeKeyTitle"),
			contentWidth: "24rem",
			content: [
				new VBox({
					items: [
						new MText().setText(this.t("editor.makeKeyInfo", [sValue || "-"])).addStyleClass("sapUiSmallMarginBottom"),
						new Label({ text: this.t("editor.keyName"), labelFor: "fioriGuideEditorKeyName" }),
						oInput
					]
				}).addStyleClass("sapUiSmallMargin")
			],
			beginButton: new Button("fioriGuideEditorKeyOk", { text: this.t("editor.ok"), type: "Emphasized", press: function () {
				var sKey = TourTemplate.keyFrom(oInput.getValue());
				if (!sKey) {
					oInput.setValueState("Error");
					return;
				}
				var aFields = (that._oModel.getProperty("/tour/templateFields") || []).filter(function (o) {
					return o.key !== sKey;
				});
				aFields.push({ key: sKey, label: TourTemplate.labelOf(sKey), "default": sValue });
				that._oModel.setProperty("/tour/templateFields", aFields);
				that._oModel.setProperty(sPath + "/value", TourTemplate.placeholder(sKey));
				that._markDirty();
				oDialog.close();
			} }),
			endButton: new Button({ text: this.t("editor.cancel"), press: function () {
				oDialog.close();
			} }),
			afterClose: function () {
				oDialog.destroy();
			}
		});
		oDialog.addStyleClass("sapUiSizeCompact");
		oDialog.open();
		return oDialog;
	};

	/** "New guide from template": choose a template, fill in its keys, open the new guide. */
	TourEditor.prototype._openFromTemplate = function () {
		var that = this;
		this._oPage.setBusy(true);
		return Promise.all([this._oPlugin.getTemplates(), this._oPlugin.getAllTourIds().catch(function () {
			return [];
		})]).then(function (aResults) {
			var aTemplates = aResults[0];
			that._aTakenIds = aResults[1];
			that._oPage.setBusy(false);
			if (!aTemplates.length) {
				MessageBox.information(that.t("editor.noTemplates"));
				return null;
			}
			return that._showFromTemplateDialog(aTemplates);
		}, function (oError) {
			that._oPage.setBusy(false);
			that._showDatabaseError(oError);
		});
	};

	TourEditor.prototype._showFromTemplateDialog = function (aTemplates) {
		var that = this;
		var mLoaded = {};
		var oDialogModel = new JSONModel({
			templates: aTemplates.map(function (oTour) {
				return { key: oTour.id, text: (Text.resolve(oTour.title) || oTour.id) + " · " + AppMatch.labelOf(oTour) };
			}),
			selected: aTemplates[0].id,
			title: "",
			titlePlaceholder: "",
			fields: [],
			busy: false
		});

		function load(sId) {
			var oEntry = aTemplates.filter(function (o) {
				return o.id === sId;
			})[0];
			oDialogModel.setProperty("/busy", true);
			var p = Array.isArray(oEntry.steps) ? Promise.resolve(oEntry) : that._oPlugin.loadTourById(sId);
			return p.then(function (oFull) {
				mLoaded[sId] = oFull;
				oDialogModel.setProperty("/fields", TourTemplate.fieldsOf(oFull).map(function (oField) {
					return Object.assign({ value: oField["default"] }, oField);
				}));
				oDialogModel.setProperty("/title", "");
				oDialogModel.setProperty("/titlePlaceholder", Text.resolve(oFull.title) || "");
				oDialogModel.setProperty("/busy", false);
			}, function (oError) {
				oDialogModel.setProperty("/busy", false);
				that._showDatabaseError(oError);
			});
		}

		var oDialog = new Dialog("fioriGuideEditorTemplateDialog", {
			title: this.t("editor.fromTemplateTitle"),
			contentWidth: "30rem",
			resizable: true,
			draggable: true,
			busyIndicatorDelay: 0,
			busy: "{/busy}",
			content: [
				new VBox({
					items: [
						new Label({ text: this.t("editor.templateChoose"), labelFor: "fioriGuideEditorTemplateSelect" }),
						new Select("fioriGuideEditorTemplateSelect", {
							width: "100%",
							selectedKey: "{/selected}",
							items: { path: "/templates", template: new Item({ key: "{key}", text: "{text}" }), templateShareable: false },
							change: function (oEvent) {
								load(oEvent.getParameter("selectedItem").getKey());
							}
						}),
						new Label({ text: this.t("editor.templateNewTitle"), labelFor: "fioriGuideEditorTemplateTitle" }).addStyleClass("sapUiSmallMarginTop"),
						new Input("fioriGuideEditorTemplateTitle", { value: "{/title}", valueLiveUpdate: true, placeholder: "{/titlePlaceholder}" }),
						new Title({ text: this.t("editor.templateValues"), level: "H5", visible: "{= ${/fields}.length > 0 }" }).addStyleClass("sapUiSmallMarginTop"),
						new VBox({
							items: {
								path: "/fields",
								templateShareable: false,
								factory: function (sId, oCtx) {
									var sInputId = "fioriGuideEditorTemplateValue-" + oCtx.getProperty("key");
									return new VBox(sId, {
										items: [
											new Label({ text: "{label}", labelFor: sInputId, wrapping: true }),
											new Input(sInputId, { value: "{value}", valueLiveUpdate: true, liveChange: function (oEvent) {
												oEvent.getSource().setValueState("None");
											} })
												.setPlaceholder(TourTemplate.placeholder(oCtx.getProperty("key")))
										]
									});
								}
							}
						})
					]
				}).addStyleClass("sapUiSmallMargin")
			],
			beginButton: new Button("fioriGuideEditorTemplateCreate", { text: this.t("editor.templateCreate"), type: "Emphasized", press: function () {
				var oTemplate = mLoaded[oDialogModel.getProperty("/selected")];
				if (!oTemplate) {
					return;
				}
				var mValues = {};
				var bMissing = false;
				oDialogModel.getProperty("/fields").forEach(function (oField) {
					var sValue = String(oField.value === undefined || oField.value === null ? "" : oField.value).trim();
					var oInput = sap.ui.getCore().byId("fioriGuideEditorTemplateValue-" + oField.key);
					if (oInput) {
						oInput.setValueState(sValue ? "None" : "Error");
					}
					bMissing = bMissing || !sValue;
					mValues[oField.key] = sValue;
				});
				if (bMissing) {
					MessageToast.show(that.t("editor.templateNeedValues"));
					return;
				}
				var sTitle = String(oDialogModel.getProperty("/title") || "").trim();
				oDialog.close();
				that._createFromTemplate(oTemplate, mValues, sTitle);
			} }),
			endButton: new Button({ text: this.t("editor.cancel"), press: function () {
				oDialog.close();
			} }),
			afterClose: function () {
				oDialog.destroy();
			}
		});
		oDialog.setModel(oDialogModel);
		oDialog.addStyleClass("sapUiSizeCompact");
		oDialog.open();
		load(aTemplates[0].id);
		return oDialog;
	};

	/** Opens a new, unsaved guide made from the template; the author then saves or publishes it. */
	TourEditor.prototype._createFromTemplate = function (oTemplate, mValues, sTitle) {
		var oTour = TourTemplate.fill(oTemplate, mValues);
		if (sTitle) {
			oTour.title = sTitle;
		}
		var oEditorTour = this._editorTour(oTour);
		oEditorTour.id = ""; // a new guide: Save gives it its own id, never the template's
		oEditorTour.takenIds = (this._aTakenIds || []).concat([oTemplate.id]);
		this._oModel.setProperty("/selectedTourKey", NEW_TOUR_KEY);
		this._setTour(oEditorTour);
		this._markDirty();
		MessageToast.show(this.t("editor.templateCreated"), { duration: 5000 });
	};


	TourEditor._slug = slug;
	TourEditor._screenPattern = screenPattern;
	return TourEditor;
});
