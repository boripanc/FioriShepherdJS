/**
 * Guide manager: an application of its own (hosted on any web server, not in the Launchpad)
 * where authors see every guide and template, change their flow (step order and what each step
 * does), settings and template keys, and publish, unpublish or discard drafts. It uses the same
 * tour database (n8n) as the plugin. Its drafts stay in the author's browser on the manager's
 * server until they are published.
 *
 * Picking elements on a screen still needs the editor in the Launchpad (it has to run inside
 * the app); here a step's element is shown and can be changed as JSON.
 */
sap.ui.define([
	"sap/ui/model/json/JSONModel",
	"sap/ui/model/resource/ResourceModel",
	"sap/m/SplitApp",
	"sap/m/Page",
	"sap/m/Title",
	"sap/m/Button",
	"sap/m/Label",
	"sap/m/Input",
	"sap/m/TextArea",
	"sap/m/CheckBox",
	"sap/m/Select",
	"sap/m/SearchField",
	"sap/m/SegmentedButton",
	"sap/m/SegmentedButtonItem",
	"sap/m/List",
	"sap/m/ObjectListItem",
	"sap/m/ObjectAttribute",
	"sap/m/ObjectStatus",
	"sap/m/CustomListItem",
	"sap/m/HBox",
	"sap/m/VBox",
	"sap/m/Text",
	"sap/m/Toolbar",
	"sap/m/ToolbarSpacer",
	"sap/m/OverflowToolbar",
	"sap/m/OverflowToolbarButton",
	"sap/m/IconTabBar",
	"sap/m/IconTabFilter",
	"sap/m/MessageStrip",
	"sap/m/MessageToast",
	"sap/m/MessageBox",
	"sap/m/Dialog",
	"sap/m/Table",
	"sap/m/Column",
	"sap/m/ColumnListItem",
	"sap/m/RadioButtonGroup",
	"sap/m/RadioButton",
	"sap/m/FlexItemData",
	"sap/ui/core/Item",
	"sap/ui/core/Icon",
	"sap/ui/core/HTML",
	"sap/ui/core/dnd/DragDropInfo",
	"sap/ui/Device",
	"./lib/TourStore",
	"./lib/TourTemplate",
	"./lib/Text",
	"./lib/editor/TourImport",
	"./GuideSource",
	"./StepForm"
], function (JSONModel, ResourceModel, SplitApp, Page, Title, Button, Label, Input, TextArea, CheckBox, Select, SearchField,
	SegmentedButton, SegmentedButtonItem, List, ObjectListItem, ObjectAttribute, ObjectStatus, CustomListItem, HBox, VBox, MText,
	Toolbar, ToolbarSpacer, OverflowToolbar, OverflowToolbarButton, IconTabBar, IconTabFilter, MessageStrip, MessageToast,
	MessageBox, Dialog, Table, Column, ColumnListItem, RadioButtonGroup, RadioButton, FlexItemData, Item, Icon, HTML,
	DragDropInfo, Device, TourStore, TourTemplate, Text, TourImport, GuideSource, StepForm) {
	"use strict";

	var SETTINGS_KEY = "fiori.shepherd.guide.admin.settings";
	var POSITIONS = ["bottom", "top", "left", "right", "bottom-start", "bottom-end", "top-start", "top-end", "auto"];
	var STATE = { published: "Success", changed: "Warning", draft: "Information", file: "None", "new": "Information" };

	function slug(s) {
		return String(s || "").toLowerCase().normalize("NFKD").replace(/[^\w]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
	}

	function clone(o) {
		return JSON.parse(JSON.stringify(o));
	}

	function readSettings() {
		try {
			return JSON.parse(window.localStorage.getItem(SETTINGS_KEY) || "{}") || {};
		} catch (e) {
			return {};
		}
	}

	function writeSettings(o) {
		try {
			window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(o));
		} catch (e) {
			// private mode: settings last for this page only
		}
	}

	function intentText(oTour) {
		var v = oTour && (oTour.intent || oTour.appId);
		return Array.isArray(v) ? v.join(", ") : v ? String(v) : "";
	}

	function download(sName, oData) {
		var oBlob = new Blob([JSON.stringify(oData, null, 2) + "\n"], { type: "application/json" });
		var oLink = document.createElement("a");
		oLink.href = URL.createObjectURL(oBlob);
		oLink.download = sName;
		document.body.appendChild(oLink);
		oLink.click();
		setTimeout(function () {
			URL.revokeObjectURL(oLink.href);
			oLink.remove();
		}, 0);
	}

	/**
	 * @param {object} oDefaults { toursApiUrl, toursUrl, flpUrl } from the plugin manifest and the URL
	 */
	function Admin(oDefaults) {
		this._oDefaults = oDefaults;
		this._oBundle = new ResourceModel({ bundleName: "fiori.guide.manager.i18n.i18n",
			supportedLocales: [""], fallbackLocale: "" });
		this._oModel = new JSONModel({
			config: {},
			rows: [],
			visibleRows: [],
			filter: "all",
			search: "",
			dbEnabled: false,
			dbMessage: "",
			busy: false,
			cur: null,
			tour: null,
			stepsView: [],
			sel: -1,
			step: null,
			tourForm: {},
			keys: [],
			json: "",
			positions: POSITIONS.map(function (s) {
				return { key: s };
			})
		});
		this._oModel.setSizeLimit(1000);
		this._applyConfig();
	}

	Admin.prototype.t = function (sKey, aArgs) {
		return this._oBundle.getResourceBundle().getText(sKey, aArgs);
	};

	Admin.prototype._applyConfig = function () {
		var oSaved = readSettings();
		var oDefaults = this._oDefaults;
		var oConfig = {
			toursApiUrl: oDefaults.forced.toursApiUrl !== undefined ? oDefaults.forced.toursApiUrl
				: oSaved.toursApiUrl !== undefined ? oSaved.toursApiUrl : oDefaults.toursApiUrl,
			toursUrl: oDefaults.forced.toursUrl !== undefined ? oDefaults.forced.toursUrl
				: oSaved.toursUrl !== undefined ? oSaved.toursUrl : oDefaults.toursUrl,
			flpUrl: oDefaults.forced.flpUrl !== undefined ? oDefaults.forced.flpUrl
				: oSaved.flpUrl !== undefined ? oSaved.flpUrl : oDefaults.flpUrl,
			user: oSaved.user || oDefaults.user || ""
		};
		this._oModel.setProperty("/config", oConfig);
		this._oSource = new GuideSource(oConfig);
		this._oModel.setProperty("/dbEnabled", this._oSource.isDatabaseEnabled());
	};

	/* ---------------------------------------------------------------------- */
	/* UI                                                                      */
	/* ---------------------------------------------------------------------- */

	Admin.prototype.placeAt = function (sId) {
		var that = this;
		this._oApp = new SplitApp("gmApp", {
			mode: "StretchCompressMode",
			masterPages: [this._createMaster()],
			detailPages: [this._createEmpty(), this._createDetail()]
		});
		this._oApp.setModel(this._oModel);
		this._oApp.setModel(new JSONModel({ phone: Device.system.phone }), "device");
		this._oApp.setModel(this._oBundle, "i18n");
		this._oApp.addStyleClass("gmApp");
		this._oApp.placeAt(sId);
		window.addEventListener("beforeunload", function (oEvent) {
			if (that._oModel.getProperty("/cur/dirty")) {
				oEvent.preventDefault();
				oEvent.returnValue = "";
			}
		});
		return this.refresh();
	};

	Admin.prototype._createMaster = function () {
		var that = this;
		this._oList = new List("gmList", {
			mode: "SingleSelectMaster",
			noDataText: "{i18n>noTours}",
			growing: true,
			growingThreshold: 200,
			selectionChange: function (oEvent) {
				var oItem = oEvent.getParameter("listItem");
				var sId = oItem.getBindingContext().getProperty("id");
				that.open(sId);
			},
			items: {
				path: "/visibleRows",
				template: new ObjectListItem({
					title: "{title}",
					number: "{versionText}",
					numberUnit: "{stepsText}",
					type: "Navigation",
					selected: "{selected}",
					attributes: [
						new ObjectAttribute({ text: "{intent}" }),
						new ObjectAttribute({ text: "{updated}" })
					],
					firstStatus: new ObjectStatus({ text: "{statusText}", state: "{state}" }),
					secondStatus: new ObjectStatus({ text: "{= ${template} ? ${i18n>template} : '' }", state: "Indication05",
						icon: "{= ${template} ? 'sap-icon://form' : '' }" })
				}).addStyleClass("gmRow")
			}
		});
		return new Page("gmMaster", {
			title: "{i18n>masterTitle}",
			headerContent: [
				new Button("gmRefresh", { icon: "sap-icon://refresh", tooltip: "{i18n>refresh}", press: function () {
					that.refresh();
				} }),
				new Button("gmSettings", { icon: "sap-icon://action-settings", tooltip: "{i18n>settings}", press: function () {
					that._openSettings();
				} })
			],
			subHeader: new Toolbar({
				content: [
					new SearchField("gmSearch", { width: "100%", placeholder: "{i18n>search}", liveChange: function (oEvent) {
						that._oModel.setProperty("/search", oEvent.getParameter("newValue") || "");
						that._applyFilter();
					} })
				]
			}),
			content: [
				new SegmentedButton("gmFilter", {
					selectedKey: "{/filter}",
					width: "100%",
					items: [
						new SegmentedButtonItem({ key: "all", text: "{i18n>filter.all}" }),
						new SegmentedButtonItem({ key: "guides", text: "{i18n>filter.guides}" }),
						new SegmentedButtonItem({ key: "templates", text: "{i18n>filter.templates}" }),
						new SegmentedButtonItem({ key: "drafts", text: "{i18n>filter.drafts}" })
					],
					selectionChange: function () {
						that._applyFilter();
					}
				}).addStyleClass("sapUiTinyMargin gmFilter"),
				new MessageStrip({ text: "{/dbMessage}", type: "Warning", visible: "{= !!${/dbMessage} }", showIcon: true })
					.addStyleClass("sapUiTinyMargin"),
				this._oList
			],
			footer: new OverflowToolbar({
				content: [
					new Button("gmNew", { text: "{i18n>newGuide}", icon: "sap-icon://add", type: "Emphasized", press: function () {
						that.newGuide(false);
					} }),
					new Button("gmFromTemplate", { text: "{i18n>fromTemplate}", icon: "sap-icon://form", press: function () {
						that.openFromTemplate();
					} }),
					new OverflowToolbarButton("gmNewTemplate", { text: "{i18n>newTemplate}", icon: "sap-icon://add-document",
						tooltip: "{i18n>newTemplate}", press: function () {
							that.newGuide(true);
						} }),
					new OverflowToolbarButton("gmImport", { text: "{i18n>import}", icon: "sap-icon://upload", tooltip: "{i18n>import}",
						press: function () {
							that._openImport();
						} }),
					new OverflowToolbarButton("gmExportAll", { text: "{i18n>exportAll}", icon: "sap-icon://download",
						tooltip: "{i18n>exportAll}", press: function () {
							that.exportAll();
						} })
				]
			})
		});
	};

	Admin.prototype._createEmpty = function () {
		return new Page("gmEmpty", {
			title: "{i18n>appTitle}",
			content: [new MText({ text: "{i18n>noSelection}" }).addStyleClass("sapUiMediumMargin")]
		});
	};

	Admin.prototype._createDetail = function () {
		var that = this;
		this._oTabs = new IconTabBar("gmTabs", {
			expandable: false,
			stretchContentHeight: false,
			select: function (oEvent) {
				if (oEvent.getParameter("key") === "json") {
					that._oModel.setProperty("/json", JSON.stringify(that._definition(), null, 2));
				}
			},
			items: [
				new IconTabFilter("gmTabFlow", { key: "flow", text: "{i18n>tab.flow}", icon: "sap-icon://process", count: "{= ${/stepsView}.length }",
					content: [this._createFlow()] }),
				new IconTabFilter("gmTabSettings", { key: "settings", text: "{i18n>tab.settings}", icon: "sap-icon://action-settings",
					content: [this._createSettingsForm()] }),
				new IconTabFilter("gmTabKeys", { key: "keys", text: "{i18n>tab.keys}", icon: "sap-icon://key", visible: "{= !!${/tour/template} }",
					count: "{= ${/keys}.length }", content: [this._createKeys()] }),
				new IconTabFilter("gmTabJson", { key: "json", text: "{i18n>tab.json}", icon: "sap-icon://syntax", content: [this._createJson()] })
			]
		});
		return new Page("gmDetail", {
			title: "{= ${/cur/title} || ${i18n>flow.newStep} }",
			showNavButton: "{device>/phone}",
			navButtonPress: function () {
				that._oApp.backMaster();
			},
			busy: "{/busy}",
			busyIndicatorDelay: 0,
			content: [
				new VBox({
					items: [
						new HBox({
							alignItems: "Center",
							wrap: "Wrap",
							items: [
								new ObjectStatus("gmStatus", { text: "{/cur/statusText}", state: "{/cur/state}", inverted: true })
									.addStyleClass("sapUiSmallMarginEnd"),
								new ObjectStatus({ text: "{i18n>template}", state: "Indication05", icon: "sap-icon://form",
									visible: "{= !!${/tour/template} }", inverted: true }).addStyleClass("sapUiSmallMarginEnd"),
								new MText({ text: "{= ${/cur/id} ? ('id ' + ${/cur/id} + '  |  v' + ${/tour/version}) : '' }" })
									.addStyleClass("gmMuted")
							]
						}),
						new MessageStrip("gmStatusInfo", { text: "{/cur/statusInfo}", type: "{= ${/cur/state} === 'Warning' ? 'Warning' : 'Information' }",
							showIcon: true, visible: "{= !!${/cur/statusInfo} }" }).addStyleClass("sapUiTinyMarginTop")
					]
				}).addStyleClass("sapUiSmallMarginBeginEnd sapUiSmallMarginTop"),
				this._oTabs
			],
			footer: new OverflowToolbar("gmFooter", {
				content: [
					new ObjectStatus("gmDirty", { text: "{i18n>unsaved}", state: "Warning", icon: "sap-icon://edit", visible: "{= !!${/cur/dirty} }" }),
					new ToolbarSpacer(),
					new Button("gmOpenFlp", { text: "{i18n>openFlp}", icon: "sap-icon://action", visible: "{= !!${/config/flpUrl} }", press: function () {
						that.openInLaunchpad();
					} }),
					new Button("gmExport", { text: "{i18n>export}", icon: "sap-icon://download", press: function () {
						that.exportCurrent();
					} }),
					new Button("gmDuplicate", { text: "{i18n>duplicate}", icon: "sap-icon://copy", press: function () {
						that.duplicate();
					} }),
					new Button("gmUnpublish", { text: "{i18n>unpublish}", icon: "sap-icon://hide", visible: "{= !!${/cur/published} }",
						press: function () {
							that.unpublish();
						} }),
					new Button("gmDiscard", { text: "{i18n>discard}", icon: "sap-icon://undo",
						visible: "{= !!${/cur/hasDraft} && (!!${/cur/published} || !!${/cur/deployed}) }", press: function () {
							that.discardDraft();
						} }),
					new Button("gmDeleteDraft", { text: "{i18n>deleteDraft}", icon: "sap-icon://delete", type: "Reject",
						visible: "{= (!!${/cur/hasDraft} || !!${/cur/isNew}) && !${/cur/published} && !${/cur/deployed} }", press: function () {
							that.deleteDraft();
						} }),
					new Button("gmSave", { text: "{i18n>save}", icon: "sap-icon://save", enabled: "{= !!${/cur/dirty} || !!${/cur/isNew} }",
						press: function () {
							that.save();
						} }),
					new Button("gmPublish", { text: "{i18n>publish}", icon: "sap-icon://upload-to-cloud", type: "Emphasized",
						enabled: "{/dbEnabled}", press: function () {
							that.publish();
						} })
				]
			})
		});
	};

	/** Flow tab: the steps in order on the left, the selected step on the right. */
	Admin.prototype._createFlow = function () {
		var that = this;
		this._oStepList = new List("gmSteps", {
			mode: "SingleSelectMaster",
			noDataText: "{i18n>flow.empty}",
			selectionChange: function (oEvent) {
				var iIndex = oEvent.getParameter("listItem").getBindingContext().getProperty("index");
				that._selectStep(iIndex);
			},
			items: {
				path: "/stepsView",
				template: new CustomListItem({
					selected: "{selected}",
					content: [
						new VBox({
							items: [
								new HBox({
									visible: "{= !!${appLabel} }",
									items: [new ObjectStatus({ text: "{appLabel}", icon: "sap-icon://chain-link", state: "Indication06" })]
								}).addStyleClass("gmAppChange"),
								new HBox({
									alignItems: "Start",
									items: [
										new MText({ text: "{number}" }).addStyleClass("gmStepNo"),
										new VBox({
											layoutData: new FlexItemData({ growFactor: 1 }),
											items: [
												new MText({ text: "{title}", maxLines: 2 }).addStyleClass("gmStepTitle"),
												new HBox({
													alignItems: "Center",
													items: [
														new Icon({ src: "{icon}", size: "0.875rem" }).addStyleClass("sapUiTinyMarginEnd gmMuted"),
														new MText({ text: "{does}" }).addStyleClass("gmStepDoes")
													]
												}),
												new MText({ text: "{target}", visible: "{= !!${target} }", maxLines: 1 }).addStyleClass("gmMuted gmMono")
											]
										})
									]
								})
							]
						}).addStyleClass("gmStepItem")
					]
				})
			},
			dragDropConfig: [new DragDropInfo({
				sourceAggregation: "items",
				targetAggregation: "items",
				dropPosition: "Between",
				drop: function (oEvent) {
					var oDragged = oEvent.getParameter("draggedControl");
					var oDropped = oEvent.getParameter("droppedControl");
					var iFrom = that._oStepList.indexOfItem(oDragged);
					var iTo = that._oStepList.indexOfItem(oDropped);
					if (oEvent.getParameter("dropPosition") === "After") {
						iTo++;
					}
					if (iFrom < iTo) {
						iTo--;
					}
					that._moveStepTo(iFrom, iTo);
				}
			})]
		});
		var oSteps = new VBox({
			layoutData: new FlexItemData({ growFactor: 1, baseSize: "0", minWidth: "18rem" }),
			items: [
				new OverflowToolbar({
					content: [
						new Button("gmAddStep", { text: "{i18n>flow.add}", icon: "sap-icon://add", press: function () {
							that.addStep();
						} }),
						new ToolbarSpacer(),
						new OverflowToolbarButton("gmStepUp", { icon: "sap-icon://navigation-up-arrow", text: "{i18n>flow.up}", tooltip: "{i18n>flow.up}",
							enabled: "{= ${/sel} > 0 }", press: function () {
								that.moveStep(-1);
							} }),
						new OverflowToolbarButton("gmStepDown", { icon: "sap-icon://navigation-down-arrow", text: "{i18n>flow.down}",
							tooltip: "{i18n>flow.down}", enabled: "{= ${/sel} >= 0 && ${/sel} < ${/stepsView}.length - 1 }", press: function () {
								that.moveStep(1);
							} }),
						new OverflowToolbarButton("gmStepCopy", { icon: "sap-icon://copy", text: "{i18n>flow.duplicate}", tooltip: "{i18n>flow.duplicate}",
							enabled: "{= ${/sel} >= 0 }", press: function () {
								that.duplicateStep();
							} }),
						new OverflowToolbarButton("gmStepDelete", { icon: "sap-icon://delete", text: "{i18n>flow.delete}", tooltip: "{i18n>flow.delete}",
							enabled: "{= ${/sel} >= 0 }", press: function () {
								that.deleteStep();
							} })
					]
				}),
				this._oStepList
			]
		}).addStyleClass("gmFlowList");
		return new HBox("gmFlow", {
			wrap: "Wrap",
			alignItems: "Start",
			items: [oSteps, this._createStepForm()]
		}).addStyleClass("gmFlow");
	};

	Admin.prototype._createStepForm = function () {
		var that = this;
		var fnChange = function () {
			that._stepFormChanged();
		};
		function box(sLabel, oControl, sVisible, sHint) {
			var aItems = [new Label({ text: sLabel, labelFor: oControl, wrapping: true }), oControl];
			if (sHint) {
				aItems.push(new MText().setText(sHint).addStyleClass("gmHint"));
			}
			var oBox = new VBox({ items: aItems }).addStyleClass("gmField");
			if (sVisible) {
				oBox.applySettings({ visible: sVisible });
			}
			return oBox;
		}
		return new VBox("gmStepForm", {
			layoutData: new FlexItemData({ growFactor: 1.4, baseSize: "0", minWidth: "20rem" }),
			items: [
				new MText({ text: "{i18n>flow.selectStep}", visible: "{= ${/sel} < 0 }" }).addStyleClass("sapUiSmallMargin gmMuted"),
				new VBox({
					visible: "{= ${/sel} >= 0 }",
					items: [
						new Title({ text: "{/step/heading}", level: "H4" }).addStyleClass("sapUiSmallMarginBottom"),
						box(this.t("step.title"), new Input("gmStepTitle", { value: "{/step/title}", change: fnChange })),
						box(this.t("step.text"), new TextArea("gmStepText", { value: "{/step/text}", rows: 3, width: "100%", growing: true,
							growingMaxLines: 10, change: fnChange })),
						box(this.t("step.target"), new TextArea("gmStepTarget", { value: "{/step/target}", rows: 2, width: "100%", growing: true,
							valueState: "{= ${/step/targetError} ? 'Error' : 'None' }", valueStateText: this.t("step.targetInvalid"),
							change: fnChange }).addStyleClass("gmMono"), "", this.t("step.targetHint")),
						new VBox({
							visible: "{= !!${/step/target} }",
							items: [
								box(this.t("step.position"), new Select("gmStepPosition", { selectedKey: "{/step/position}", change: fnChange,
									items: { path: "/positions", template: new Item({ key: "{key}", text: "{key}" }), templateShareable: false } })),
								box(this.t("step.doer"), new SegmentedButton("gmStepDoer", { selectedKey: "{/step/doer}", selectionChange: fnChange,
									items: [
										new SegmentedButtonItem({ key: "user", text: this.t("step.doer.user"), icon: "sap-icon://employee" }),
										new SegmentedButtonItem({ key: "guide", text: this.t("step.doer.guide"), icon: "sap-icon://action" })
									] })),
								box(this.t("step.value"), new Input("gmStepValue", { value: "{/step/value}", change: fnChange }), "",
									""),
								new MText({ text: "{= ${/step/doer} === 'guide' ? ${i18n>step.valueGuideHint} : ${i18n>step.valueUserHint} }" })
									.addStyleClass("gmHint gmField"),
								box(this.t("step.then"), new Select("gmStepThen", { selectedKey: "{/step/then}", change: fnChange, items: [
									new Item({ key: "none", text: this.t("step.then.none") }),
									new Item({ key: "enter", text: this.t("step.then.enter") }),
									new Item({ key: "click", text: this.t("step.then.click") })
								] })),
								new CheckBox("gmStepClickFirst", { text: this.t("step.clickFirst"), selected: "{/step/clickFirst}", select: fnChange,
									visible: "{= ${/step/doer} === 'guide' && !!${/step/value} }" }),
								new CheckBox("gmStepTcode", { text: this.t("step.tcode"), selected: "{/step/tcode}", select: fnChange,
									visible: "{= ${/step/doer} === 'user' && !!${/step/value} && ${/step/then} !== 'click' }" }),
								new CheckBox("gmStepFollow", { text: this.t("step.followUser"), selected: "{/step/followUser}", select: fnChange,
									visible: "{= !${/step/value} && ${/step/then} === 'none' }" }),
								new CheckBox("gmStepSkip", { text: this.t("step.skipIfMissing"), selected: "{/step/skipIfMissing}", select: fnChange }),
								box(this.t("step.waitFor"), new Input("gmStepWait", { value: "{/step/waitFor}", type: "Number", width: "10rem", change: fnChange }))
							]
						}),
						box(this.t("step.autoNext"), new Input("gmStepAutoNext", { value: "{/step/autoNext}", type: "Number", width: "10rem",
							change: fnChange }), "{= !(${/step/doer} === 'guide' && ${/step/then} !== 'none' && !!${/step/target}) }"),
						box(this.t("step.app"), new Input("gmStepApp", { value: "{/step/app}", change: fnChange,
							valueState: "{= ${/step/appError} ? 'Error' : 'None' }", valueStateText: this.t("step.targetInvalid") }), "",
							this.t("step.appHint")),
						new MessageStrip("gmStepContinues", { text: "{/step/continues}", type: "Success", showIcon: true, customIcon: "sap-icon://process" })
							.addStyleClass("sapUiSmallMarginTop")
					]
				}).addStyleClass("sapUiSmallMargin")
			]
		}).addStyleClass("gmStepForm");
	};

	Admin.prototype._createSettingsForm = function () {
		var that = this;
		var fnChange = function () {
			that._tourFormChanged();
		};
		function box(sLabel, oControl, sHint, sVisible) {
			var aItems = [new Label({ text: sLabel, labelFor: oControl, wrapping: true }), oControl];
			if (sHint) {
				aItems.push(new MText().setText(sHint).addStyleClass("gmHint"));
			}
			var oBox = new VBox({ items: aItems }).addStyleClass("gmField");
			if (sVisible) {
				oBox.applySettings({ visible: sVisible });
			}
			return oBox;
		}
		return new VBox("gmSettingsForm", {
			items: [
				box(this.t("set.title"), new Input("gmTourTitle", { value: "{/tourForm/title}", change: fnChange, required: true })),
				box(this.t("set.id"), new Input("gmTourId", { value: "{/tourForm/id}", change: fnChange, editable: "{= !!${/cur/isNew} }" }),
					this.t("set.idHint")),
				box(this.t("set.intent"), new Input("gmTourIntent", { value: "{/tourForm/intent}", change: fnChange })),
				box(this.t("set.appId"), new Input("gmTourAppId", { value: "{/tourForm/appId}", change: fnChange })),
				box(this.t("set.start"), new Input("gmTourStart", { value: "{/tourForm/start}", change: fnChange })),
				box(this.t("set.innerHash"), new Input("gmTourInnerHash", { value: "{/tourForm/innerHash}", change: fnChange })),
				new CheckBox("gmTourAutoStart", { text: this.t("set.autoStart"), selected: "{/tourForm/autoStart}", select: fnChange }),
				new CheckBox("gmTourListed", { text: this.t("set.listed"), selected: "{/tourForm/listed}", select: fnChange }),
				new CheckBox("gmTourModal", { text: this.t("set.modal"), selected: "{/tourForm/modal}", select: fnChange }),
				new CheckBox("gmTourTemplate", { text: this.t("set.template"), selected: "{/tourForm/template}", select: fnChange }),
				box(this.t("set.fromTemplate"), new Input({ value: "{/tour/fromTemplate}", editable: false }), "",
					"{= !!${/tour/fromTemplate} }")
			]
		}).addStyleClass("sapUiSmallMargin gmNarrow");
	};

	Admin.prototype._createKeys = function () {
		var that = this;
		var fnChange = function () {
			that._keysChanged();
		};
		return new VBox({
			items: [
				new MessageStrip({ text: "{i18n>keys.info}", type: "Information", showIcon: true }).addStyleClass("sapUiSmallMarginBottom"),
				new Table("gmKeys", {
					noDataText: "{i18n>keys.none}",
					columns: [
						new Column({ header: new Label({ text: "{i18n>keys.key}" }), width: "12rem" }),
						new Column({ header: new Label({ text: "{i18n>keys.label}" }) }),
						new Column({ header: new Label({ text: "{i18n>keys.default}" }) })
					],
					items: {
						path: "/keys",
						template: new ColumnListItem({
							cells: [
								new MText({ text: "{placeholder}" }).addStyleClass("gmMono"),
								new Input({ value: "{label}", change: fnChange }),
								new Input({ value: "{default}", change: fnChange })
							]
						})
					}
				}),
				new Button("gmKeysMakeGuide", { text: "{i18n>keys.makeGuide}", icon: "sap-icon://form", press: function () {
					that.openFromTemplate(that._definition());
				} }).addStyleClass("sapUiSmallMarginTop")
			]
		}).addStyleClass("sapUiSmallMargin");
	};

	Admin.prototype._createJson = function () {
		var that = this;
		return new VBox({
			items: [
				new Toolbar({
					content: [
						new ToolbarSpacer(),
						new Button("gmJsonFormat", { text: "{i18n>json.format}", press: function () {
							try {
								that._oModel.setProperty("/json", JSON.stringify(JSON.parse(that._oModel.getProperty("/json")), null, 2));
							} catch (e) {
								MessageBox.error(that.t("json.invalid", [e.message]));
							}
						} }),
						new Button("gmJsonApply", { text: "{i18n>json.apply}", type: "Emphasized", press: function () {
							that._applyJson();
						} })
					]
				}),
				new TextArea("gmJson", { value: "{/json}", width: "100%", rows: 28, growing: false }).addStyleClass("gmMono gmJson")
			]
		}).addStyleClass("sapUiSmallMargin");
	};

	/* ---------------------------------------------------------------------- */
	/* List                                                                    */
	/* ---------------------------------------------------------------------- */

	Admin.prototype.refresh = function () {
		var that = this;
		this._oModel.setProperty("/busy", true);
		return this._oSource.list().then(function (oResult) {
			that._oModel.setProperty("/busy", false);
			var sMessage = "";
			if (!that._oSource.isDatabaseEnabled()) {
				sMessage = that.t("dbOff");
			} else if (oResult.dbError) {
				sMessage = that.t("loadFailed", [oResult.dbError.message || ""]);
			}
			that._oModel.setProperty("/dbMessage", sMessage);
			that._aSourceRows = oResult.rows;
			that._oModel.setProperty("/rows", oResult.rows.map(function (oRow) {
				return that._rowView(oRow);
			}).sort(function (a, b) {
				return a.title.localeCompare(b.title);
			}));
			that._applyFilter();
			that._updateCurState();
		}).catch(function (oError) {
			that._oModel.setProperty("/busy", false);
			MessageBox.error(that.t("loadFailed", [(oError && oError.message) || ""]));
		});
	};

	Admin.prototype._rowView = function (oRow) {
		var oEntry = oRow.entry || {};
		var oDb = oRow.db || {};
		var sWhen = oRow.draft ? "" : oDb.updatedAt ? new Date(oDb.updatedAt).toLocaleString() : "";
		var iSteps = Array.isArray(oEntry.steps) ? oEntry.steps.length : -1;
		return {
			id: oRow.id,
			title: GuideSource.titleOf(oEntry),
			intent: intentText(oEntry),
			version: oEntry.version || 1,
			versionText: "v" + (oEntry.version || 1),
			stepsText: iSteps >= 0 ? this.t("steps", [iSteps]) : "",
			template: TourTemplate.isTemplate(oEntry),
			status: oRow.status,
			statusText: this.t("status." + oRow.status),
			state: STATE[oRow.status],
			updated: sWhen ? (oDb.updatedBy ? this.t("updated", [sWhen, oDb.updatedBy]) : this.t("updatedNoUser", [sWhen])) : "",
			selected: false
		};
	};

	Admin.prototype._applyFilter = function () {
		var sFilter = this._oModel.getProperty("/filter");
		var sSearch = String(this._oModel.getProperty("/search") || "").toLowerCase();
		var sCur = this._oModel.getProperty("/cur/id");
		var aRows = (this._oModel.getProperty("/rows") || []).filter(function (oRow) {
			if (sFilter === "guides" && oRow.template) {
				return false;
			}
			if (sFilter === "templates" && !oRow.template) {
				return false;
			}
			if (sFilter === "drafts" && oRow.status !== "draft" && oRow.status !== "changed") {
				return false;
			}
			return !sSearch || (oRow.title + " " + oRow.id + " " + oRow.intent).toLowerCase().indexOf(sSearch) >= 0;
		}).map(function (oRow) {
			return Object.assign({}, oRow, { selected: oRow.id === sCur });
		});
		this._oModel.setProperty("/visibleRows", aRows);
	};

	Admin.prototype._allIds = function () {
		return (this._aSourceRows || []).map(function (oRow) {
			return oRow.id;
		});
	};

	/* ---------------------------------------------------------------------- */
	/* Opening and the working copy                                            */
	/* ---------------------------------------------------------------------- */

	/** Resolves true when nothing is unsaved or the author wants to drop it. */
	Admin.prototype._confirmLeave = function () {
		var that = this;
		if (!this._oModel.getProperty("/cur/dirty")) {
			return Promise.resolve(true);
		}
		return new Promise(function (resolve) {
			MessageBox.confirm(that.t("confirmLeave"), {
				onClose: function (sAction) {
					resolve(sAction === MessageBox.Action.OK);
				}
			});
		});
	};

	Admin.prototype.open = function (sId) {
		var that = this;
		if (sId === this._oModel.getProperty("/cur/id") && !this._oModel.getProperty("/cur/isNew")) {
			this._oApp.toDetail("gmDetail");
			return Promise.resolve();
		}
		return this._confirmLeave().then(function (bOk) {
			if (!bOk) {
				that._applyFilter();
				return null;
			}
			that._oModel.setProperty("/busy", true);
			return that._oSource.load(sId).then(function (oTour) {
				that._oModel.setProperty("/busy", false);
				if (!oTour) {
					throw new Error("Guide " + sId + " was not found");
				}
				var bDraft = that._oSource.hasDraft(sId);
				var iVersion = Number(oTour.version) || 1;
				that._setTour(oTour, { isNew: false, baseVersion: bDraft ? iVersion - 1 : iVersion });
				that._oApp.toDetail("gmDetail");
			});
		}).catch(function (oError) {
			that._oModel.setProperty("/busy", false);
			MessageBox.error(that.t("databaseFailed", [(oError && oError.message) || ""]));
		});
	};

	Admin.prototype._setTour = function (oTour, oInfo) {
		var oDef = clone(oTour);
		oDef.steps = Array.isArray(oDef.steps) ? oDef.steps : [];
		this._oModel.setProperty("/tour", oDef);
		this._oModel.setProperty("/cur", {
			id: oDef.id || "",
			isNew: !!oInfo.isNew,
			baseVersion: oInfo.baseVersion || 0,
			dirty: !!oInfo.dirty,
			title: GuideSource.titleOf(oDef)
		});
		this._oModel.setProperty("/sel", -1);
		this._oModel.setProperty("/step", null);
		this._fillTourForm();
		this._refreshSteps();
		this._refreshKeys();
		this._updateCurState();
		this._applyFilter();
		if (this._oTabs.getSelectedKey() === "json") {
			this._oModel.setProperty("/json", JSON.stringify(this._definition(), null, 2));
		}
		if (this._oTabs.getSelectedKey() === "keys" && !oDef.template) {
			this._oTabs.setSelectedKey("flow");
		}
	};

	/** Status, info line and which actions apply. */
	Admin.prototype._updateCurState = function () {
		var oCur = this._oModel.getProperty("/cur");
		var oTour = this._oModel.getProperty("/tour");
		if (!oCur || !oTour) {
			return;
		}
		var sId = oCur.id;
		var bPublished = !oCur.isNew && this._oSource.isPublished(sId);
		var bDeployed = !oCur.isNew && this._oSource.isDeployed(sId);
		var bDraft = !oCur.isNew && this._oSource.hasDraft(sId);
		var sStatus = oCur.isNew ? "new" : bPublished ? (bDraft ? "changed" : "published") : bDraft ? "draft" : "file";
		var aInfo = [];
		var sVersion = String(oCur.baseVersion || "");
		aInfo.push(this.t("statusInfo." + sStatus, [sVersion]));
		if (oTour.template) {
			aInfo.push(this.t("statusInfo.template"));
		}
		if (oTour.fromTemplate) {
			aInfo.push(this.t("statusInfo.fromTemplate", [oTour.fromTemplate]));
		}
		this._oModel.setProperty("/cur", Object.assign({}, oCur, {
			published: bPublished,
			deployed: bDeployed,
			hasDraft: bDraft,
			status: sStatus,
			statusText: this.t("status." + sStatus),
			state: STATE[sStatus],
			statusInfo: aInfo.join(" "),
			title: GuideSource.titleOf(oTour)
		}));
	};

	Admin.prototype._markDirty = function () {
		this._oModel.setProperty("/cur/dirty", true);
		this._oModel.setProperty("/cur/title", GuideSource.titleOf(this._oModel.getProperty("/tour")));
	};

	/** The working copy as it is stored (template keys tidied up). */
	Admin.prototype._definition = function () {
		var oDef = clone(this._oModel.getProperty("/tour") || {});
		if (oDef.template) {
			oDef.templateFields = TourTemplate.fieldsOf(oDef);
		} else {
			delete oDef.templateFields;
		}
		return oDef;
	};

	/* ---------------------------------------------------------------------- */
	/* Settings tab                                                            */
	/* ---------------------------------------------------------------------- */

	Admin.prototype._fillTourForm = function () {
		var oTour = this._oModel.getProperty("/tour");
		this._oModel.setProperty("/tourForm", {
			title: Text.resolve(oTour.title),
			id: oTour.id || "",
			intent: Array.isArray(oTour.intent) ? oTour.intent.join(", ") : oTour.intent || "",
			appId: oTour.appId || "",
			start: oTour.start || "",
			innerHash: oTour.innerHash === undefined ? "" : String(oTour.innerHash),
			autoStart: oTour.autoStart !== false,
			listed: oTour.listed !== false,
			modal: oTour.modal !== false,
			template: TourTemplate.isTemplate(oTour)
		});
	};

	Admin.prototype._tourFormChanged = function () {
		var oForm = this._oModel.getProperty("/tourForm");
		var oTour = clone(this._oModel.getProperty("/tour"));
		oTour.title = StepForm.setText(oTour.title, String(oForm.title || ""));
		if (this._oModel.getProperty("/cur/isNew")) {
			oTour.id = slug(oForm.id) || "";
			this._oModel.setProperty("/tourForm/id", oTour.id);
		}
		var aIntents = String(oForm.intent || "").split(",").map(function (s) {
			return s.trim();
		}).filter(Boolean);
		if (aIntents.length) {
			oTour.intent = aIntents.length === 1 ? aIntents[0] : aIntents;
		} else {
			delete oTour.intent;
		}
		["appId", "start", "innerHash"].forEach(function (k) {
			var s = String(oForm[k] || "").trim();
			if (s) {
				oTour[k] = s;
			} else {
				delete oTour[k];
			}
		});
		oTour.autoStart = !!oForm.autoStart;
		if (oForm.listed) {
			delete oTour.listed;
		} else {
			oTour.listed = false;
		}
		if (oForm.modal) {
			delete oTour.modal;
		} else {
			oTour.modal = false;
		}
		if (oForm.template) {
			oTour.template = true;
			oTour.templateFields = TourTemplate.fieldsOf(oTour);
		} else {
			delete oTour.template;
			delete oTour.templateFields;
		}
		this._oModel.setProperty("/tour", oTour);
		this._refreshKeys();
		this._markDirty();
		this._updateCurState();
	};

	/* ---------------------------------------------------------------------- */
	/* Flow tab                                                                */
	/* ---------------------------------------------------------------------- */

	Admin.prototype._doesText = function (oStep) {
		var oDoes = StepForm.describe(oStep);
		var s = this.t("does." + oDoes.key, [oDoes.arg]);
		if (oDoes.autoNext) {
			s += ", " + this.t("does.autoNext", [oDoes.autoNext]);
		}
		return s;
	};

	Admin.prototype._refreshSteps = function () {
		var that = this;
		var aSteps = this._oModel.getProperty("/tour/steps") || [];
		var iSel = this._oModel.getProperty("/sel");
		this._oModel.setProperty("/stepsView", aSteps.map(function (oStep, i) {
			var oDoes = StepForm.describe(oStep);
			return {
				index: i,
				number: String(i + 1),
				title: Text.resolve(oStep.title) || "(" + that.t("flow.newStep") + ")",
				does: that._doesText(oStep),
				icon: !oStep.target ? "sap-icon://message-information" : oDoes.doer === "guide" ? "sap-icon://action" : "sap-icon://employee",
				target: oStep.target ? that.t("flow.target", [StepForm.describeTarget(oStep.target)]) : that.t("flow.centered"),
				appLabel: oStep.app ? that.t("flow.inApp", [typeof oStep.app === "string" ? oStep.app
					: oStep.app.intent || JSON.stringify(oStep.app)]) : "",
				selected: i === iSel
			};
		}));
	};

	Admin.prototype._selectStep = function (iIndex) {
		var aSteps = this._oModel.getProperty("/tour/steps") || [];
		if (iIndex < 0 || iIndex >= aSteps.length) {
			this._oModel.setProperty("/sel", -1);
			this._oModel.setProperty("/step", null);
		} else {
			this._oModel.setProperty("/sel", iIndex);
			var oForm = StepForm.fromStep(aSteps[iIndex]);
			oForm.continues = this._doesText(aSteps[iIndex]);
			oForm.heading = this.t("step.heading", [iIndex + 1]);
			this._oModel.setProperty("/step", oForm);
		}
		this._refreshSteps();
	};

	Admin.prototype._stepFormChanged = function () {
		var iSel = this._oModel.getProperty("/sel");
		var oForm = this._oModel.getProperty("/step");
		if (iSel < 0 || !oForm) {
			return;
		}
		var aSteps = clone(this._oModel.getProperty("/tour/steps"));
		var bTargetError = false;
		var bAppError = false;
		try {
			StepForm.parseTarget(oForm.target);
		} catch (e) {
			bTargetError = true;
		}
		try {
			StepForm.parseApp(oForm.app);
		} catch (e) {
			bAppError = true;
		}
		aSteps[iSel] = StepForm.toStep(aSteps[iSel], oForm);
		this._oModel.setProperty("/tour/steps", aSteps);
		this._oModel.setProperty("/step/targetError", bTargetError);
		this._oModel.setProperty("/step/appError", bAppError);
		this._oModel.setProperty("/step/continues", this._doesText(aSteps[iSel]));
		this._refreshSteps();
		this._refreshKeys();
		this._markDirty();
	};

	Admin.prototype._setSteps = function (aSteps, iSel) {
		this._oModel.setProperty("/tour/steps", aSteps);
		this._markDirty();
		this._refreshKeys();
		this._selectStep(iSel);
	};

	Admin.prototype.addStep = function () {
		var aSteps = clone(this._oModel.getProperty("/tour/steps") || []);
		var iSel = this._oModel.getProperty("/sel");
		var iAt = iSel >= 0 ? iSel + 1 : aSteps.length;
		aSteps.splice(iAt, 0, { id: "step-" + Date.now().toString(36), title: this.t("flow.newStep"), text: "" });
		this._setSteps(aSteps, iAt);
		this._oTabs.setSelectedKey("flow");
		setTimeout(function () {
			var oInput = sap.ui.getCore().byId("gmStepTitle");
			if (oInput) {
				oInput.focus();
				oInput.selectText(0, oInput.getValue().length);
			}
		}, 50);
	};

	Admin.prototype.duplicateStep = function () {
		var iSel = this._oModel.getProperty("/sel");
		var aSteps = clone(this._oModel.getProperty("/tour/steps") || []);
		if (iSel < 0) {
			return;
		}
		var oCopy = clone(aSteps[iSel]);
		oCopy.id = "step-" + Date.now().toString(36);
		aSteps.splice(iSel + 1, 0, oCopy);
		this._setSteps(aSteps, iSel + 1);
	};

	Admin.prototype.deleteStep = function () {
		var iSel = this._oModel.getProperty("/sel");
		var aSteps = clone(this._oModel.getProperty("/tour/steps") || []);
		if (iSel < 0) {
			return;
		}
		aSteps.splice(iSel, 1);
		this._setSteps(aSteps, Math.min(iSel, aSteps.length - 1));
	};

	Admin.prototype.moveStep = function (iDelta) {
		var iSel = this._oModel.getProperty("/sel");
		this._moveStepTo(iSel, iSel + iDelta);
	};

	Admin.prototype._moveStepTo = function (iFrom, iTo) {
		var aSteps = clone(this._oModel.getProperty("/tour/steps") || []);
		if (iFrom < 0 || iFrom >= aSteps.length || iTo < 0 || iTo >= aSteps.length || iFrom === iTo) {
			return;
		}
		var oStep = aSteps.splice(iFrom, 1)[0];
		aSteps.splice(iTo, 0, oStep);
		this._setSteps(aSteps, iTo);
	};

	/* ---------------------------------------------------------------------- */
	/* Template keys and JSON tabs                                             */
	/* ---------------------------------------------------------------------- */

	Admin.prototype._refreshKeys = function () {
		var oTour = this._oModel.getProperty("/tour");
		this._oModel.setProperty("/keys", oTour && oTour.template ? TourTemplate.fieldsOf(oTour).map(function (oField) {
			return Object.assign({ placeholder: TourTemplate.placeholder(oField.key) }, oField);
		}) : []);
	};

	Admin.prototype._keysChanged = function () {
		var aKeys = this._oModel.getProperty("/keys") || [];
		this._oModel.setProperty("/tour/templateFields", aKeys.map(function (oKey) {
			var oField = { key: oKey.key, label: oKey.label };
			if (oKey["default"] !== "") {
				oField["default"] = oKey["default"];
			}
			return oField;
		}));
		this._markDirty();
	};

	Admin.prototype._applyJson = function () {
		var oTour;
		try {
			oTour = JSON.parse(this._oModel.getProperty("/json"));
		} catch (e) {
			MessageBox.error(this.t("json.invalid", [e.message]));
			return;
		}
		if (!oTour || typeof oTour !== "object" || !Array.isArray(oTour.steps)) {
			MessageBox.error(this.t("json.noSteps"));
			return;
		}
		var oCur = this._oModel.getProperty("/cur");
		// the id of a saved guide stays; a new one may take the id from the JSON
		oTour.id = oCur.isNew ? slug(oTour.id) || oCur.id : oCur.id;
		this._setTour(oTour, { isNew: oCur.isNew, baseVersion: oCur.baseVersion, dirty: true });
		MessageToast.show(this.t("json.applied"));
	};

	/* ---------------------------------------------------------------------- */
	/* New, duplicate, from template                                           */
	/* ---------------------------------------------------------------------- */

	Admin.prototype.newGuide = function (bTemplate) {
		var that = this;
		return this._confirmLeave().then(function (bOk) {
			if (!bOk) {
				return;
			}
			var oTour = { id: "", title: "", intent: "Shell-home", autoStart: false, version: 1, steps: [] };
			if (bTemplate) {
				oTour.template = true;
				oTour.templateFields = [];
			}
			that._setTour(oTour, { isNew: true, dirty: true });
			that._oTabs.setSelectedKey("settings");
			that._oApp.toDetail("gmDetail");
			setTimeout(function () {
				sap.ui.getCore().byId("gmTourTitle").focus();
			}, 50);
		});
	};

	/** A unique id from a text, not used by any guide yet. */
	Admin.prototype._uniqueId = function (sText) {
		var aTaken = this._allIds();
		var sId = slug(sText) || "guide-" + Date.now().toString(36);
		var sBase = sId.slice(0, 36);
		for (var n = 2; aTaken.indexOf(sId) >= 0; n++) {
			sId = sBase + "-" + n;
		}
		return sId;
	};

	Admin.prototype.duplicate = function () {
		var oDef = this._definition();
		var sTitle = GuideSource.titleOf(oDef) + " " + this.t("copySuffix");
		oDef.title = StepForm.setText(oDef.title, sTitle);
		oDef.id = "";
		oDef.version = 1;
		this._setTour(oDef, { isNew: true, dirty: true });
		this._oTabs.setSelectedKey("settings");
	};

	Admin.prototype._templates = function () {
		var aIds = (this._aSourceRows || []).filter(function (oRow) {
			return TourTemplate.isTemplate(oRow.entry);
		}).map(function (oRow) {
			return oRow.id;
		});
		return this._oSource.loadAll(aIds).then(function (aTours) {
			return aTours.filter(TourTemplate.isTemplate).sort(function (a, b) {
				return GuideSource.titleOf(a).localeCompare(GuideSource.titleOf(b));
			});
		}, function () {
			return [];
		});
	};

	/** @param {object} [oTemplate] start with this template chosen */
	Admin.prototype.openFromTemplate = function (oTemplate) {
		var that = this;
		this._oModel.setProperty("/busy", true);
		return (oTemplate ? Promise.resolve([oTemplate]) : this._templates()).then(function (aTemplates) {
			that._oModel.setProperty("/busy", false);
			if (!aTemplates.length) {
				MessageBox.information(that.t("ft.noTemplates"));
				return;
			}
			that._showFromTemplate(aTemplates);
		});
	};

	Admin.prototype._showFromTemplate = function (aTemplates) {
		var that = this;
		var oDialogModel = new JSONModel({ templates: aTemplates.map(function (o) {
			return { id: o.id, title: GuideSource.titleOf(o) };
		}), selected: aTemplates[0].id, title: "", fields: [] });
		function pick(sId) {
			var oTemplate = aTemplates.filter(function (o) {
				return o.id === sId;
			})[0];
			oDialogModel.setProperty("/selected", sId);
			oDialogModel.setProperty("/title", TourTemplate.replaceKeys(GuideSource.titleOf(oTemplate), TourTemplate.defaults(oTemplate)));
			oDialogModel.setProperty("/fields", TourTemplate.fieldsOf(oTemplate).map(function (oField) {
				return Object.assign({ value: oField["default"], placeholder: TourTemplate.placeholder(oField.key) }, oField);
			}));
		}
		pick(aTemplates[0].id);
		var oDialog = new Dialog("gmFtDialog", {
			title: this.t("ft.title"),
			contentWidth: "32rem",
			content: [new VBox({
				items: [
					new Label({ text: this.t("ft.template") }),
					new Select("gmFtTemplate", { width: "100%", selectedKey: "{/selected}", items: { path: "/templates",
						template: new Item({ key: "{id}", text: "{title}" }) }, change: function (oEvent) {
						pick(oEvent.getParameter("selectedItem").getKey());
					} }),
					new Label({ text: this.t("ft.guideTitle"), required: true }).addStyleClass("sapUiSmallMarginTop"),
					new Input("gmFtTitle", { value: "{/title}" }),
					new Title({ text: this.t("ft.values"), level: "H5", visible: "{= ${/fields}.length > 0 }" }).addStyleClass("sapUiSmallMarginTop"),
					new VBox("gmFtFields", { items: { path: "/fields", template: new VBox({ items: [
						new Label({ text: "{label}" }),
						new Input({ value: "{value}", placeholder: "{placeholder}" })
					] }).addStyleClass("sapUiTinyMarginTop") } })
				]
			}).addStyleClass("sapUiSmallMargin")],
			beginButton: new Button("gmFtCreate", { text: this.t("ft.create"), type: "Emphasized", press: function () {
				var sTitle = String(oDialogModel.getProperty("/title") || "").trim();
				if (!sTitle) {
					sap.ui.getCore().byId("gmFtTitle").setValueState("Error");
					return;
				}
				var mValues = {};
				oDialogModel.getProperty("/fields").forEach(function (oField) {
					mValues[oField.key] = oField.value;
				});
				var oTemplate = aTemplates.filter(function (o) {
					return o.id === oDialogModel.getProperty("/selected");
				})[0];
				oDialog.close();
				that._createFromTemplate(oTemplate, mValues, sTitle);
			} }),
			endButton: new Button({ text: this.t("cancel"), press: function () {
				oDialog.close();
			} }),
			afterClose: function () {
				oDialog.destroy();
			}
		});
		oDialog.setModel(oDialogModel);
		oDialog.open();
	};

	Admin.prototype._createFromTemplate = function (oTemplate, mValues, sTitle) {
		var that = this;
		return this._confirmLeave().then(function (bOk) {
			if (!bOk) {
				return;
			}
			var oTour = TourTemplate.fill(GuideSource.clean(oTemplate), mValues);
			oTour.title = sTitle;
			oTour.id = "";
			that._setTour(oTour, { isNew: true, dirty: true });
			that._oTabs.setSelectedKey("flow");
			that._oApp.toDetail("gmDetail");
			MessageToast.show(that.t("ft.created"));
		});
	};

	/* ---------------------------------------------------------------------- */
	/* Save, publish, unpublish, discard                                       */
	/* ---------------------------------------------------------------------- */

	Admin.prototype._validate = function () {
		var oDef = this._oModel.getProperty("/tour");
		if (!GuideSource.titleOf(Object.assign({}, oDef, { id: "" })).trim()) {
			this._oTabs.setSelectedKey("settings");
			sap.ui.getCore().byId("gmTourTitle").setValueState("Error");
			MessageToast.show(this.t("needTitle"));
			return false;
		}
		sap.ui.getCore().byId("gmTourTitle").setValueState("None");
		if (!(oDef.steps || []).length) {
			this._oTabs.setSelectedKey("flow");
			MessageToast.show(this.t("needSteps"));
			return false;
		}
		return true;
	};

	/** Saves the working copy as a draft in this browser. Resolves with the definition, or null. */
	Admin.prototype.save = function () {
		var that = this;
		if (!this._validate()) {
			return Promise.resolve(null);
		}
		var oCur = this._oModel.getProperty("/cur");
		var oDef = this._definition();
		if (oCur.isNew) {
			oDef.id = oDef.id && this._allIds().indexOf(oDef.id) < 0 ? oDef.id : this._uniqueId(oDef.id || GuideSource.titleOf(oDef));
			oDef.version = Number(oDef.version) || 1;
		} else if (oCur.dirty && !this._oSource.hasDraft(oDef.id) && (oCur.published || oCur.deployed)) {
			// users who finished the guide see it again when the version goes up
			oDef.version = (Number(oDef.version) || 1) + 1;
		}
		this._oSource.saveDraft(oDef);
		var iBase = oCur.isNew ? 0 : oCur.baseVersion;
		var iSel = this._oModel.getProperty("/sel");
		var sTab = this._oTabs.getSelectedKey();
		this._setTour(oDef, { isNew: false, baseVersion: iBase });
		this._oTabs.setSelectedKey(sTab);
		if (iSel >= 0) {
			this._selectStep(iSel);
		}
		return this.refresh().then(function () {
			MessageToast.show(that.t("saved"));
			return oDef;
		});
	};

	Admin.prototype._ensurePublishKey = function () {
		var that = this;
		if (TourStore.getKey()) {
			return Promise.resolve(TourStore.getKey());
		}
		return new Promise(function (resolve, reject) {
			var bDone = false;
			var oInput = new Input("gmPublishKey", { type: "Password", width: "100%" });
			var oDialog = new Dialog({
				title: that.t("publishKeyTitle"),
				contentWidth: "24rem",
				content: [new VBox({ items: [new MText({ text: that.t("publishKeyInfo") }).addStyleClass("sapUiSmallMarginBottom"), oInput] })
					.addStyleClass("sapUiSmallMargin")],
				beginButton: new Button("gmPublishKeyOk", { text: that.t("publish"), type: "Emphasized", press: function () {
					var sKey = String(oInput.getValue() || "").trim();
					if (!sKey) {
						return;
					}
					bDone = true;
					TourStore.setKey(sKey);
					oDialog.close();
					resolve(sKey);
				} }),
				endButton: new Button({ text: that.t("cancel"), press: function () {
					oDialog.close();
				} }),
				afterClose: function () {
					oDialog.destroy();
					if (!bDone) {
						reject(new Error("cancelled"));
					}
				}
			});
			oDialog.open();
		});
	};

	Admin.prototype._databaseError = function (oError) {
		this._oModel.setProperty("/busy", false);
		if (oError && oError.message === "cancelled") {
			return;
		}
		if (oError && oError.status === 401) {
			TourStore.setKey("");
			MessageBox.error(this.t("publishKeyWrong"));
			return;
		}
		MessageBox.error(this.t("databaseFailed", [(oError && oError.message) || ""]));
	};

	Admin.prototype._confirmOverwrite = function (oLive) {
		var that = this;
		var sWhen = oLive.updatedAt ? new Date(oLive.updatedAt).toLocaleString() : "-";
		return new Promise(function (resolve, reject) {
			MessageBox.warning(that.t("newerPublished", [oLive.version || "", oLive.updatedBy || "-", sWhen]), {
				actions: [that.t("publishAnyway"), MessageBox.Action.CANCEL],
				emphasizedAction: MessageBox.Action.CANCEL,
				onClose: function (sAction) {
					if (!sAction || sAction === MessageBox.Action.CANCEL) {
						reject(new Error("cancelled"));
					} else {
						resolve();
					}
				}
			});
		});
	};

	/** Publishes the guide for every user. */
	Admin.prototype.publish = function () {
		var that = this;
		if (!this._oSource.isDatabaseEnabled()) {
			MessageBox.information(this.t("dbNeeded"));
			return Promise.resolve();
		}
		if (!this._validate()) {
			return Promise.resolve();
		}
		var oCur = this._oModel.getProperty("/cur");
		var bWasNew = oCur.isNew;
		var iBase = Number(oCur.baseVersion) || 0;
		var pDef = oCur.dirty || oCur.isNew ? this.save() : Promise.resolve(this._definition());
		var oDef;
		return pDef.then(function (oSaved) {
			if (!oSaved) {
				throw new Error("cancelled");
			}
			oDef = oSaved;
			that._oModel.setProperty("/busy", true);
			return that._oSource.liveEntry(oDef.id).catch(function () {
				return null;
			});
		}).then(function (oLive) {
			that._oModel.setProperty("/busy", false);
			var iLive = oLive ? Number(oLive.version) || 1 : 0;
			if (iLive && oDef.version <= iLive) {
				oDef = Object.assign({}, oDef, { version: iLive + 1 });
			}
			if (oLive && iLive > iBase && !bWasNew) {
				return that._confirmOverwrite(oLive);
			}
		}).then(function () {
			return that._ensurePublishKey();
		}).then(function () {
			that._oModel.setProperty("/busy", true);
			return that._oSource.publish(oDef, that._oModel.getProperty("/config/user"));
		}).then(function () {
			that._oModel.setProperty("/busy", false);
			return that.refresh();
		}).then(function () {
			that._setTour(oDef, { isNew: false, baseVersion: oDef.version });
			MessageToast.show(that.t("published"));
		}).catch(function (oError) {
			that._databaseError(oError);
		});
	};

	Admin.prototype.unpublish = function () {
		var that = this;
		var oCur = this._oModel.getProperty("/cur");
		return new Promise(function (resolve) {
			MessageBox.confirm(that.t("confirmUnpublish", [oCur.title || oCur.id]), {
				onClose: function (sAction) {
					resolve(sAction === MessageBox.Action.OK);
				}
			});
		}).then(function (bOk) {
			if (!bOk) {
				throw new Error("cancelled");
			}
			return that._ensurePublishKey();
		}).then(function () {
			that._oModel.setProperty("/busy", true);
			return that._oSource.unpublish(oCur.id, that._oModel.getProperty("/config/user"));
		}).then(function () {
			that._oModel.setProperty("/busy", false);
			return that.refresh();
		}).then(function () {
			var bDraft = that._oSource.hasDraft(oCur.id);
			if (bDraft || that._oSource.isDeployed(oCur.id) || oCur.dirty) {
				// the guide is still here as a draft or a deployed file
				that._oModel.setProperty("/cur/baseVersion", 0);
				that._updateCurState();
				MessageToast.show(that.t(bDraft ? "unpublishedDraftKept" : "unpublished"));
			} else {
				that._close();
				MessageToast.show(that.t("unpublished"));
			}
		}).catch(function (oError) {
			that._databaseError(oError);
		});
	};

	Admin.prototype.discardDraft = function () {
		var that = this;
		var oCur = this._oModel.getProperty("/cur");
		MessageBox.confirm(this.t("confirmDiscard", [oCur.title || oCur.id]), {
			onClose: function (sAction) {
				if (sAction !== MessageBox.Action.OK) {
					return;
				}
				that._oSource.removeDraft(oCur.id);
				that._oModel.setProperty("/cur/dirty", false);
				that._oModel.setProperty("/cur/id", "");
				that.refresh().then(function () {
					return that.open(oCur.id);
				}).then(function () {
					MessageToast.show(that.t("discarded"));
				});
			}
		});
	};

	Admin.prototype.deleteDraft = function () {
		var that = this;
		var oCur = this._oModel.getProperty("/cur");
		if (oCur.isNew) {
			this._close();
			return;
		}
		MessageBox.confirm(this.t("confirmDeleteDraft", [oCur.title || oCur.id]), {
			onClose: function (sAction) {
				if (sAction !== MessageBox.Action.OK) {
					return;
				}
				that._oSource.removeDraft(oCur.id);
				that._close();
				that.refresh().then(function () {
					MessageToast.show(that.t("deleted"));
				});
			}
		});
	};

	Admin.prototype._close = function () {
		this._oModel.setProperty("/cur", null);
		this._oModel.setProperty("/tour", null);
		this._oModel.setProperty("/stepsView", []);
		this._oModel.setProperty("/sel", -1);
		this._applyFilter();
		this._oApp.toDetail("gmEmpty");
		if (Device.system.phone) {
			this._oApp.backMaster();
		}
	};

	/* ---------------------------------------------------------------------- */
	/* Export, import, Launchpad                                               */
	/* ---------------------------------------------------------------------- */

	Admin.prototype.exportCurrent = function () {
		var oDef = GuideSource.clean(this._definition());
		download((oDef.id || slug(GuideSource.titleOf(oDef)) || "guide") + ".json", oDef);
	};

	Admin.prototype.exportAll = function () {
		var that = this;
		this._oModel.setProperty("/busy", true);
		return this._oSource.loadAll(this._allIds()).then(function (aTours) {
			that._oModel.setProperty("/busy", false);
			download("index.json", { tours: aTours.map(GuideSource.clean) });
		});
	};

	Admin.prototype._openImport = function () {
		var that = this;
		var aFiles = [];
		var oModel = new JSONModel({ text: "", files: "", publish: this._oSource.isDatabaseEnabled() });
		var oFileHtml = new HTML({ content: "<input type='file' id='gmImportFile' accept='.json,application/json' multiple>",
			afterRendering: function () {
				var oInput = document.getElementById("gmImportFile");
				if (oInput && !oInput._gmBound) {
					oInput._gmBound = true;
					oInput.addEventListener("change", function () {
						var aList = Array.prototype.slice.call(oInput.files || []);
						Promise.all(aList.map(function (oFile) {
							return oFile.text().then(function (sText) {
								return { name: oFile.name, text: sText };
							});
						})).then(function (aRead) {
							aFiles = aRead;
							oModel.setProperty("/files", aRead.map(function (o) {
								return o.name;
							}).join(", "));
						});
					});
				}
			} });
		var oDialog = new Dialog("gmImportDialog", {
			title: this.t("imp.title"),
			contentWidth: "36rem",
			content: [new VBox({
				items: [
					new MText({ text: this.t("imp.info") }).addStyleClass("sapUiSmallMarginBottom"),
					new Label({ text: this.t("imp.files") }),
					oFileHtml,
					new MText({ text: "{/files}" }).addStyleClass("gmMuted"),
					new Label({ text: this.t("imp.paste") }).addStyleClass("sapUiSmallMarginTop"),
					new TextArea("gmImportText", { value: "{/text}", rows: 8, width: "100%" }).addStyleClass("gmMono"),
					new RadioButtonGroup("gmImportMode", {
						selectedIndex: "{= ${/publish} ? 0 : 1 }",
						select: function (oEvent) {
							oModel.setProperty("/publish", oEvent.getParameter("selectedIndex") === 0);
						},
						buttons: [
							new RadioButton({ text: this.t("imp.publish"), enabled: this._oSource.isDatabaseEnabled() }),
							new RadioButton({ text: this.t("imp.drafts") })
						]
					}).addStyleClass("sapUiSmallMarginTop")
				]
			}).addStyleClass("sapUiSmallMargin")],
			beginButton: new Button("gmImportGo", { text: this.t("imp.go"), type: "Emphasized", press: function () {
				var aSources = aFiles.concat([{ name: "", text: oModel.getProperty("/text") }]);
				var oResult = TourImport.parse(aSources, { intent: "Shell-home" }, function (sKey, aArgs) {
					return sKey.replace(/^editor\./, "") + (aArgs ? ": " + aArgs.join(", ") : "");
				});
				if (!oResult.tours.length) {
					MessageBox.warning(that.t("imp.nothing") + (oResult.problems.length ? "\n\n" + oResult.problems.join("\n") : ""));
					return;
				}
				oDialog.close();
				that._importTours(oResult.tours, oModel.getProperty("/publish"), oResult.problems);
			} }),
			endButton: new Button({ text: this.t("cancel"), press: function () {
				oDialog.close();
			} }),
			afterClose: function () {
				oDialog.destroy();
			}
		});
		oDialog.setModel(oModel);
		oDialog.open();
	};

	Admin.prototype._importTours = function (aTours, bPublish, aProblems) {
		var that = this;
		var sUser = this._oModel.getProperty("/config/user");
		var pKey = bPublish ? this._ensurePublishKey() : Promise.resolve();
		this._oModel.setProperty("/busy", true);
		return pKey.then(function () {
			return aTours.reduce(function (p, oTour) {
				return p.then(function () {
					if (!bPublish) {
						that._oSource.saveDraft(oTour);
						return null;
					}
					return that._oSource.liveEntry(oTour.id).then(function (oLive) {
						var iLive = oLive ? Number(oLive.version) || 1 : 0;
						var oOut = iLive && oTour.version <= iLive ? Object.assign({}, oTour, { version: iLive + 1 }) : oTour;
						return that._oSource.publish(oOut, sUser);
					});
				});
			}, Promise.resolve());
		}).then(function () {
			that._oModel.setProperty("/busy", false);
			return that.refresh();
		}).then(function () {
			var sText = that.t("imp.done", [aTours.length]);
			if (aProblems && aProblems.length) {
				MessageBox.warning(sText + "\n\n" + that.t("imp.problems") + "\n" + aProblems.join("\n"));
			} else {
				MessageToast.show(sText);
			}
		}).catch(function (oError) {
			that._databaseError(oError);
			that.refresh();
		});
	};

	/** Opens the guide's start page (or its app) in the Launchpad, in a new tab. */
	Admin.prototype.openInLaunchpad = function () {
		var oTour = this._oModel.getProperty("/tour") || {};
		var sFlp = this._oModel.getProperty("/config/flpUrl") || "";
		var sStart = TourTemplate.replaceKeys(String(oTour.start || ""), TourTemplate.defaults(oTour));
		var sUrl;
		if (/^https?:\/\//i.test(sStart) || sStart.charAt(0) === "/") {
			sUrl = sStart;
		} else {
			var sIntent = Array.isArray(oTour.intent) ? oTour.intent[0] : oTour.intent;
			var sHash = sStart ? sStart.replace(/^#/, "") : sIntent && sIntent.indexOf("*") < 0 ? sIntent : "Shell-home";
			sUrl = sFlp.split("#")[0] + "#" + sHash;
		}
		window.open(sUrl, "_blank", "noopener");
	};

	/* ---------------------------------------------------------------------- */
	/* Settings dialog                                                         */
	/* ---------------------------------------------------------------------- */

	Admin.prototype._openSettings = function () {
		var that = this;
		var oConfig = this._oModel.getProperty("/config");
		var oForced = this._oDefaults.forced;
		var oModel = new JSONModel(Object.assign({ key: TourStore.getKey() }, oConfig));
		function box(sLabel, sPath, sId, bForced, sType, sHint) {
			var aItems = [new Label({ text: sLabel }), new Input(sId, { value: "{" + sPath + "}", type: sType || "Text", editable: !bForced })];
			if (sHint) {
				aItems.push(new MText().setText(sHint).addStyleClass("gmHint"));
			}
			return new VBox({ items: aItems }).addStyleClass("gmField");
		}
		var oDialog = new Dialog("gmSettingsDialog", {
			title: this.t("st.title"),
			contentWidth: "34rem",
			content: [new VBox({ items: [
				box(this.t("st.api"), "/toursApiUrl", "gmSetApi", oForced.toursApiUrl !== undefined),
				box(this.t("st.toursUrl"), "/toursUrl", "gmSetToursUrl", oForced.toursUrl !== undefined),
				box(this.t("st.flp"), "/flpUrl", "gmSetFlp", oForced.flpUrl !== undefined),
				box(this.t("st.user"), "/user", "gmSetUser", false),
				box(this.t("st.key"), "/key", "gmSetKey", false, "Password", this.t("st.keyHint"))
			] }).addStyleClass("sapUiSmallMargin")],
			buttons: [
				new Button("gmSetSave", { text: this.t("st.save"), type: "Emphasized", press: function () {
					var oData = oModel.getData();
					writeSettings({ toursApiUrl: String(oData.toursApiUrl || "").trim(), toursUrl: String(oData.toursUrl || "").trim(),
						flpUrl: String(oData.flpUrl || "").trim(), user: String(oData.user || "").trim() });
					TourStore.setKey(String(oData.key || "").trim());
					oDialog.close();
					that._applyConfig();
					that.refresh();
				} }),
				new Button({ text: this.t("st.reset"), press: function () {
					writeSettings({});
					oDialog.close();
					that._applyConfig();
					that.refresh();
				} }),
				new Button({ text: this.t("cancel"), press: function () {
					oDialog.close();
				} })
			],
			afterClose: function () {
				oDialog.destroy();
			}
		});
		oDialog.setModel(oModel);
		oDialog.open();
	};

	return Admin;
});
