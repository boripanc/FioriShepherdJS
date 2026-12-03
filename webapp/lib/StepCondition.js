/**
 * Conditions that decide whether a tour step is shown ("showIf"), so one guide can follow
 * different paths: steps whose condition does not hold are skipped.
 *
 *   { "field": <target>, "value": "OR" }   the field on screen has this value
 *   { "step": "orderType", "value": "OR" } the value that was in the field of an earlier step
 *                                          (its "id", or its number counted from 1) when the
 *                                          user left that step; works after the screen changed
 *   { "element": <target> }                the element is on screen
 *   { "route": "SalesOrder\\(" }           regular expression on the URL hash (without "#"):
 *                                          app, in-app route, parameters (e.g. sap-ui2-tcode=VA01)
 *   { "user": ["BIERE", "JSMITH"] }        the SAP user is one of these (not case-sensitive)
 *   { "error": true }                      Fiori shows an error: a field in error state (invalid
 *                                          input), an error dialog / message box, an error message
 *                                          strip or message popover, a SAP GUI status bar error
 *   { "error": <target> }                  that field (or element) shows an error
 *     + "text": "not exist"                ... whose message contains this (or matches "/regex/")
 *   { "any": [ ... ] }                     at least one of the conditions holds
 *   [ ... ]                                all of the conditions hold
 *
 * Every condition can carry "not": true (the opposite). "value" works like expectValue
 * (see InputCheck): a text (case and surrounding spaces ignored), a list of texts (any of them)
 * or a regular expression written as "/^OR|TA$/". Without "value" a field / step condition means
 * "is not empty"; "value": "" means "is empty". Targets are the same as step targets
 * (see TargetResolver), including fields in SAP GUI for HTML.
 *
 * The plugin waits up to "wait" ms (default 1000; on the condition, or on the step as
 * "showIfWait") for a condition to become true, because the screen the user just opened may
 * still be rendering.
 */
