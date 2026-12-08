/**
 * Finds the errors Fiori (and SAP GUI for HTML) shows on the screen right now, for the
 * "error" condition (see StepCondition):
 *
 *   - fields in error state: any visible UI5 control with valueState "Error" (wrong date,
 *     missing mandatory value, value the app rejected); its text is the valueStateText
 *   - open error dialogs and message boxes (sap.m.Dialog with state "Error", MessageBox.error)
 *   - visible message strips of type "Error"
 *   - open message popovers / message views that list an error
 *   - the status bar of SAP GUI for HTML when it shows an error message (red / "E" message)
 *
 * Each error is { kind: "field" | "dialog" | "strip" | "messages" | "gui", text, dom }.
 */
sap.ui.define(["./TargetResolver"], function (TargetResolver) {
	"use strict";

	var GUI_STATUS_BAR = "[id='wnd[0]/sbar'], [id^='wnd[0]/sbar']";
	// what marks an error message in the SAP GUI status bar (icon title, type classes / attributes)
	var GUI_ERROR_MARK = /(^|[^a-z])(error|fehler)([^a-z]|$)|--e\b|type-?e\b|msgtype-?e\b/i;

	function allControls() {
		var ElementRegistry = sap.ui.require("sap/ui/core/ElementRegistry");
		var mAll = {};
		if (ElementRegistry && ElementRegistry.all) {
			mAll = ElementRegistry.all();
		} else {
			var Element = sap.ui.require("sap/ui/core/Element");
			mAll = Element && Element.registry ? Element.registry.all() : {};
		}
		return Object.keys(mAll).map(function (sId) {
			return mAll[sId];
		});
	}

	function visible(oDom) {
		return !!(oDom && oDom.isConnected !== false && oDom.getClientRects().length > 0);
	}

	function call(oControl, sMethod) {
		try {
			return typeof oControl[sMethod] === "function" ? oControl[sMethod]() : undefined;
		} catch (e) {
			return undefined;
		}
	}

	function textOf(oControl) {
		var oRoot = oControl.getDomRef && oControl.getDomRef();
		// a dialog's message, without its title and buttons
		var oDom = oRoot && (oRoot.querySelector(".sapMDialogScrollCont") || oRoot);
		return oDom ? String(oDom.textContent || "").replace(/\s+/g, " ").trim() : "";
	}

	function uiErrors() {
		var aOut = [];
		allControls().forEach(function (oControl) {
			if (!oControl || !oControl.getMetadata) {
				return;
			}
			var oDom = oControl.getDomRef && oControl.getDomRef();
			if (call(oControl, "getValueState") === "Error" && visible(oDom)) {
				aOut.push({ kind: "field", text: call(oControl, "getValueStateText") || "", dom: oDom, control: oControl });
				return;
			}
			var sName = oControl.getMetadata().getName();
			if (sName === "sap.m.Dialog" && call(oControl, "isOpen") && (call(oControl, "getState") === "Error"
				// MessageBox.error: newer UI5 versions mark it with a style class and the error icon
				|| (oControl.hasStyleClass && oControl.hasStyleClass("sapMMessageBoxError"))
				|| /message-error|sap-icon:\/\/error/.test(String(call(oControl, "getIcon") || "")))) {
				aOut.push({ kind: "dialog", text: textOf(oControl), dom: oDom, control: oControl });
			} else if (sName === "sap.m.MessageStrip" && call(oControl, "getType") === "Error" && visible(oDom)) {
				aOut.push({ kind: "strip", text: call(oControl, "getText") || "", dom: oDom, control: oControl });
			} else if ((sName === "sap.m.MessagePopover" && call(oControl, "isOpen"))
				|| (sName === "sap.m.MessageView" && visible(oDom))) {
				(call(oControl, "getItems") || []).forEach(function (oItem) {
					if (call(oItem, "getType") === "Error") {
						aOut.push({ kind: "messages", text: call(oItem, "getTitle") || "", dom: oDom, control: oControl });
					}
				});
			}
		});
		return aOut;
	}

	function marked(oEl) {
		var aAll = [oEl].concat(Array.prototype.slice.call(oEl.querySelectorAll("*")));
		return aAll.some(function (o) {
			return ["class", "title", "aria-label", "data-type", "type", "lsdata", "ct"].some(function (sAttr) {
				var s = o.getAttribute && o.getAttribute(sAttr);
				return s && GUI_ERROR_MARK.test(s);
			});
		});
	}

	function guiErrors() {
		var aOut = [];
		TargetResolver.frameDocuments().forEach(function (oDoc) {
			var oBar = oDoc.querySelector(GUI_STATUS_BAR);
			var sText = oBar ? String(oBar.textContent || "").replace(/\s+/g, " ").trim() : "";
			if (sText && marked(oBar)) {
				aOut.push({ kind: "gui", text: sText, dom: oBar });
			}
		});
		return aOut;
	}

	/** Whether oDom is the field (or inside / around it) that vTarget points at. */
	function inTarget(oError, vTarget) {
		var oTarget = TargetResolver.resolve(vTarget);
		var oDom = oError.dom;
		return !!(oTarget && oDom && (oTarget === oDom || oTarget.contains(oDom) || oDom.contains(oTarget)));
	}

	function textMatches(sText, sExpected) {
		if (sExpected === undefined || sExpected === null || sExpected === "") {
			return true;
		}
		var aMatch = /^\/(.+)\/([a-z]*)$/.exec(String(sExpected));
		if (aMatch) {
			try {
				return new RegExp(aMatch[1], aMatch[2].indexOf("i") >= 0 ? aMatch[2] : aMatch[2] + "i").test(sText || "");
			} catch (e) {
				return false;
			}
		}
		return String(sText || "").toLowerCase().indexOf(String(sExpected).toLowerCase()) >= 0;
	}

	/**
	 * The errors on the screen now.
	 * @param {object} [oFilter] { target: only errors of this field / element, text: the message
	 *        contains this (or matches "/regex/") }
	 */
	function find(oFilter) {
		oFilter = oFilter || {};
		var aErrors;
		try {
			aErrors = uiErrors().concat(guiErrors());
		} catch (e) {
			aErrors = [];
		}
		return aErrors.filter(function (oError) {
			return (!oFilter.target || inTarget(oError, oFilter.target)) && textMatches(oError.text, oFilter.text);
		});
	}

	return {
		find: find,
		textMatches: textMatches
	};
});
