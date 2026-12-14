/**
 * Draws a guide's flow as a diagram (plain SVG, no library: the manager has no CDN):
 *
 *   - every step is a box, in order from Start to End, with the default arrow to the next step
 *   - a step condition ("showIf") is an amber line in the box ("Only if ...") and a dashed
 *     amber arrow around the box: the step is skipped when the condition does not hold
 *   - "After this step" ("next": a step or "end") is a blue arrow on the left side
 *   - each sub flow ("branches") is a box on the right of its step: when it starts, and what it
 *     does (plays another guide, or goes to a step of this guide: orange arrow to that step)
 *
 * Boxes carry data-step="<index>" so the manager can select the step that was clicked.
 */
sap.ui.define(["./lib/Text", "./lib/editor/ConditionForm", "./StepForm"], function (Text, ConditionForm, StepForm) {
	"use strict";

	var NODE_W = 270;
	var NODE_H = 56;
	var COND_H = 22;
	var GAP = 52;
	var TOP = 44; // room for the legend
	var START_W = 110;
	var START_H = 30;
	var PILL_DX = 40;
	var PILL_W = 240;
	var PILL_H = 46;
	var PILL_H_PLAY = 62;
	var PILL_GAP = 10;
	var LANE = 14;

	var COLOR = {
		line: "#5b738b",
		node: "#ffffff",
		border: "#b8c4d0",
		selected: "#0070f2",
		number: "#0070f2",
		cond: "#a35200",
		condBg: "#fff3d6",
		next: "#0a6ed1",
		goTo: "#d35400",
		goToBg: "#fff0e5",
		play: "#7c3aed",
		playBg: "#f3ecff",
		muted: "#556b82",
		text: "#1d2d3e"
	};

	function esc(s) {
		return String(s === undefined || s === null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
			.replace(/>/g, "&gt;").replace(/"/g, "&quot;");
	}

	function cut(s, iMax) {
		s = String(s === undefined || s === null ? "" : s).replace(/\s+/g, " ").trim();
		return s.length > iMax ? s.slice(0, iMax - 1) + "…" : s;
	}

	/** Index of a step by id or number (counted from 1), like the plugin; -1 when there is none. */
	function indexOf(aSteps, vStep) {
		var sKey = String(vStep);
		for (var i = 0; i < aSteps.length; i++) {
			if (aSteps[i] && aSteps[i].id !== undefined && String(aSteps[i].id) === sKey) {
				return i;
			}
		}
		var iNumber = /^\d+$/.test(sKey) ? Number(sKey) - 1 : -1;
		return iNumber >= 0 && iNumber < aSteps.length ? iNumber : -1;
	}

	function branchesOf(oStep) {
		var v = oStep && oStep.branches;
		if (!v) {
			return [];
		}
		return (Array.isArray(v) ? v : [v]).filter(function (o) {
			return o && typeof o === "object";
		});
	}

	function hasNext(oStep) {
		return oStep && oStep.next !== undefined && oStep.next !== null && oStep.next !== "";
	}

	function hasCondition(oStep) {
		var v = oStep && oStep.showIf;
		return v !== undefined && v !== null && !(Array.isArray(v) && !v.length);
	}

	/**
	 * Texts of the diagram (also used by the step list).
	 * @param {function(string, any[]): string} t i18n
	 * @param {object[]} aSteps the guide's steps (for "step 3")
	 */
	function Describer(t, aSteps) {
		this.t = t;
		this.steps = aSteps || [];
	}

	Describer.prototype.target = function (vTarget, sFallback) {
		return vTarget ? cut(StepForm.describeTarget(vTarget), 34) : sFallback || this.t("dg.anElement");
	};

	Describer.prototype.stepName = function (vStep) {
		var i = indexOf(this.steps, vStep);
		return i >= 0 ? this.t("dg.stepNo", [i + 1]) : this.t("dg.missingStep", [vStep]);
	};

	Describer.prototype.values = function (sValue, bNot, sWhat) {
		if (!String(sValue || "").trim()) {
			return this.t(bNot ? "dg.isEmpty" : "dg.hasValue", [sWhat]);
		}
		return this.t(bNot ? "dg.isNot" : "dg.is", [sWhat, sValue]);
	};

	/** Short text of a showIf condition, e.g. "step 2 is OR, TA". */
	Describer.prototype.condition = function (vCondition) {
		var f = ConditionForm.fromCondition(vCondition);
		switch (f.condKind) {
			case "always":
				return "";
			case "step":
				return this.values(f.condValue, f.condNot, this.stepName(f.condStep));
			case "field":
				return this.values(f.condValue, f.condNot, this.target(f.condTarget));
			case "element":
				return this.t("dg.onScreen", [this.target(f.condTarget)]);
			case "noElement":
				return this.t("dg.notOnScreen", [this.target(f.condTarget)]);
			case "error":
			case "noError":
				var s = f.condTarget ? this.t("dg.errorIn", [this.target(f.condTarget)]) : this.t("dg.error");
				if (f.condErrText) {
					s += " " + this.t("dg.errorText", [f.condErrText]);
				}
				return f.condKind === "noError" ? this.t("dg.noError", [s]) : s;
			case "route":
				return this.t("dg.route", [f.condRoute]);
			case "user":
				return this.t("dg.user", [f.condUsers]);
			default:
				return this.t("dg.custom");
		}
	};

	/** When a sub flow starts. */
	Describer.prototype.when = function (oWhen) {
		if (oWhen && !Array.isArray(oWhen) && typeof oWhen === "object" && oWhen.click !== undefined) {
			return this.t("dg.clicks", [this.target(oWhen.click)]);
		}
		if (oWhen && !Array.isArray(oWhen) && typeof oWhen === "object" && oWhen.element !== undefined && oWhen.not !== true
			&& Object.keys(oWhen).every(function (k) {
				return k === "element" || k === "wait";
			})) {
			return this.t("dg.appears", [this.target(oWhen.element)]);
		}
		return this.condition(oWhen) || this.t("dg.custom");
	};

	/** What a sub flow does: { kind: "play"|"goTo"|"none", text, then } */
	Describer.prototype.action = function (oBranch, fnGuideTitle) {
		if (oBranch.play) {
			var sThen = oBranch.then === "same" || oBranch.then === "end" ? oBranch.then : "next";
			return { kind: "play", text: this.t("dg.play", [fnGuideTitle ? fnGuideTitle(String(oBranch.play)) : oBranch.play]),
				then: this.t("dg.then." + sThen) };
		}
		if (oBranch.goTo !== undefined && oBranch.goTo !== null && oBranch.goTo !== "") {
			var i = indexOf(this.steps, oBranch.goTo);
			var oStep = this.steps[i];
			return { kind: "goTo", text: i >= 0 ? this.t("dg.goTo", [i + 1, Text.resolve(oStep.title) || ""])
				: this.t("dg.goToMissing", [oBranch.goTo]) };
		}
		return { kind: "none", text: this.t("dg.noAction") };
	};

	/** One line for the step list: "Sub flow: when ..., plays ...". */
	Describer.prototype.branchesLine = function (oStep, fnGuideTitle) {
		var that = this;
		return branchesOf(oStep).map(function (oBranch) {
			var oAction = that.action(oBranch, fnGuideTitle);
			return that.t("dg.branchLine", [that.when(oBranch.when), oAction.text]);
		}).join("; ");
	};

	Describer.prototype.nextLine = function (oStep) {
		if (!hasNext(oStep)) {
			return "";
		}
		return oStep.next === "end" ? this.t("dg.nextEnd") : this.t("dg.nextStep", [this.stepName(oStep.next)]);
	};

	/* ---------------------------------------------------------------------- */

	function marker(sId, sColor) {
		return "<marker id=\"" + sId + "\" viewBox=\"0 0 10 10\" refX=\"9\" refY=\"5\" markerWidth=\"7\" markerHeight=\"7\" orient=\"auto-start-reverse\">"
			+ "<path d=\"M0,0 L10,5 L0,10 z\" fill=\"" + sColor + "\"/></marker>";
	}

	function path(sD, sColor, sMarker, sDash, sClass) {
		return "<path class=\"" + (sClass || "gmDgEdge") + "\" d=\"" + sD + "\" fill=\"none\" stroke=\"" + sColor + "\" stroke-width=\"1.6\""
			+ (sDash ? " stroke-dasharray=\"" + sDash + "\"" : "") + (sMarker ? " marker-end=\"url(#" + sMarker + ")\"" : "") + "/>";
	}

	function text(x, y, s, sAttrs) {
		return "<text x=\"" + x + "\" y=\"" + y + "\" " + (sAttrs || "") + ">" + esc(s) + "</text>";
	}

	/**
	 * @param {object[]} aSteps the guide's steps
	 * @param {object} o
	 * @param {function(string, any[]): string} o.t i18n
	 * @param {number} [o.selected] index of the selected step
	 * @param {function(string): string} [o.guideTitle] title of another guide by id
	 * @param {function(object): string} [o.does] how a step goes on, one line
	 * @returns {string} SVG markup
	 */
	function render(aSteps, o) {
		aSteps = aSteps || [];
		var t = o.t;
		var oDescribe = new Describer(t, aSteps);
		var n = aSteps.length;

		// lanes: left side for "after this step" jumps, right side for "go to step" sub flows
		var iLeftLanes = 0;
		var iRightLanes = 0;
		var iMaxPills = 0;
		var bConditions = false;
		aSteps.forEach(function (oStep, i) {
			if (hasNext(oStep) && !(oStep.next !== "end" && indexOf(aSteps, oStep.next) === i + 1)) {
				iLeftLanes++;
			}
			var aBranches = branchesOf(oStep);
			iMaxPills = Math.max(iMaxPills, aBranches.length);
			aBranches.forEach(function (oBranch) {
				if (!oBranch.play && oBranch.goTo !== undefined && indexOf(aSteps, oBranch.goTo) >= 0) {
					iRightLanes++;
				}
			});
			bConditions = bConditions || hasCondition(oStep);
		});
		var x0 = 28 + (bConditions ? 16 : 0) + iLeftLanes * LANE + (iLeftLanes ? 14 : 0);
		var cx = x0 + NODE_W / 2;
		var xPill = x0 + NODE_W + PILL_DX;
		var xRightLane = xPill + PILL_W + 22;
		var iWidth = iMaxPills ? xRightLane + iRightLanes * LANE + 24 : x0 + NODE_W + 28;
		iWidth = Math.max(iWidth, 420);

		// positions
		var aBoxes = [];
		var y = TOP + START_H + GAP;
		aSteps.forEach(function (oStep, i) {
			var bCond = hasCondition(oStep);
			var h = NODE_H + (bCond ? COND_H : 0);
			var aBranches = branchesOf(oStep);
			var aPills = [];
			var yPill = y;
			aBranches.forEach(function (oBranch) {
				var oAction = oDescribe.action(oBranch, o.guideTitle);
				var hPill = oAction.kind === "play" ? PILL_H_PLAY : PILL_H;
				aPills.push({ branch: oBranch, action: oAction, y: yPill, h: hPill });
				yPill += hPill + PILL_GAP;
			});
			var hRow = Math.max(h, aPills.length ? yPill - PILL_GAP - y : 0);
			aBoxes.push({ i: i, x: x0, y: y, h: h, cond: bCond, pills: aPills, step: oStep });
			y += hRow + GAP;
		});
		var oEnd = { x: cx - START_W / 2, y: y, w: START_W, h: START_H };
		var iHeight = y + START_H + 20;

		function topOf(iTarget) {
			return iTarget < 0 || iTarget >= n ? oEnd.y : aBoxes[iTarget].y;
		}

		var aOut = [];
		var aEdges = [];
		var aFront = [];

		// legend
		var xL = 12;
		[["line", t("dg.legend.next"), ""], ["cond", t("dg.legend.cond"), "5 4"], ["next", t("dg.legend.jump"), ""],
			["goTo", t("dg.legend.goTo"), ""], ["play", t("dg.legend.play"), ""]].forEach(function (a) {
			if ((a[0] === "cond" && !bConditions) || (a[0] === "next" && !iLeftLanes) || (a[0] === "goTo" && !iRightLanes)
				|| (a[0] === "play" && !iMaxPills)) {
				return;
			}
			var sColor = COLOR[a[0]];
			aOut.push(path("M" + xL + ",16 H" + (xL + 26), sColor, "", a[2], "gmDgLegend"));
			aOut.push(text(xL + 32, 20, a[1], "class=\"gmDgLegendText\" font-size=\"11\" fill=\"" + COLOR.muted + "\""));
			xL += 40 + a[1].length * 6.1;
		});

		// start
		aOut.push("<g class=\"gmDgStart\"><rect x=\"" + (cx - START_W / 2) + "\" y=\"" + TOP + "\" width=\"" + START_W + "\" height=\"" + START_H
			+ "\" rx=\"15\" fill=\"#e8f2ff\" stroke=\"" + COLOR.next + "\"/>"
			+ text(cx, TOP + 20, t("dg.start"), "text-anchor=\"middle\" font-size=\"12\" font-weight=\"bold\" fill=\"" + COLOR.next + "\"") + "</g>");
		aEdges.push(path("M" + cx + "," + (TOP + START_H) + " V" + topOf(0), COLOR.line, "mLine"));

		var iLeft = 0;
		var iRight = 0;
		aBoxes.forEach(function (b) {
			var oStep = b.step;
			var i = b.i;
			var bottom = b.y + b.h;

			// default arrow, or "after this step"
			var iNext = -2;
			if (hasNext(oStep)) {
				iNext = oStep.next === "end" ? n : indexOf(aSteps, oStep.next);
			}
			if (iNext === -2 || iNext === i + 1) {
				aEdges.push(path("M" + cx + "," + bottom + " V" + topOf(i + 1), COLOR.line, "mLine"));
			} else if (iNext >= 0) {
				var xLane = x0 - 14 - (bConditions ? 16 : 0) - iLeft * LANE;
				iLeft++;
				var yTop = topOf(iNext) - 10;
				var xIn = iNext === n ? oEnd.x + 18 : x0 + 22;
				aEdges.push(path("M" + x0 + "," + (b.y + b.h / 2) + " H" + xLane + " V" + yTop + " H" + xIn + " V" + topOf(iNext),
					COLOR.next, "mNext", "", "gmDgEdge gmDgNext"));
			} else {
				// "after this step" names a step that is not there: say so under the box
				aFront.push(text(cx + 8, bottom + 16, t("dg.missingStep", [oStep.next]), "font-size=\"11\" fill=\"#bb0000\""));
			}

			// condition: dashed way around the step
			if (b.cond) {
				var yA = b.y - GAP / 2 + 4;
				var yB = bottom + GAP / 2 - 4;
				aEdges.push(path("M" + cx + "," + yA + " H" + (x0 - 16) + " V" + yB + " H" + (cx - 4), COLOR.cond, "mCond", "5 4",
					"gmDgEdge gmDgSkip"));
			}

			// sub flows
			b.pills.forEach(function (p, k) {
				var yFrom = b.y + 22;
				var yMid = p.y + p.h / 2;
				var sColor = p.action.kind === "play" ? COLOR.play : COLOR.goTo;
				aEdges.push(path("M" + (x0 + NODE_W) + "," + yFrom + " H" + (x0 + NODE_W + 22) + " V" + yMid + " H" + xPill, sColor,
					p.action.kind === "play" ? "mPlay" : "mGoTo", "", "gmDgEdge gmDgBranchLink"));
				var sBg = p.action.kind === "play" ? COLOR.playBg : COLOR.goToBg;
				var aPill = ["<g class=\"gmDgBranch\" data-step=\"" + i + "\" data-branch=\"" + k + "\" style=\"cursor:pointer\">",
					"<title>" + esc(JSON.stringify(p.branch)) + "</title>",
					"<rect x=\"" + xPill + "\" y=\"" + p.y + "\" width=\"" + PILL_W + "\" height=\"" + p.h + "\" rx=\"8\" fill=\"" + sBg
						+ "\" stroke=\"" + sColor + "\"/>",
					text(xPill + 10, p.y + 17, cut(t("dg.when", [oDescribe.when(p.branch.when)]), 37),
						"font-size=\"11.5\" fill=\"" + COLOR.text + "\""),
					text(xPill + 10, p.y + 35, cut(p.action.text, 33), "font-size=\"12\" font-weight=\"bold\" fill=\"" + sColor + "\"")];
				if (p.action.kind === "play") {
					aPill.push(text(xPill + 10, p.y + 52, cut(p.action.then, 37), "font-size=\"11\" fill=\"" + COLOR.muted + "\""));
				}
				aPill.push("</g>");
				aFront.push(aPill.join(""));
				if (p.action.kind === "goTo") {
					var iTo = indexOf(aSteps, p.branch.goTo);
					if (iTo >= 0) {
						var xR = xRightLane + iRight * LANE;
						iRight++;
						var yT = aBoxes[iTo].y - 10;
						aEdges.push(path("M" + (xPill + PILL_W) + "," + yMid + " H" + xR + " V" + yT + " H" + (x0 + NODE_W - 22) + " V" + aBoxes[iTo].y,
							COLOR.goTo, "mGoTo", "", "gmDgEdge gmDgGoTo"));
					}
				}
			});

			// the step box
			var bSel = i === o.selected;
			var aNode = ["<g class=\"gmDgNode" + (bSel ? " gmDgSelected" : "") + "\" data-step=\"" + i + "\" style=\"cursor:pointer\">",
				"<rect x=\"" + x0 + "\" y=\"" + b.y + "\" width=\"" + NODE_W + "\" height=\"" + b.h + "\" rx=\"8\" fill=\"" + COLOR.node
					+ "\" stroke=\"" + (bSel ? COLOR.selected : COLOR.border) + "\" stroke-width=\"" + (bSel ? 2.5 : 1.2) + "\"/>"];
			var yText = b.y;
			if (b.cond) {
				aNode.push("<path d=\"M" + x0 + "," + (b.y + COND_H) + " V" + (b.y + 8) + " Q" + x0 + "," + b.y + " " + (x0 + 8) + "," + b.y
					+ " H" + (x0 + NODE_W - 8) + " Q" + (x0 + NODE_W) + "," + b.y + " " + (x0 + NODE_W) + "," + (b.y + 8) + " V" + (b.y + COND_H)
					+ " z\" fill=\"" + COLOR.condBg + "\"/>");
				aNode.push(text(x0 + 10, b.y + 15, cut(t("dg.onlyIf", [oDescribe.condition(oStep.showIf)]), 41),
					"class=\"gmDgCond\" font-size=\"11.5\" font-weight=\"bold\" fill=\"" + COLOR.cond + "\""));
				yText += COND_H;
			}
			aNode.push("<circle cx=\"" + (x0 + 22) + "\" cy=\"" + (yText + NODE_H / 2) + "\" r=\"13\" fill=\"" + COLOR.number + "\"/>");
			aNode.push(text(x0 + 22, yText + NODE_H / 2 + 4.5, String(i + 1),
				"text-anchor=\"middle\" font-size=\"12\" font-weight=\"bold\" fill=\"#fff\""));
			aNode.push(text(x0 + 44, yText + 23, cut(Text.resolve(oStep.title) || t("flow.newStep"), 30),
				"class=\"gmDgTitle\" font-size=\"13\" font-weight=\"bold\" fill=\"" + COLOR.text + "\""));
			aNode.push(text(x0 + 44, yText + 41, cut(o.does ? o.does(oStep) : "", 38), "font-size=\"11.5\" fill=\"" + COLOR.muted + "\""));
			aNode.push("</g>");
			aFront.push(aNode.join(""));
		});

		iWidth = Math.max(iWidth, Math.ceil(xL));

		// end
		aOut.push("<g class=\"gmDgEnd\"><rect x=\"" + oEnd.x + "\" y=\"" + oEnd.y + "\" width=\"" + oEnd.w + "\" height=\"" + oEnd.h
			+ "\" rx=\"15\" fill=\"#eef1f4\" stroke=\"" + COLOR.line + "\"/>"
			+ text(cx, oEnd.y + 20, t("dg.end"), "text-anchor=\"middle\" font-size=\"12\" font-weight=\"bold\" fill=\"" + COLOR.line + "\"") + "</g>");

		return "<svg xmlns=\"http://www.w3.org/2000/svg\" class=\"gmDgSvg\" width=\"" + iWidth + "\" height=\"" + iHeight + "\" viewBox=\"0 0 "
			+ iWidth + " " + iHeight + "\" font-family=\"'72', '72full', Arial, Helvetica, sans-serif\">"
			+ "<defs>" + marker("mLine", COLOR.line) + marker("mNext", COLOR.next) + marker("mGoTo", COLOR.goTo) + marker("mPlay", COLOR.play)
			+ marker("mCond", COLOR.cond) + "</defs>"
			+ aOut.join("") + aEdges.join("") + aFront.join("") + "</svg>";
	}

	return {
		render: render,
		Describer: Describer,
		indexOf: indexOf,
		branchesOf: branchesOf
	};
});