sap.ui.define(["./TargetResolver", "./InputCheck", "./Text", "./FioriError"], function (TargetResolver, InputCheck, Text, FioriError) {
	"use strict";

	var DEFAULT_WAIT_MS = 1000;
	var POLL_MS = 150;

	function hasValue(oCondition) {
		return oCondition.value !== undefined && oCondition.value !== null;
	}

	function valueMatches(sValue, oCondition) {
		var s = sValue === undefined || sValue === null ? "" : String(sValue);
		if (!hasValue(oCondition)) {
			return s.trim() !== "";
		}
		var vExpected = oCondition.value;
		if (vExpected === "" || (Array.isArray(vExpected) && !vExpected.length)) {
			return s.trim() === "";
		}
		if (typeof vExpected === "object" && !Array.isArray(vExpected)) {
			vExpected = Text.resolve(vExpected); // { "en": ..., "de": ... }
		}
		return InputCheck.matches(s, vExpected, false);
	}

	/** What a field shows: the text of its input, or the element's text (e.g. a status). */
	function fieldValue(oDom) {
		if (!oDom) {
			return null;
		}
		var oInput = InputCheck.inputOf(oDom);
		return oInput ? InputCheck.valueOf(oInput) : oDom.textContent;
	}

	/**
	 * @param {object|object[]} vCondition
	 * @param {{values: object, userId: function(): string, hash: function(): string}} oEnv
	 * @returns {boolean}
	 */
	function check(vCondition, oEnv) {
		if (vCondition === undefined || vCondition === null) {
			return true;
		}
		if (Array.isArray(vCondition)) {
			return vCondition.every(function (o) {
				return check(o, oEnv);
			});
		}
		if (typeof vCondition !== "object") {
			return true;
		}
		var bResult;
		if (Array.isArray(vCondition.any)) {
			bResult = !vCondition.any.length || vCondition.any.some(function (o) {
				return check(o, oEnv);
			});
		} else if (vCondition.error !== undefined && vCondition.error !== false && vCondition.error !== null) {
			bResult = FioriError.find({
				target: vCondition.error === true ? null : vCondition.error,
				text: vCondition.text
			}).length > 0;
		} else if (vCondition.field !== undefined) {
			var oField = TargetResolver.resolve(vCondition.field);
			bResult = !!oField && valueMatches(fieldValue(oField), vCondition);
		} else if (vCondition.step !== undefined && vCondition.step !== null && vCondition.step !== "") {
			var mValues = (oEnv && oEnv.values) || {};
			var sKey = String(vCondition.step);
			bResult = Object.prototype.hasOwnProperty.call(mValues, sKey) && valueMatches(mValues[sKey], vCondition);
		} else if (vCondition.element !== undefined) {
			bResult = !!TargetResolver.resolve(vCondition.element);
		} else if (vCondition.route !== undefined) {
			var sHash = String((oEnv && oEnv.hash ? oEnv.hash() : window.location.hash) || "").replace(/^#/, "");
			try {
				bResult = new RegExp(vCondition.route, "i").test(sHash);
			} catch (e) {
				bResult = false;
			}
		} else if (vCondition.user !== undefined) {
			var sUser = String((oEnv && oEnv.userId ? oEnv.userId() : "") || "").toUpperCase();
			var aUsers = (Array.isArray(vCondition.user) ? vCondition.user : String(vCondition.user).split(","))
				.map(function (s) {
					return String(s).trim().toUpperCase();
				}).filter(Boolean);
			bResult = !!sUser && aUsers.indexOf(sUser) >= 0;
		} else {
			bResult = true; // nothing to check
		}
		return vCondition.not === true ? !bResult : bResult;
	}

	/** Longest "wait" in the condition (ms). */
	function waitOf(vCondition, iStepWait) {
		if (iStepWait !== undefined && iStepWait !== null && Number(iStepWait) >= 0) {
			return Number(iStepWait);
		}
		var iMax = -1;
		(function walk(v) {
			if (Array.isArray(v)) {
				v.forEach(walk);
			} else if (v && typeof v === "object") {
				if (Number(v.wait) >= 0) {
					iMax = Math.max(iMax, Number(v.wait));
				}
				if (Array.isArray(v.any)) {
					v.any.forEach(walk);
				}
			}
		})(vCondition);
		return iMax >= 0 ? iMax : DEFAULT_WAIT_MS;
	}

	/**
	 * Checks until the condition holds or the wait is over.
	 * @param {function(): boolean} [fnCancelled] stops checking (resolves false) when it returns true
	 * @returns {Promise<boolean>}
	 */
	function waitFor(vCondition, oEnv, iWait, fnCancelled) {
		var iEnd = Date.now() + (iWait === undefined ? DEFAULT_WAIT_MS : iWait);
		return new Promise(function (resolve) {
			(function poll() {
				if (fnCancelled && fnCancelled()) {
					resolve(false);
					return;
				}
				var bOk;
				try {
					bOk = check(vCondition, oEnv);
				} catch (e) {
					bOk = false;
				}
				if (bOk || Date.now() >= iEnd) {
					resolve(bOk);
					return;
				}
				setTimeout(poll, POLL_MS);
			})();
		});
	}

	/** Whether the condition looks at the screen (fields, elements), not only at values, route, user. */
	function usesScreen(vCondition) {
		if (Array.isArray(vCondition)) {
			return vCondition.some(usesScreen);
		}
		if (!vCondition || typeof vCondition !== "object") {
			return false;
		}
		if (Array.isArray(vCondition.any)) {
			return vCondition.any.some(usesScreen);
		}
		return vCondition.field !== undefined || vCondition.element !== undefined
			|| (vCondition.error !== undefined && vCondition.error !== false && vCondition.error !== null);
	}

	/** Whether a step has a condition at all. */
	function has(vCondition) {
		return vCondition !== undefined && vCondition !== null
			&& !(Array.isArray(vCondition) && !vCondition.length);
	}

	return {
		check: check,
		waitFor: waitFor,
		waitOf: waitOf,
		has: has,
		usesScreen: usesScreen,
		fieldValue: fieldValue,
		valueMatches: valueMatches
	};
});
