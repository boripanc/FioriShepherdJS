/**
 * Turns a step's "showIf" condition (see StepCondition) into the simple form fields of the
 * editor and back:
 *
 *   condKind   "always" | "step" | "field" | "element" | "noElement" | "route" | "user" | "custom"
 *   condStep   id of the earlier step whose value is checked ("step")
 *   condValue  value(s), comma-separated; empty = "has any value" ("step", "field")
 *   condNot    true = the value is NOT one of these ("step", "field")
 *   condTarget the field / element ("field", "element", "noElement"), condTargetLabel its name
 *   condRoute  regular expression on the URL hash ("route")
 *   condUsers  SAP user IDs, comma-separated ("user")
 *   condErrText part of the error message ("error", "noError"); condTarget: only that field
 *   condJson   the condition as JSON, for conditions the simple form can't show ("custom")
 */
sap.ui.define([], function () {
	"use strict";

	var KINDS = ["always", "step", "field", "element", "noElement", "error", "noError", "route", "user", "custom"];

	function str(v) {
		return v === undefined || v === null ? "" : String(v);
	}

	function valueText(v) {
		if (v === undefined || v === null) {
			return "";
		}
		return Array.isArray(v) ? v.join(", ") : str(v);
	}

	function parseValues(sValue) {
		var aValues = str(sValue).split(",").map(function (s) {
			return s.trim();
		}).filter(Boolean);
		if (!aValues.length) {
			return undefined; // "has any value"
		}
		return aValues.length === 1 ? aValues[0] : aValues;
	}

	function empty() {
		return { condKind: "always", condStep: "", condValue: "", condNot: false, condTarget: null, condTargetLabel: "",
			condRoute: "", condUsers: "", condErrText: "", condJson: "", condError: false };
	}

	/** Only these keys fit the simple form (besides the kind's own keys). */
	function onlyKeys(o, aAllowed) {
		return Object.keys(o).every(function (k) {
			return aAllowed.indexOf(k) >= 0;
		});
	}

	/**
	 * @param {object|object[]} vCondition the step's showIf
	 * @param {function(object): string} fnLabel name of a target for the form
	 */
	function fromCondition(vCondition, fnLabel) {
		var oForm = empty();
		if (vCondition === undefined || vCondition === null || (Array.isArray(vCondition) && !vCondition.length)) {
			return oForm;
		}
		var o = Array.isArray(vCondition) && vCondition.length === 1 ? vCondition[0] : vCondition;
		var bValue = o && (o.value === undefined || o.value === null || typeof o.value === "string"
			|| (Array.isArray(o.value) && o.value.every(function (s) {
				return typeof s === "string" && s.indexOf(",") < 0;
			})));
		var bValueText = bValue && !(typeof o.value === "string" && o.value.indexOf(",") >= 0) && o.value !== "";
		if (o && !Array.isArray(o) && typeof o === "object") {
			if (o.step !== undefined && bValueText && onlyKeys(o, ["step", "value", "not", "wait"])) {
				return Object.assign(oForm, { condKind: "step", condStep: str(o.step), condValue: valueText(o.value), condNot: o.not === true });
			}
			if (o.field !== undefined && bValueText && onlyKeys(o, ["field", "value", "not", "wait"])) {
				return Object.assign(oForm, { condKind: "field", condTarget: o.field, condTargetLabel: fnLabel ? fnLabel(o.field) : "",
					condValue: valueText(o.value), condNot: o.not === true });
			}
			if (o.element !== undefined && onlyKeys(o, ["element", "not", "wait"])) {
				return Object.assign(oForm, { condKind: o.not === true ? "noElement" : "element", condTarget: o.element,
					condTargetLabel: fnLabel ? fnLabel(o.element) : "" });
			}
			if (o.error !== undefined && o.error !== false && o.error !== null && onlyKeys(o, ["error", "text", "not", "wait"])
				&& (o.text === undefined || typeof o.text === "string")) {
				var vErrTarget = o.error === true ? null : o.error;
				return Object.assign(oForm, { condKind: o.not === true ? "noError" : "error", condTarget: vErrTarget,
					condTargetLabel: vErrTarget && fnLabel ? fnLabel(vErrTarget) : "", condErrText: str(o.text) });
			}
			if (typeof o.route === "string" && onlyKeys(o, ["route"])) {
				return Object.assign(oForm, { condKind: "route", condRoute: o.route });
			}
			if (o.user !== undefined && onlyKeys(o, ["user"])) {
				return Object.assign(oForm, { condKind: "user", condUsers: valueText(o.user) });
			}
		}
		return Object.assign(oForm, { condKind: "custom", condJson: JSON.stringify(vCondition, null, 2) });
	}

	/**
	 * The showIf condition for the form fields, or undefined (always shown).
	 * @param {object} oForm
	 * @param {object|object[]} [vOriginal] the condition before editing: kept when the custom JSON doesn't parse
	 */
	function toCondition(oForm, vOriginal) {
		var vResult = build(oForm, vOriginal);
		// a "wait" the form doesn't show stays
		var oOld = Array.isArray(vOriginal) && vOriginal.length === 1 ? vOriginal[0] : vOriginal;
		if (vResult && !Array.isArray(vResult) && oForm.condKind !== "custom" && oOld && !Array.isArray(oOld)
			&& typeof oOld === "object" && oOld.wait !== undefined && vResult.wait === undefined) {
			vResult.wait = oOld.wait;
		}
		return vResult;
	}

	function build(oForm, vOriginal) {
		var vValue;
		switch (oForm.condKind) {
			case "step":
				if (!str(oForm.condStep)) {
					return undefined;
				}
				var oStep = { step: str(oForm.condStep) };
				vValue = parseValues(oForm.condValue);
				if (vValue !== undefined) {
					oStep.value = vValue;
				}
				if (oForm.condNot) {
					oStep.not = true;
				}
				return oStep;
			case "field":
				if (!oForm.condTarget) {
					return undefined;
				}
				var oField = { field: oForm.condTarget };
				vValue = parseValues(oForm.condValue);
				if (vValue !== undefined) {
					oField.value = vValue;
				}
				if (oForm.condNot) {
					oField.not = true;
				}
				return oField;
			case "element":
				return oForm.condTarget ? { element: oForm.condTarget } : undefined;
			case "noElement":
				return oForm.condTarget ? { element: oForm.condTarget, not: true } : undefined;
			case "error":
			case "noError":
				var oError = { error: oForm.condTarget || true };
				if (str(oForm.condErrText).trim()) {
					oError.text = str(oForm.condErrText).trim();
				}
				if (oForm.condKind === "noError") {
					oError.not = true;
				}
				return oError;
			case "route":
				return str(oForm.condRoute).trim() ? { route: str(oForm.condRoute).trim() } : undefined;
			case "user":
				var aUsers = str(oForm.condUsers).split(",").map(function (s) {
					return s.trim().toUpperCase();
				}).filter(Boolean);
				return aUsers.length ? { user: aUsers } : undefined;
			case "custom":
				if (!str(oForm.condJson).trim()) {
					return undefined;
				}
				try {
					return JSON.parse(oForm.condJson);
				} catch (e) {
					return vOriginal;
				}
			default:
				return undefined;
		}
	}

	/** Whether the custom JSON is broken (for the form's error state). */
	function jsonError(oForm) {
		if (oForm.condKind !== "custom" || !str(oForm.condJson).trim()) {
			return false;
		}
		try {
			JSON.parse(oForm.condJson);
			return false;
		} catch (e) {
			return true;
		}
	}

	return {
		KINDS: KINDS,
		empty: empty,
		fromCondition: fromCondition,
		toCondition: toCondition,
		jsonError: jsonError,
		parseValues: parseValues
	};
});
