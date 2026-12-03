/**
 * Sub flows: while a step is on the screen, its "branches" watch for something the user does or
 * something that shows up, and then start a sub flow.
 *
 *   "branches": [
 *     { "when": { "click": <target> },                          "play": "credit-check" },
 *     { "when": { "field": <target>, "value": "Blocked" },     "play": "unblock-order", "then": "same" },
 *     { "when": { "element": { "controlType": "sap.m.Dialog" } }, "goTo": "dialog-help" }
 *   ]
 *
 * when   { "click": <target> }  the user clicks the element (or something inside it)
 *        any showIf condition (see StepCondition): fires as soon as it holds, e.g. a field or
 *        element has a value ("field" reads an input's value or the element's text), an element
 *        appears ("element"), the value is NOT something ("not": true)
 * play   id of another guide: it plays as a sub flow; when the user finishes it, this guide goes on
 * then   after "play": "next" (default) = with the step after this one, "same" = this step again,
 *        "end" = this guide ends too
 * goTo   id (or number, counted from 1) of a step of this guide to jump to instead
 *
 * The first branch that fires wins; each fires at most once per showing of the step.
 */
sap.ui.define(["./TargetResolver", "./StepCondition"], function (TargetResolver, StepCondition) {
	"use strict";

	var POLL_MS = 300;
	var CLICK_DELAY_MS = 150; // the app reacts to the click first (e.g. opens a dialog)

	function list(vBranches) {
		if (!vBranches) {
			return [];
		}
		return (Array.isArray(vBranches) ? vBranches : [vBranches]).filter(function (oBranch) {
			return oBranch && oBranch.when && (oBranch.play || (oBranch.goTo !== undefined && oBranch.goTo !== null && oBranch.goTo !== ""));
		});
	}

	function isClick(oWhen) {
		return !!oWhen && !Array.isArray(oWhen) && oWhen.click !== undefined;
	}

	/** Whether the click (its target element) is on or inside the branch's element. */
	function hits(vTarget, oEventTarget) {
		var oDom = TargetResolver.resolve(vTarget);
		return !!(oDom && oEventTarget && (oDom === oEventTarget || (oDom.contains && oDom.contains(oEventTarget))));
	}

	/**
	 * Starts watching the branches of a step.
	 * @param {object[]} vBranches the step's branches
	 * @param {object} oEnv see StepCondition.check
	 * @param {function(object)} fnFire called once with the branch that fired
	 * @returns {function} stops watching
	 */
	function watch(vBranches, oEnv, fnFire) {
		var aBranches = list(vBranches);
		if (!aBranches.length) {
			return function () {};
		}
		var bDone = false;
		var aStops = [];
		function fire(oBranch, iDelay) {
			if (bDone) {
				return;
			}
			bDone = true;
			setTimeout(function () {
				stop();
				fnFire(oBranch);
			}, iDelay || 0);
		}
		function stop() {
			aStops.splice(0).forEach(function (fn) {
				try {
					fn();
				} catch (e) {
					// the page of a frame is gone
				}
			});
		}

		var aClicks = aBranches.filter(function (oBranch) {
			return isClick(oBranch.when);
		});
		var aConditions = aBranches.filter(function (oBranch) {
			return !isClick(oBranch.when);
		});

		if (aClicks.length) {
			// listen on the page and on embedded same-origin pages (SAP GUI for HTML), which may load later
			var fnClick = function (oEvent) {
				var oHit = aClicks.find(function (oBranch) {
					return hits(oBranch.when.click, oEvent.target);
				});
				if (oHit) {
					fire(oHit, CLICK_DELAY_MS);
				}
			};
			var aDocs = [];
			var fnAttach = function () {
				[document].concat(TargetResolver.frameDocuments()).forEach(function (oDoc) {
					if (aDocs.indexOf(oDoc) < 0) {
						aDocs.push(oDoc);
						oDoc.addEventListener("click", fnClick, true);
						aStops.push(function () {
							oDoc.removeEventListener("click", fnClick, true);
						});
					}
				});
			};
			fnAttach();
			var iAttach = setInterval(fnAttach, 1000);
			aStops.push(function () {
				clearInterval(iAttach);
			});
		}

		if (aConditions.length) {
			var fnCheck = function () {
				var oHit = aConditions.find(function (oBranch) {
					try {
						return StepCondition.check(oBranch.when, oEnv);
					} catch (e) {
						return false;
					}
				});
				if (oHit) {
					fire(oHit, 0);
				}
			};
			var iCheck = setInterval(fnCheck, POLL_MS);
			aStops.push(function () {
				clearInterval(iCheck);
			});
			setTimeout(fnCheck, 0);
		}

		return function () {
			bDone = true;
			stop();
		};
	}

	return {
		list: list,
		watch: watch,
		isClick: isClick
	};
});
