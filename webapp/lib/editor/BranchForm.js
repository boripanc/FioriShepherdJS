/**
 * Turns a step's "branches" (sub flows, see StepBranch) into the simple form fields of the
 * editor and back. The form shows one sub flow; a step with several (or ones the form can't
 * show) is edited as JSON.
 *
 *   brWhen    "none" | "click" | "value" | "appears" | "error" | "custom"
 *   brErrText part of the error message ("error"); brTarget: only errors of that field (empty: any error)
 *   brTarget  the element that is clicked / has the value / appears, brTargetLabel its name
 *   brValue   value(s), comma-separated ("value"; empty = has any value), brNot: is NOT one of them
 *   brAction  "play" (another guide) | "goTo" (a step of this guide)
 *   brPlay    id of the guide, brThen "next" | "same" | "end" (after the guide)
 *   brGoTo    id of the step
 *   brJson    the branches as JSON ("custom")
 */
sap.ui.define(["./ConditionForm"], function (ConditionForm) {
	"use strict";

	var WHENS = ["none", "click", "value", "appears", "error", "custom"];

	function str(v) {
		return v === undefined || v === null ? "" : String(v);
	}

	function empty() {
		return { brWhen: "none", brTarget: null, brTargetLabel: "", brValue: "", brNot: false, brAction: "play",
			brPlay: "", brThen: "next", brGoTo: "", brErrText: "", brJson: "" };
	}

	function onlyKeys(o, aAllowed) {
		return Object.keys(o).every(function (k) {
			return aAllowed.indexOf(k) >= 0;
		});
	}

	function simpleValue(v) {
		return v === undefined || v === null || (typeof v === "string" && v !== "" && v.indexOf(",") < 0)
			|| (Array.isArray(v) && v.length > 0 && v.every(function (s) {
				return typeof s === "string" && s !== "" && s.indexOf(",") < 0;
			}));
	}

	function fromBranches(vBranches, fnLabel) {
		var oForm = empty();
		var aBranches = vBranches ? (Array.isArray(vBranches) ? vBranches : [vBranches]) : [];
		if (!aBranches.length) {
			return oForm;
		}
		var o = aBranches[0];
		var oWhen = o && o.when;
		var bAction = o && (o.play ? onlyKeys(o, ["when", "play", "then"]) && (!o.then || ["next", "same", "end"].indexOf(o.then) >= 0)
			: o.goTo !== undefined && onlyKeys(o, ["when", "goTo"]));
		var bOk = aBranches.length === 1 && bAction && oWhen && typeof oWhen === "object" && !Array.isArray(oWhen);
		if (bOk) {
			var oAction = o.play ? { brAction: "play", brPlay: str(o.play), brThen: o.then || "next" } : { brAction: "goTo", brGoTo: str(o.goTo) };
			var vTarget = null;
			var oWhenForm = null;
			if (oWhen.click !== undefined && onlyKeys(oWhen, ["click"])) {
				vTarget = oWhen.click;
				oWhenForm = { brWhen: "click" };
			} else if (oWhen.field !== undefined && simpleValue(oWhen.value) && onlyKeys(oWhen, ["field", "value", "not"])) {
				vTarget = oWhen.field;
				oWhenForm = { brWhen: "value", brValue: Array.isArray(oWhen.value) ? oWhen.value.join(", ") : str(oWhen.value), brNot: oWhen.not === true };
			} else if (oWhen.error !== undefined && oWhen.error !== false && oWhen.error !== null && onlyKeys(oWhen, ["error", "text"])
				&& (oWhen.text === undefined || typeof oWhen.text === "string")) {
				vTarget = oWhen.error === true ? null : oWhen.error;
				oWhenForm = { brWhen: "error", brErrText: str(oWhen.text) };
			} else if (oWhen.element !== undefined && onlyKeys(oWhen, ["element"])) {
				vTarget = oWhen.element;
				oWhenForm = { brWhen: "appears" };
			}
			if (oWhenForm) {
				return Object.assign(oForm, oAction, oWhenForm, { brTarget: vTarget, brTargetLabel: vTarget && fnLabel ? fnLabel(vTarget) : "" });
			}
		}
		return Object.assign(oForm, { brWhen: "custom", brJson: JSON.stringify(aBranches, null, 2) });
	}

	/** The branches for the form fields, or undefined (no sub flow). */
	function toBranches(oForm, vOriginal) {
		if (oForm.brWhen === "custom") {
			if (!str(oForm.brJson).trim()) {
				return undefined;
			}
			try {
				var v = JSON.parse(oForm.brJson);
				return Array.isArray(v) ? (v.length ? v : undefined) : [v];
			} catch (e) {
				return vOriginal;
			}
		}
		if (oForm.brWhen === "none" || !oForm.brWhen || (!oForm.brTarget && oForm.brWhen !== "error")) {
			return undefined;
		}
		var oWhen;
		if (oForm.brWhen === "error") {
			oWhen = { error: oForm.brTarget || true };
			if (str(oForm.brErrText).trim()) {
				oWhen.text = str(oForm.brErrText).trim();
			}
		} else if (oForm.brWhen === "click") {
			oWhen = { click: oForm.brTarget };
		} else if (oForm.brWhen === "appears") {
			oWhen = { element: oForm.brTarget };
		} else {
			oWhen = { field: oForm.brTarget };
			var vValue = ConditionForm.parseValues(oForm.brValue);
			if (vValue !== undefined) {
				oWhen.value = vValue;
			}
			if (oForm.brNot) {
				oWhen.not = true;
			}
		}
		if (oForm.brAction === "goTo") {
			return str(oForm.brGoTo) ? [{ when: oWhen, goTo: str(oForm.brGoTo) }] : undefined;
		}
		if (!str(oForm.brPlay)) {
			return undefined;
		}
		var oBranch = { when: oWhen, play: str(oForm.brPlay) };
		if (oForm.brThen && oForm.brThen !== "next") {
			oBranch.then = oForm.brThen;
		}
		return [oBranch];
	}

	function jsonError(oForm) {
		if (oForm.brWhen !== "custom" || !str(oForm.brJson).trim()) {
			return false;
		}
		try {
			JSON.parse(oForm.brJson);
			return false;
		} catch (e) {
			return true;
		}
	}

	return {
		WHENS: WHENS,
		empty: empty,
		fromBranches: fromBranches,
		toBranches: toBranches,
		jsonError: jsonError
	};
});
