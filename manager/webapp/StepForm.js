/**
 * Step JSON <-> the fields of the guide manager's step form. Same "one kind of step" idea as
 * the editor in the Launchpad: who does the step (the user or the guide), an optional value to
 * type, and what happens then (nothing, Enter, a click on the element).
 *
 * The step's condition ("showIf"), sub flow ("branches") and "After this step" ("next") use the
 * same form logic as the editor in the Launchpad (ConditionForm, BranchForm), so the guides stay
 * the same format. Elements are typed as JSON or a CSS selector here (condTargetText, brTargetText).
 *
 * toStep() starts from the original step, so fields the form does not show (classes,
 * canClickTarget, actionDelay, typeKeys, clickWait, ...) are kept as they are.
 */
sap.ui.define(["./lib/Text", "./lib/editor/ConditionForm", "./lib/editor/BranchForm"], function (Text, ConditionForm, BranchForm) {
	"use strict";

	// fields that are rebuilt from the form on every change
	var ACTION_FIELDS = ["expectValue", "tcode", "advanceOn", "fillValue", "pressEnter", "autoClick", "clickFirst",
		"followUser", "autoNext"];

	function str(v) {
		return v === undefined || v === null ? "" : String(v);
	}

	/** A text field: plain string or { lang: text }. Writes the language that is shown. */
	function setText(vOld, sNew) {
		if (vOld && typeof vOld === "object") {
			var oOut = Object.assign({}, vOld);
			var sLang = (Text.getLanguage() || "en").replace("_", "-");
			var aCandidates = [sLang, sLang.toLowerCase(), sLang.split("-")[0].toLowerCase(), "default", "en"];
			var sKey = aCandidates.filter(function (k) {
				return oOut[k] !== undefined;
			})[0] || Object.keys(oOut)[0] || "en";
			oOut[sKey] = sNew;
			return oOut;
		}
		return sNew;
	}

	function actionOf(oStep) {
		var sFill = oStep.fillValue === undefined || oStep.fillValue === null ? "" : Text.resolve(oStep.fillValue);
		if (oStep.autoClick === true) {
			return { doer: "guide", value: sFill, then: "click" };
		}
		if (sFill !== "") {
			return { doer: "guide", value: sFill, then: oStep.pressEnter === true ? "enter" : "none" };
		}
		var sExpect = oStep.tcode && typeof oStep.tcode === "string" ? oStep.tcode
			: Array.isArray(oStep.expectValue) ? oStep.expectValue.join(", ") : str(oStep.expectValue);
		if (oStep.tcode || sExpect !== "") {
			return { doer: "user", value: sExpect, then: oStep.advanceOn === "input" ? "none" : "enter" };
		}
		return { doer: "user", value: "", then: oStep.advanceOn === "click" ? "click" : "none" };
	}

	function targetText(vTarget) {
		if (vTarget === undefined || vTarget === null || vTarget === "") {
			return "";
		}
		return typeof vTarget === "string" ? vTarget : JSON.stringify(vTarget);
	}

	function appText(vApp) {
		if (vApp === undefined || vApp === null || vApp === "") {
			return "";
		}
		return typeof vApp === "string" ? vApp : JSON.stringify(vApp);
	}

	/** Parses the target field: JSON object, or a plain CSS selector. Throws on broken JSON. */
	function parseTarget(sText) {
		var s = str(sText).trim();
		if (!s) {
			return undefined;
		}
		if (s.charAt(0) === "{" || s.charAt(0) === "[" || s.charAt(0) === "\"") {
			return JSON.parse(s);
		}
		return s;
	}

	function parseApp(sText) {
		var s = str(sText).trim();
		if (!s) {
			return undefined;
		}
		if (s.charAt(0) === "{" || s.charAt(0) === "[") {
			return JSON.parse(s);
		}
		return s;
	}

	/** Form fields of a step. */
	function fromStep(oStep) {
		oStep = oStep || {};
		var oCond = ConditionForm.fromCondition(oStep.showIf);
		var oBranch = BranchForm.fromBranches(oStep.branches);
		return Object.assign(oCond, oBranch, {
			condTargetText: targetText(oCond.condTarget),
			condTargetError: false,
			brTargetText: targetText(oBranch.brTarget),
			brTargetError: false,
			nextStep: oStep.next === undefined || oStep.next === null ? "" : String(oStep.next)
		}, {
			title: Text.resolve(oStep.title),
			text: Text.resolve(oStep.text),
			target: targetText(oStep.target),
			targetError: false,
			position: oStep.position || "bottom",
			tcode: !!oStep.tcode,
			clickFirst: oStep.clickFirst === true,
			followUser: oStep.followUser !== false,
			autoNext: Number(oStep.autoNext) > 0 ? String(oStep.autoNext) : "",
			waitFor: oStep.waitFor === undefined || oStep.waitFor === null ? "" : String(oStep.waitFor),
			skipIfMissing: oStep.skipIfMissing === true,
			app: appText(oStep.app),
			appError: false
		}, actionOf(oStep));
	}

	function number(sValue) {
		var f = Number(str(sValue).replace(",", ".").trim());
		return str(sValue).trim() !== "" && isFinite(f) ? f : null;
	}

	/**
	 * The step with the form's values. Fields that don't parse (target, app JSON) keep their old
	 * value; the form shows the error.
	 */
	function toStep(oOriginal, oForm) {
		var oStep = Object.assign({}, oOriginal || {});
		ACTION_FIELDS.forEach(function (k) {
			delete oStep[k];
		});
		oStep.title = setText(oOriginal && oOriginal.title, str(oForm.title));
		oStep.text = setText(oOriginal && oOriginal.text, str(oForm.text));

		try {
			var vTarget = parseTarget(oForm.target);
			if (vTarget === undefined) {
				delete oStep.target;
			} else {
				oStep.target = vTarget;
			}
		} catch (e) {
			// keep the old target
		}
		try {
			var vApp = parseApp(oForm.app);
			if (vApp === undefined) {
				delete oStep.app;
			} else {
				oStep.app = vApp;
			}
		} catch (e) {
			// keep the old app
		}

		if (oStep.target !== undefined) {
			oStep.position = oForm.position || "bottom";
			var sValue = str(oForm.value);
			if (oForm.doer === "guide") {
				if (sValue !== "") {
					var vOldFill = oOriginal && oOriginal.fillValue;
					oStep.fillValue = vOldFill && typeof vOldFill === "object" ? setText(vOldFill, sValue) : sValue;
					if (oForm.then === "enter") {
						oStep.pressEnter = true;
					}
					if (oForm.clickFirst === true) {
						oStep.clickFirst = true;
					}
				}
				if (oForm.then === "click") {
					oStep.autoClick = true;
				}
			} else if (oForm.then === "click") {
				oStep.advanceOn = "click";
			} else if (sValue.trim()) {
				var aValues = sValue.split(",").map(function (s) {
					return s.trim();
				}).filter(Boolean);
				oStep.expectValue = aValues.length === 1 ? aValues[0] : aValues;
				oStep.advanceOn = oForm.then === "enter" ? "enter" : "input";
				if (oForm.tcode) {
					oStep.tcode = true;
				}
			}
		} else {
			delete oStep.position;
		}

		// "follow the user" is on by default for Next steps; only the opt-out is stored
		if (oForm.followUser === false && !oStep.advanceOn && !oStep.fillValue && !oStep.autoClick) {
			oStep.followUser = false;
		}
		var fAutoNext = number(oForm.autoNext);
		if (fAutoNext > 0 && !(oStep.autoClick || oStep.pressEnter)) {
			oStep.autoNext = Math.round(fAutoNext * 10) / 10;
		}
		var fWait = number(oForm.waitFor);
		if (fWait !== null && fWait >= 0) {
			oStep.waitFor = Math.round(fWait);
		} else {
			delete oStep.waitFor;
		}
		if (oForm.skipIfMissing) {
			oStep.skipIfMissing = true;
		} else {
			delete oStep.skipIfMissing;
		}
		if (oForm.condKind !== undefined) {
			flowToStep(oStep, oOriginal || {}, oForm);
		}
		return oStep;
	}

	/** Condition, sub flow and "After this step" of the form into the step. */
	function flowToStep(oStep, oOriginal, oForm) {
		var oOldCond = ConditionForm.fromCondition(oOriginal.showIf);
		var oOldBranch = BranchForm.fromBranches(oOriginal.branches);
		var oCond = Object.assign({}, oForm);
		try {
			oCond.condTarget = parseTarget(oForm.condTargetText) || null;
		} catch (e) {
			oCond.condTarget = oOldCond.condTarget; // keep the old element
		}
		try {
			oCond.brTarget = parseTarget(oForm.brTargetText) || null;
		} catch (e) {
			oCond.brTarget = oOldBranch.brTarget;
		}
		var vShowIf = ConditionForm.toCondition(oCond, oOriginal.showIf);
		if (vShowIf === undefined) {
			delete oStep.showIf;
		} else {
			oStep.showIf = vShowIf;
		}
		var aBranches = BranchForm.toBranches(oCond, oOriginal.branches);
		if (aBranches === undefined) {
			delete oStep.branches;
		} else {
			oStep.branches = aBranches;
		}
		var sNext = str(oForm.nextStep).trim();
		if (sNext) {
			oStep.next = /^\d+$/.test(sNext) && typeof oOriginal.next === "number" ? Number(sNext) : sNext;
		} else {
			delete oStep.next;
		}
	}

	/** Whether the condition / sub flow element text is broken JSON. */
	function targetErrors(oForm) {
		var o = { cond: false, branch: false };
		try {
			parseTarget(oForm.condTargetText);
		} catch (e) {
			o.cond = true;
		}
		try {
			parseTarget(oForm.brTargetText);
		} catch (e) {
			o.branch = true;
		}
		return o;
	}

	/**
	 * What the step does, as an i18n key and its argument, for the one line in the flow list.
	 * @returns {{key: string, arg: string, autoNext: number}}
	 */
	function describe(oStep) {
		var oAction = actionOf(oStep || {});
		var sKey;
		if (!oStep.target) {
			sKey = "message";
		} else if (oAction.doer === "guide") {
			if (oAction.then === "click") {
				sKey = oAction.value ? "guideFillClick" : "guideClick";
			} else if (oAction.then === "enter") {
				sKey = oAction.value ? "guideEnter" : "needValue";
			} else {
				sKey = oAction.value ? "guideFill" : oStep.followUser === false ? "next" : "nextOrApp";
			}
		} else if (oAction.then === "click") {
			sKey = "userClick";
		} else if (oAction.value) {
			sKey = oAction.then === "enter" ? "userEnter" : "userType";
		} else {
			sKey = oStep.followUser === false ? "next" : "nextOrApp";
		}
		var fAuto = Number(oStep.autoNext) > 0 && !(oStep.autoClick || oStep.pressEnter) ? Number(oStep.autoNext) : 0;
		return { key: sKey, arg: oAction.value, autoNext: fAuto, doer: oAction.doer };
	}

	/** Short label of a target, e.g. "controlId btnCreate", "SAP GUI command field". */
	function describeTarget(vTarget) {
		if (!vTarget) {
			return "";
		}
		if (typeof vTarget === "string") {
			return vTarget;
		}
		if (vTarget.webgui === "okcode") {
			return "SAP GUI command field";
		}
		if (vTarget.controlId) {
			return "#" + vTarget.controlId;
		}
		if (vTarget.controlType) {
			var mProps = vTarget.properties || {};
			var aProps = Object.keys(mProps).map(function (k) {
				return k + "=" + Text.resolve(mProps[k]);
			});
			return vTarget.controlType.split(".").pop() + (aProps.length ? " (" + aProps.join(", ") + ")" : "");
		}
		if (vTarget.selector) {
			return (vTarget.frame ? "GUI: " : "") + vTarget.selector;
		}
		return JSON.stringify(vTarget);
	}

	return {
		fromStep: fromStep,
		toStep: toStep,
		describe: describe,
		describeTarget: describeTarget,
		setText: setText,
		parseTarget: parseTarget,
		targetText: targetText,
		targetErrors: targetErrors,
		parseApp: parseApp,
		appText: appText
	};
});
