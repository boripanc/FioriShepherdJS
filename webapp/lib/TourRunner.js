/**
 * Turns a tour definition (JSON) into a running ShepherdJS tour.
 *
 * Step fields:
 *   id             optional step id
 *   title, text    text or { lang: text }; "text" may contain simple HTML
 *   target         see TargetResolver; omit for a centered step
 *   position       "top" | "bottom" | "left" | "right" (+ "-start" / "-end"), "auto"; default "bottom"
 *   waitFor        ms to wait for the target to appear (default 5000)
 *   skipIfMissing  skip the step when the target is not on screen
 *   showIf         condition: the step is shown only when it holds, otherwise skipped, so one
 *                  tour can follow different paths (field value, value entered in an earlier
 *                  step, element on screen, URL route, user; see StepCondition)
 *   showIfWait     ms to wait for showIf to become true (default 1000)
 *   branches       sub flows started while the step is shown: by a click on an element or when a
 *                  condition starts to hold (e.g. a field / element has a value); they play another
 *                  guide and come back, or jump to a step of this guide (see StepBranch)
 *   next           id (or number) of the step that comes after this one, e.g. to join paths again;
 *                  "end": the guide ends after this step
 *   advanceOn      "click" (or another DOM event): go to the next step when the user does this on the target;
 *                  with expectValue: "enter" (default) or "input" (as soon as the value is right)
 *   expectValue    the user must type this into the target field, e.g. "VA01" (see InputCheck)
 *   expectHint     what to show instead of expectValue (useful for regular expressions)
 *   blockWrongValue false lets Enter through even when the typed value is wrong (default: blocked)
 *   tcode          "VA01": shortcut for a transaction code step in SAP GUI for HTML (command field,
 *                  ignores /n and /o, continues on Enter)
 *   fillValue      the tour types this into the target field for the user (UI5 input or SAP GUI field)
 *   pressEnter     after fillValue: the tour also presses Enter in the field and goes on
 *   autoClick      true: the tour clicks the target for the user (after fillValue, if any) and goes on
 *   clickFirst     with fillValue: true = the tour first clicks the target, then types the value
 *                  into the field that the click opens or focuses (ComboBox, date picker, value
 *                  help, table cell or SAP GUI field that switches to edit mode, a field in a
 *                  popover). Done anyway when the target has no editable field; false turns that off.
 *                  With autoClick the element is not clicked a second time; the tour just goes on.
 *   clickWait      "click, then type": ms the app gets after the click before typing (default 300)
 *   fillRows       the tour fills a list of values into the rows of a table, one row after the
 *                  other (target: a cell of the first row to fill), e.g. the items of a sales
 *                  order in SAP GUI for HTML: { rows: [["TG11", "10"], ...], columns: [2, 4] }
 *                  or just ["TG11", "TG12"]. With pressEnter: Enter after the last row, and the
 *                  tour goes on. See TableFill.
 *   typeKeys       true: type key by key (key events per character) instead of setting the value
 *   actionDelay    ms the step is shown before the tour fills / clicks, so the user can follow
 *                  (default 1500)
 *   showNext       keep the Next button although advanceOn is set
 *   autoNext       seconds: the tour goes on to the next step by itself after this long (the last
 *                  step: the tour ends). The Next button and the other ways on still work in
 *                  the meantime. Not used on steps where the guide clicks / presses Enter itself.
 *   followUser     false: on a Next step, only the Next button moves on. By default (true) a Next
 *                  step also moves on when the user does it directly in the app: clicks the
 *                  highlighted element, enters a value in the highlighted field (Enter / Tab /
 *                  leaving it), or does something that brings up the next step's element
 *                  (see FollowUser)
 *   canClickTarget false blocks clicks on the highlighted element (default true)
 *   classes        extra CSS classes for the step popup
 *   app            the app this step is shown in, for tours that move on to another app (see
 *                  AppMatch): "SalesOrder-manage", or { intent, appId, innerHash, hash }.
 *                  A step without it stays in the app of the step before (the first steps: the
 *                  tour's own intent / appId). When the user is somewhere else, the tour pauses
 *                  and goes on by itself once the user opens that app.
 *
 * Tour fields: steps (required), modal (default true: dims the rest of the screen),
 *   followUser (false turns "follow the user" off for all steps of the tour).
 *
 * Esc (anywhere: in the popup, in the app, in SAP GUI for HTML) and the popup's close button
 * stop the tour. When the tour ends (done, stopped, or paused for another app) everything it
 * set up is removed: listeners, timers, the dimmed overlay, the popup and the frame proxies.
 * While a tour is on the screen, <body> has the class "fioriGuideTourRunning" (the guide
 * editor hides itself then).
 */
sap.ui.define([
	"./ShepherdLoader",
	"./TargetResolver",
	"./Text",
	"./FrameProxy",
	"./InputCheck",
	"./AppMatch",
	"./StepAction",
	"./FollowUser",
	"./EscapeKey",
	"./StepCondition",
	"./StepBranch",
	"./TableFill"
], function (ShepherdLoader, TargetResolver, Text, FrameProxy, InputCheck, AppMatch, StepAction, FollowUser, EscapeKey, StepCondition, StepBranch, TableFill) {
	"use strict";

	var RUNNING_CLASS = "fioriGuideTourRunning"; // on <body> while a tour is on the screen
	var CLICKS_THROUGH_CLASS = "fioriGuideClicksThrough"; // the dimmed area lets clicks through (sub flow on a click)

	var CLICK_WAIT_MS = 300; // "click, then type": time the app gets to open the field after the click
	var FIELD_TIMEOUT_MS = 3000; // ... and how long the guide looks for that field
	var ACTION_DELAY_MS = 1500; // how long a step is shown before the tour fills / clicks for the user
	var RESUME_WAIT_MS = 10000; // a freshly opened app may need a while to render its controls

	function TourRunner(mSettings) {
		this._oBundle = mSettings.bundle;
		this._fnUserId = mSettings.getUserId || function () {
			return "";
		};
		this._oTour = null;
		this._oRun = null;
		this._iStarting = 0;
	}

	/**
	 * The app each step belongs to (see the "app" step field), as AppMatch descriptions.
	 * Steps before the first "app" belong to the tour's own apps (intent / appId, without
	 * innerHash, so that moving around inside the app keeps the tour going).
	 */
	TourRunner.stepApps = function (oDef) {
		var oCurrent = { intent: oDef.intent, appId: oDef.appId };
		return (oDef.steps || []).filter(Boolean).map(function (oStep) {
			if (oStep.app) {
				oCurrent = AppMatch.normalize(oStep.app);
			}
			return oCurrent;
		});
	};

	function sameApp(oA, oB) {
		return JSON.stringify(oA) === JSON.stringify(oB);
	}

	/**
	 * Where to go on with a paused tour in this app: the step it stopped at, or the step after it
	 * (the user opened the next app themselves). -1 when neither belongs to this app.
	 */
	TourRunner.resumeIndex = function (oDef, iIndex, oContext) {
		var aApps = TourRunner.stepApps(oDef);
		if (aApps[iIndex] && AppMatch.matches(aApps[iIndex], oContext, true)) {
			return iIndex;
		}
		if (aApps[iIndex + 1] && AppMatch.matches(aApps[iIndex + 1], oContext, true)) {
			return iIndex + 1;
		}
		return -1;
	};

	/** Removes whatever a tour may have left on the page (overlay, popups, frame proxies). */
	function removeLeftovers(Shepherd) {
		if (Shepherd && Shepherd.activeTour) {
			return; // another tour is running
		}
		document.querySelectorAll(".shepherd-modal-overlay-container, .shepherd-element, .fioriGuideFrameProxy")
			.forEach(function (oEl) {
				oEl.parentNode.removeChild(oEl);
			});
		document.querySelectorAll(".shepherd-target, .shepherd-enabled, .shepherd-target-click-disabled")
			.forEach(function (oEl) {
				oEl.classList.remove("shepherd-target", "shepherd-enabled", "shepherd-target-click-disabled");
			});
		document.body.classList.remove(RUNNING_CLASS, CLICKS_THROUGH_CLASS);
	}

	TourRunner.prototype.isActive = function () {
		return !!(this._oTour && this._oTour.isActive() && !(this._oRun && this._oRun.pausing));
	};

	/** Active, or about to start. */
	TourRunner.prototype.isBusy = function () {
		return this._iStarting > 0 || this.isActive();
	};

	/**
	 * Values the user had in the fields of the steps so far, by step id and by step number
	 * (counted from 1), for "showIf": { "step": ... } conditions.
	 */
	TourRunner.prototype.getValues = function () {
		return Object.assign({}, this._oRun && this._oRun.values);
	};

	TourRunner.prototype.cancel = function () {
		if (this._oTour && this._oTour.isActive()) {
			this._oTour.cancel();
		}
	};

	/**
	 * The user moved somewhere else (another app or screen). If the current step does not belong
	 * there, the tour pauses; whoever owns the tour resumes it later with start({startAt}).
	 * @param {object} oContext from AppContext.fromHash
	 */
	TourRunner.prototype.notifyContext = function (oContext) {
		var oRun = this._oRun;
		if (!this.isActive() || !oRun || oRun.waiting) {
			return; // a step that is still waiting for its element checks the app itself
		}
		var iIndex = this._oTour.steps.indexOf(this._oTour.getCurrentStep());
		if (iIndex >= 0 && !oRun.matches(iIndex, oContext)) {
			oRun.pause(iIndex, false, true);
		}
	};

	/**
	 * @param {object} oDef tour definition (catalog entry merged with its steps)
	 * @param {object} [mOptions]
	 * @param {function(boolean)} [mOptions.onFinish] the user finished (true) or closed (false) the tour
	 * @param {function(number, object)} [mOptions.onBranch] a step (index) started a sub flow that plays
	 *        another guide (the branch); the tour has ended, whoever owns it comes back to it later
	 * @param {function(number)} [mOptions.onStep] a step is about to be shown (index)
	 * @param {function(number, object, boolean)} [mOptions.onPause] the tour paused because the
	 *        step (index) belongs to another app (AppMatch description); true: the user pressed
	 *        Next, so it is fine to open that app for them
	 * @param {function(): object} [mOptions.getContext] where the user is now (AppContext)
	 * @param {number} [mOptions.startAt] index of the first step to show (resuming a tour)
	 * @param {object} [mOptions.values] field values of earlier steps (resuming a tour, see getValues)
	 * @returns {Promise<object>} the Shepherd tour once started
	 */
	TourRunner.prototype.start = function (oDef, mOptions) {
		var that = this;
		mOptions = mOptions || {};
		this._iStarting++;
		return ShepherdLoader.load().then(function (Shepherd) {
			that._iStarting--;
			that.cancel();

			var aSteps = (oDef.steps || []).filter(Boolean);
			if (!aSteps.length) {
				throw new Error("Tour " + oDef.id + " has no steps");
			}
			var iStartAt = Math.min(Math.max(mOptions.startAt || 0, 0), aSteps.length - 1);

			var oTour = new Shepherd.Tour({
				tourName: oDef.id,
				useModalOverlay: oDef.modal !== false,
				exitOnEsc: true,
				keyboardNavigation: true,
				defaultStepOptions: {
					classes: "fioriGuideStep",
					scrollTo: { behavior: "smooth", block: "center" },
					cancelIcon: { enabled: true, label: that._oBundle.getText("cancelTour") },
					modalOverlayOpeningPadding: 6,
					modalOverlayOpeningRadius: 8
				}
			});

			var aApps = TourRunner.stepApps(oDef);
			var oRun = {
				apps: aApps,
				steps: aSteps,
				followUser: oDef.followUser !== false,
				skipBefore: iStartAt, // steps before this are skipped (once) when resuming
				resumed: iStartAt > 0 || !!mOptions.resumed,
				lastShown: -1,
				values: Object.assign({}, mOptions.values),
				userId: that._fnUserId,
				waiting: false,
				pausing: false,
				navigateOnPause: false,
				matches: function (i, oContext) {
					return AppMatch.matches(aApps[i], oContext, true);
				},
				currentContext: function () {
					return mOptions.getContext ? mOptions.getContext() : null;
				},
				stepStarts: function (i) {
					if (mOptions.onStep) {
						mOptions.onStep(i);
					}
				},
				/** Index of a step by its id or number (counted from 1), or -1. */
				indexOf: function (vStep) {
					var sKey = String(vStep);
					var iById = aSteps.findIndex(function (oStep) {
						return oStep.id !== undefined && String(oStep.id) === sKey;
					});
					if (iById >= 0) {
						return iById;
					}
					var iNumber = /^\d+$/.test(sKey) ? Number(sKey) - 1 : -1;
					return iNumber >= 0 && iNumber < aSteps.length ? iNumber : -1;
				},
				/** A sub flow plays another guide: this tour ends here, its owner comes back to it. */
				branchOut: function (i, oBranch) {
					if (oRun.pausing || !mOptions.onBranch) {
						return;
					}
					oRun.pausing = true;
					try {
						mOptions.onBranch(i, oBranch);
					} catch (oError) {
						setTimeout(function () {
							throw oError;
						}, 0);
					}
					setTimeout(function () {
						if (oTour.isActive()) {
							oTour.cancel();
						}
					}, 0);
				},
				/** Ends the Shepherd tour but keeps it "in progress", to go on with start({startAt}). */
				pause: function (i, bNavigate, bNow) {
					if (oRun.pausing) {
						return;
					}
					oRun.pausing = true;
					if (mOptions.onPause) {
						try {
							mOptions.onPause(i, aApps[i], !!bNavigate);
						} catch (oError) {
							setTimeout(function () {
								throw oError;
							}, 0);
						}
					}
					var fnEnd = function () {
						if (oTour.isActive()) {
							oTour.cancel();
						}
					};
					if (bNow) {
						fnEnd();
					} else {
						setTimeout(fnEnd, 0); // not while Shepherd is in the middle of showing a step
					}
				}
			};

			aSteps.forEach(function (oStep, i) {
				oTour.addStep(that._buildStep(oTour, oStep, i, aSteps.length, oRun));
			});

			// Esc stops the tour wherever the focus is: Shepherd itself only sees Esc pressed inside
			// its popup, but the user is usually working in the app (or in SAP GUI) next to it.
			var fnStopEsc = EscapeKey.watch(function () {
				if (oTour.isActive() && !oRun.pausing) {
					oTour.cancel();
					return true;
				}
				return false;
			});
			oTour.on("inactive", function () {
				fnStopEsc();
				// Shepherd does not hide the current step when the tour ends, so its "hide" clean-up
				// (listeners, timers, proxies) runs from "destroy"; this catches anything left over
				removeLeftovers(Shepherd);
			});

			var bFinished = false;
			var fnFinish = function (bCompleted) {
				if (!bFinished && !oRun.pausing) {
					bFinished = true;
					if (mOptions.onFinish) {
						// an error here must not stop Shepherd from removing the overlay and popup
						try {
							mOptions.onFinish(bCompleted === true);
						} catch (oError) {
							setTimeout(function () {
								throw oError;
							}, 0);
						}
					}
				}
			};
			oTour.on("complete", function () {
				fnFinish(true);
			});
			oTour.on("cancel", function () {
				fnFinish(false);
			});

			that._oTour = oTour;
			that._oRun = oRun;
			document.body.classList.add(RUNNING_CLASS);
			oTour.start();
			return oTour;
		}, function (oError) {
			that._iStarting--;
			throw oError;
		});
	};

	/** Applies shortcuts: "tcode" steps default to the SAP GUI command field and Enter. */
	function normalizeStep(oStep) {
		if (!oStep.tcode) {
			return oStep;
		}
		var oOut = Object.assign({}, oStep);
		if (typeof oStep.tcode === "string" && oOut.expectValue === undefined) {
			oOut.expectValue = oStep.tcode;
		}
		oOut.tcode = true;
		if (!oOut.target) {
			oOut.target = { webgui: "okcode" };
		}
		if (!oOut.advanceOn) {
			oOut.advanceOn = "enter";
		}
		return oOut;
	}

	TourRunner.prototype._buildStep = function (oTour, oStepIn, iIndex, iCount, oRun) {
		var oBundle = this._oBundle;
		var oStep = normalizeStep(oStepIn);
		var bLast = iIndex === iCount - 1;
		var vTarget = oStep.target;
		var bExpect = oStep.expectValue !== undefined && oStep.expectValue !== null && oStep.expectValue !== "";
		var sAdvanceEvent = typeof oStep.advanceOn === "string" ? oStep.advanceOn
			: oStep.advanceOn && oStep.advanceOn.event;
		if (bExpect && sAdvanceEvent !== "input") {
			sAdvanceEvent = "enter"; // typed values are confirmed with Enter unless stated otherwise
		}
		// a list of values for the rows of a table (instead of one value)
		var oFillRows = vTarget ? TableFill.normalize(oStep.fillRows) : null;
		var bFill = vTarget && (!!oFillRows || (oStep.fillValue !== undefined && oStep.fillValue !== null));
		// the tour moves on by itself after clicking / pressing Enter for the user
		var bAuto = !!vTarget && (oStep.autoClick === true || (bFill && oStep.pressEnter === true));
		// a Next step also moves on when the user does it in the app (see FollowUser)
		var bFollow = oRun.followUser && oStep.followUser !== false && !sAdvanceEvent && !bAuto && !bFill
			&& oStep.canClickTarget !== false;
		// the step moves on by itself after this long (ms); 0 = it waits for the user
		var iAutoNextMs = !bAuto && Number(oStep.autoNext) > 0 ? Math.round(Number(oStep.autoNext) * 1000) : 0;
		var vNextTarget = null;
		if (bFollow && !bLast && sameApp(oRun.apps[iIndex], oRun.apps[iIndex + 1])) {
			vNextTarget = normalizeStep(oRun.steps[iIndex + 1]).target || null;
		}
		var sStepId = oStep.id ? String(oStep.id).replace(/[^\w-]/g, "_") : "step-" + (iIndex + 1);
		var oFound = null; // the real element (may be inside an iframe)
		var oProxy = null; // stand-in in the Launchpad page for elements inside an iframe
		var aCleanup = [];

		/** Removes the listeners, timers and proxy of this step. */
		function cleanUp() {
			aCleanup.splice(0).forEach(function (fn) {
				try {
					fn();
				} catch (e) {
					// the element's page is gone
				}
			});
			if (oProxy) {
				oProxy.destroy();
				oProxy = null;
			}
		}

		/** Shows another step of this tour (sub flow inside the guide, or "next"). */
		function jumpTo(vStep) {
			var iTarget = oRun.indexOf(vStep);
			if (iTarget < 0) {
				return false;
			}
			oRun.lastShown = -1; // a condition on the step it jumps to skips forward
			oRun.navigateOnPause = true;
			oTour.show(iTarget, true);
			oRun.navigateOnPause = false;
			return true;
		}

		function goOn(bFromButton) {
			if (oTour.isActive() && oTour.getCurrentStep() && oTour.getCurrentStep().id === sStepId) {
				if (oStep.next === "end") {
					oTour.complete(); // e.g. the main path ends before the steps of a sub flow
					return;
				}
				if (oStep.next !== undefined && oStep.next !== null && oStep.next !== "" && jumpTo(oStep.next)) {
					return;
				}
				if (bLast) {
					oTour.complete();
				} else {
					// Next may lead into another app: then it is fine to open that app for the user
					oRun.navigateOnPause = bFromButton === true;
					oTour.next();
					oRun.navigateOnPause = false;
				}
			}
		}

		function listen(oTarget, sEvent, fn) {
			oTarget.addEventListener(sEvent, fn, true);
			aCleanup.push(function () {
				oTarget.removeEventListener(sEvent, fn, true);
			});
		}

		/**
		 * Keeps what is in the step's field for later "showIf": { "step": ... } conditions. Read
		 * while the user types too, because Enter often replaces the screen before the step ends.
		 */
		function rememberValue(oInputIn) {
			var oInput = oInputIn || (oFound && oFound.isConnected !== false ? InputCheck.inputOf(oFound) : null);
			if (!oInput || oInput.isConnected === false) {
				return;
			}
			var sValue = InputCheck.valueOf(oInput);
			oRun.values[String(iIndex + 1)] = sValue;
			if (oStep.id) {
				oRun.values[String(oStep.id)] = sValue;
			}
		}

		function watchValue() {
			var oInput = oFound && InputCheck.inputOf(oFound);
			if (!oInput) {
				return;
			}
			var fnRemember = function () {
				rememberValue(oInput);
			};
			rememberValue(oInput);
			["input", "change", "keydown", "keyup", "blur"].forEach(function (sEvent) {
				listen(oInput, sEvent, fnRemember);
			});
			var iWatch = setInterval(fnRemember, 500); // values set by the app or the guide
			aCleanup.push(function () {
				clearInterval(iWatch);
			});
		}

		function watchBranches() {
			var aBranches = StepBranch.list(oStep.branches);
			if (!aBranches.length) {
				return;
			}
			// a click on an element outside the highlighted one must get through the dimmed area
			var bOutside = aBranches.some(function (oBranch) {
				return StepBranch.isClick(oBranch.when)
					&& JSON.stringify(oBranch.when.click) !== JSON.stringify(vTarget);
			});
			if (bOutside) {
				document.body.classList.add(CLICKS_THROUGH_CLASS);
				aCleanup.push(function () {
					document.body.classList.remove(CLICKS_THROUGH_CLASS);
				});
			}
			aCleanup.push(StepBranch.watch(aBranches, oEnv, function (oBranch) {
				if (!isCurrent()) {
					return;
				}
				if (oBranch.play) {
					oRun.branchOut(iIndex, oBranch);
				} else {
					jumpTo(oBranch.goTo);
				}
			}));
		}

		var aButtons = [];
		// going back into another app would only make the tour disappear
		if (iIndex > 0 && sameApp(oRun.apps[iIndex - 1], oRun.apps[iIndex])) {
			aButtons.push({
				text: oBundle.getText("btnBack"),
				classes: "fioriGuideBtn fioriGuideBtnSecondary",
				secondary: true,
				action: function () {
					oTour.back();
				}
			});
		}
		if ((!sAdvanceEvent && !bAuto) || oStep.showNext) {
			aButtons.push({
				text: oBundle.getText(bLast || oStep.next === "end" ? "btnDone" : "btnNext"),
				classes: "fioriGuideBtn fioriGuideBtnPrimary",
				action: function () {
					goOn(true);
				}
			});
		}

		function setupExpectedValue(oStepEl) {
			var oInput = InputCheck.inputOf(oFound);
			var sShown = InputCheck.display(oStep.expectValue, Text.resolve(oStep.expectHint));
			var oBox = document.createElement("div");
			oBox.className = "fioriGuideExpect";
			var oLabel = document.createElement("span");
			oLabel.className = "fioriGuideExpectLabel";
			oLabel.textContent = oBundle.getText(sAdvanceEvent === "enter" ? "typeThenEnter" : "typeThis");
			var oValue = document.createElement("code");
			oValue.className = "fioriGuideExpectValue";
			oValue.textContent = sShown;
			var oState = document.createElement("span");
			oState.className = "fioriGuideExpectState";
			oState.setAttribute("aria-live", "polite");
			oBox.appendChild(oLabel);
			oBox.appendChild(oValue);
			oBox.appendChild(oState);
			var oText = oStepEl && (oStepEl.querySelector(".shepherd-text") || oStepEl.querySelector(".shepherd-content"));
			if (oText) {
				oText.appendChild(oBox);
			}
			if (oInput && StepAction.isEditable(oInput)) {
				attach(true);
				return;
			}
			// "Click, then type": the field turns up (in place, in a popover / dialog) or becomes
			// editable only when the user clicks the element. Look for it after each click on it.
			if (!oFound) {
				return;
			}
			var aBefore = StepAction.snapshot(oFound);
			var iLook = 0;
			var fnLook = function () {
				if (oInput) {
					return;
				}
				var iTries = 0;
				clearInterval(iLook);
				iLook = setInterval(function () {
					var oField = StepAction.fieldAfterClick(oFound, aBefore);
					if (oField || ++iTries > 30) {
						clearInterval(iLook);
					}
					if (oField && !oInput) {
						oInput = oField;
						attach(false);
					}
				}, 100);
			};
			listen(oFound, "pointerdown", fnLook);
			listen(oFound, "focusin", fnLook);
			aCleanup.push(function () {
				clearInterval(iLook);
			});
			oLabel.textContent = oBundle.getText(sAdvanceEvent === "enter" ? "clickTypeThenEnter" : "clickTypeThis");

			function attach(bFocus) {
				rememberValue(oInput);
				oLabel.textContent = oBundle.getText(sAdvanceEvent === "enter" ? "typeThenEnter" : "typeThis");

				function isRight() {
					return InputCheck.matches(InputCheck.valueOf(oInput), oStep.expectValue, oStep.tcode);
				}
				function refresh(bShowError) {
					var bRight = isRight();
					oBox.classList.toggle("fioriGuideExpectOk", bRight);
					oBox.classList.toggle("fioriGuideExpectError", !bRight && !!bShowError);
					oState.textContent = bRight ? "\u2713" : bShowError ? oBundle.getText("typeWrong", [sShown]) : "";
				}
				var bDone = false;
				var bWasRight = false; // the right value was in the field (the app may empty it later)
				var sLast = InputCheck.valueOf(oInput);
				var fnChanged = function (oEvent) {
					var sNow = InputCheck.valueOf(oInput);
					if (oEvent && oEvent.type === "change" && sNow === sLast) {
						return; // e.g. Enter fires "change": keep the "wrong value" hint
					}
					sLast = sNow;
					rememberValue(oInput);
					refresh(false);
					if (String(sLast || "").trim()) {
						bWasRight = isRight();
					}
					if (sAdvanceEvent === "input" && isRight() && !bDone) {
						bDone = true;
						setTimeout(goOn, 400);
					}
				};
				listen(oInput, "input", fnChanged);
				listen(oInput, "change", fnChanged);
				// picking from a list (ComboBox, date picker, value help) sets the value without
				// an input event
				var iValueWatch = setInterval(function () {
					if (!bDone && InputCheck.valueOf(oInput) !== sLast) {
						fnChanged(null);
					}
				}, 300);
				aCleanup.push(function () {
					clearInterval(iValueWatch);
				});
				if (sAdvanceEvent === "enter") {
					// Listen on the window (capture) so this runs before the app's own key handling:
					// SAP GUI for HTML handles Enter itself and may stop the event before it reaches
					// the field.
					var oWin = oInput.ownerDocument.defaultView || window;
					listen(oWin, "keydown", function (oEvent) {
						if (oEvent.key !== "Enter" || bDone || !(oEvent.target === oInput || oInput.contains(oEvent.target))) {
							return;
						}
						if (isRight()) {
							bDone = true;
							refresh(false);
							// let the app (e.g. SAP GUI) process Enter and open the next screen first
							setTimeout(goOn, 300);
						} else if (oStep.blockWrongValue !== false) {
							oEvent.preventDefault();
							oEvent.stopPropagation();
							oEvent.stopImmediatePropagation();
							refresh(true);
							oBox.classList.remove("fioriGuideShake");
							void oBox.offsetWidth; // restart the animation
							oBox.classList.add("fioriGuideShake");
						}
					});

					// Safety net when the Enter key is not seen (e.g. the app starts the transaction from
					// a button, or reloads its page): the right value was in the field and then the
					// screen changed (field gone, page replaced, or title / fields changed).
					var fnScreen = function () {
						try {
							var oDoc = oInput.ownerDocument;
							return oInput.isConnected && oDoc.defaultView
								? oDoc.title + "|" + oDoc.querySelectorAll("input, textarea").length : "";
						} catch (e) {
							return ""; // the page is gone
						}
					};
					var sScreen = fnScreen();
					var iWatch = setInterval(function () {
						if (bDone) {
							return;
						}
						var sNow = fnScreen();
						if (sNow && sNow === sScreen) {
							// the GUI empties the field when it runs the transaction: keep what we saw
							var sValue = String(InputCheck.valueOf(oInput) || "").trim();
							if (sValue) {
								bWasRight = isRight();
							}
							return;
						}
						if (bWasRight) {
							bDone = true;
							goOn();
						} else {
							sScreen = sNow; // a different screen, but not because of the value we asked for
						}
					}, 250);
					aCleanup.push(function () {
						clearInterval(iWatch);
					});
				}
				refresh(false);
				if (!bFocus) {
					return; // the user clicked the field: it has the focus already
				}
				setTimeout(function () {
					try {
						oInput.focus({ preventScroll: true });
					} catch (e) {
						// element not focusable
					}
				}, 350);
			}
		}

		/** Moves on by itself after oStep.autoNext seconds and shows a countdown in the popup. */
		function setupAutoNext(oStepEl) {
			var iLeft = Math.ceil(iAutoNextMs / 1000);
			var oBox = document.createElement("div");
			oBox.className = "fioriGuideAutoNext";
			oBox.setAttribute("aria-live", "off");
			function render() {
				oBox.textContent = oBundle.getText(bLast ? "autoNextEnd" : "autoNextIn", [iLeft]);
			}
			render();
			var oText = oStepEl && (oStepEl.querySelector(".shepherd-text") || oStepEl.querySelector(".shepherd-content"));
			if (oText) {
				oText.appendChild(oBox);
			}
			var iTick = setInterval(function () {
				iLeft = Math.max(iLeft - 1, 0);
				render();
			}, 1000);
			var iTimer = setTimeout(function () {
				iTimer = 0;
				goOn();
			}, iAutoNextMs);
			aCleanup.push(function () {
				clearInterval(iTick);
				if (iTimer) {
					clearTimeout(iTimer);
				}
			});
		}

		/** Fills the field and / or clicks the target for the user, after a short pause. */
		function setupAction(oStepEl) {
			var oBox = document.createElement("div");
			oBox.className = "fioriGuideAuto";
			oBox.setAttribute("aria-live", "polite");
			oBox.textContent = oBundle.getText(bAuto ? "autoDoing" : "autoFilling");
			var oText = oStepEl && (oStepEl.querySelector(".shepherd-text") || oStepEl.querySelector(".shepherd-content"));
			if (oText) {
				oText.appendChild(oBox);
			}
			var oDom = oFound;
			var iDelay = typeof oStep.actionDelay === "number" ? Math.max(oStep.actionDelay, 0) : ACTION_DELAY_MS;
			var iTimer = setTimeout(function () {
				iTimer = 0;
				if (!oTour.isActive() || oTour.getCurrentStep() !== oTour.getById(sStepId)) {
					return;
				}
				if (oFillRows) {
					fillRows(oDom);
					return;
				}
				if (bFill && needsClickFirst(oDom)) {
					clickThenType(oDom);
					return;
				}
				if (bFill) {
					StepAction.fill(oDom, Text.resolve(oStep.fillValue));
				}
				if (bFill && oStep.pressEnter === true) {
					StepAction.pressEnter(oDom);
				}
				if (oStep.autoClick === true) {
					StepAction.click(oDom);
				}
				done();
			}, iDelay);

			function done() {
				oBox.classList.add("fioriGuideAutoDone");
				oBox.textContent = oBundle.getText("autoDone");
				if (bAuto) {
					// let the app react first (open a dialog, load the next screen)
					setTimeout(goOn, 400);
				}
			}

			/**
			 * Types the step's list into the table, row by row, then presses Enter / clicks
			 * like a single-value step. The popup counts the rows.
			 */
			function fillRows(oEl) {
				var fnActive = function () {
					return oTour.isActive() && oTour.getCurrentStep() === oTour.getById(sStepId);
				};
				var iTotal = oFillRows.rows.length;
				oBox.textContent = oBundle.getText("autoRows", [0, iTotal]);
				TableFill.run(oEl, oFillRows, {
					isActive: fnActive,
					typeKeys: oStep.typeKeys === true,
					clickWait: oStep.clickWait,
					onRow: function (iDone) {
						oBox.textContent = oBundle.getText("autoRows", [iDone, iTotal]);
					}
				}).then(function (oResult) {
					if (oResult.reason === "stopped" || !fnActive()) {
						return;
					}
					if (oResult.reason !== "done") {
						oBox.classList.add("fioriGuideAutoFailed");
						oBox.textContent = oBundle.getText(oResult.reason === "noTable" ? "autoRowsNoTable" : "autoRowsStopped",
							[oResult.filled, oResult.total]);
						if (bAuto) {
							setTimeout(goOn, 2500); // no Next button on this step: do not leave the user stuck
						}
						return; // the user can fill the rest and press Next
					}
					if (oStep.pressEnter === true) {
						StepAction.pressEnter(lastField() || oEl);
					}
					if (oStep.autoClick === true) {
						StepAction.click(oEl);
					}
					done();
					oBox.textContent = oBundle.getText("autoRowsDone", [oResult.filled]);
				});
			}

			/** The focused field (also inside the SAP GUI iframe): where the last row was typed. */
			function lastField() {
				var oActive = document.activeElement;
				while (oActive && /^(IFRAME|FRAME)$/.test(oActive.tagName)) {
					try {
						oActive = oActive.contentDocument && oActive.contentDocument.activeElement;
					} catch (e) {
						return null;
					}
				}
				return oActive && oActive !== document.body && /^(INPUT|TEXTAREA)$/.test(oActive.tagName) ? oActive : null;
			}

			/** "Click, then type": asked by the step, or the target has no field to type into yet. */
			function needsClickFirst(oEl) {
				if (oStep.clickFirst === true) {
					return true;
				}
				var oInput = InputCheck.inputOf(oEl);
				return oStep.clickFirst !== false && !(oInput && StepAction.isEditable(oInput));
			}

			/**
			 * Clicks the target, waits for the field the click opens or focuses (in place, in a
			 * popover or dialog), types the value there and then does the step's Enter / click.
			 */
			function clickThenType(oEl) {
				var aBefore = StepAction.snapshot(oEl);
				StepAction.click(oEl);
				var iStart = Date.now();
				var iWait = typeof oStep.clickWait === "number" ? Math.max(oStep.clickWait, 0) : CLICK_WAIT_MS;
				(function poll() {
					if (!oTour.isActive() || oTour.getCurrentStep() !== oTour.getById(sStepId)) {
						return;
					}
					// give the app a moment to open its editor before looking for the field
					var oField = Date.now() - iStart >= Math.min(iWait, 150) ? StepAction.fieldAfterClick(oEl, aBefore) : null;
					if (!oField && Date.now() - iStart < iWait + FIELD_TIMEOUT_MS) {
						iTimer = setTimeout(poll, 100);
						return;
					}
					iTimer = 0;
					if (!oField) {
						oBox.classList.add("fioriGuideAutoFailed");
						oBox.textContent = oBundle.getText("autoNoField");
						if (bAuto) {
							setTimeout(goOn, 2500); // this step has no Next button: do not leave the user stuck
						}
						return; // the user can still type it and press Next
					}
					var sValue = Text.resolve(oStep.fillValue);
					if (!StepAction.isUi5Field(oField) || oStep.typeKeys === true) {
						StepAction.typeKeys(oField, sValue);
					}
					StepAction.fill(oField, sValue);
					if (oStep.pressEnter === true) {
						StepAction.pressEnter(oField);
					}
					// autoClick: the element was clicked already (first); the step just goes on
					done();
				})();
			}
			aCleanup.push(function () {
				if (iTimer) {
					clearTimeout(iTimer);
				}
			});
		}

		var oOptions = {
			id: sStepId,
			title: Text.resolve(oStep.title),
			text: Text.resolve(oStep.text),
			buttons: aButtons,
			canClickTarget: oStep.canClickTarget !== false,
			when: {
				show: function () {
					oRun.lastShown = iIndex;
					oRun.resumed = false;
					watchValue();
					watchBranches();
					var oStepEl = this.getElement();
					var oFooter = oStepEl && oStepEl.querySelector(".shepherd-footer");
					if (oFooter && iCount > 1) {
						var oProgress = document.createElement("span");
						oProgress.className = "fioriGuideProgress";
						oProgress.textContent = oBundle.getText("stepProgress", [iIndex + 1, iCount]);
						oFooter.insertBefore(oProgress, oFooter.firstChild);
					}
					if (bExpect && oFound) {
						setupExpectedValue(oStepEl);
					} else if (!bAuto && sAdvanceEvent && sAdvanceEvent !== "enter" && sAdvanceEvent !== "input" && oFound) {
						var bFired = false;
						listen(oFound, sAdvanceEvent, function () {
							if (!bFired) {
								bFired = true;
								// let the app react to the click first (e.g. open a dialog)
								setTimeout(goOn, 50);
							}
						});
					}
					if (bFollow && (oFound || vNextTarget)) {
						aCleanup.push(FollowUser.follow({
							element: oFound,
							target: oFound ? vTarget : null,
							nextTarget: vNextTarget,
							onDone: goOn
						}));
					}
					if (iAutoNextMs) {
						setupAutoNext(oStepEl);
					}
					if ((bFill || bAuto) && oFound) {
						setupAction(oStepEl);
					} else if (bAuto) {
						setTimeout(goOn, 0); // nothing to click on: do not leave the user without a button
					}
				},
				hide: function () {
					rememberValue();
					cleanUp();
				},
				// the tour ended (Esc, close button, done): Shepherd destroys the steps without hiding them
				destroy: cleanUp
			}
		};

		if (oStep.classes) {
			oOptions.classes = "fioriGuideStep " + oStep.classes;
		}

		/**
		 * false (and the tour pauses) when the user is not in this step's app. Going back into
		 * another app (keyboard arrows) shows the step the user came from again instead.
		 */
		function checkApp() {
			var oContext = oRun.currentContext();
			if (!oContext || oRun.matches(iIndex, oContext)) {
				return true;
			}
			if (oRun.lastShown > iIndex && oRun.matches(oRun.lastShown, oContext)) {
				var iBack = oRun.lastShown;
				setTimeout(function () {
					oTour.show(iBack);
				}, 0);
			} else {
				// Next into another app, or a tour started elsewhere (editor preview): open that app
				oRun.pause(iIndex, oRun.navigateOnPause || (oRun.lastShown < 0 && !oRun.resumed));
			}
			return false;
		}
		function never() {
			return new Promise(function () {}); // this step is not shown now
		}

		function isCurrent() {
			return oTour.isActive() && !oRun.pausing && oTour.getCurrentStep() === oTour.getById(sStepId);
		}

		/** The step's condition does not hold: go on to the step after it (or back, when going back). */
		function skip() {
			var bBack = oRun.lastShown > iIndex && iIndex > 0;
			setTimeout(function () {
				if (!isCurrent()) {
					return;
				}
				if (bBack) {
					oTour.show(iIndex - 1, false);
				} else if (bLast) {
					oTour.complete();
				} else {
					oTour.show(iIndex + 1, true);
				}
			}, 0);
			return never();
		}

		var oEnv = {
			values: oRun.values,
			userId: oRun.userId,
			hash: function () {
				return window.location.hash;
			}
		};
		var bCondition = StepCondition.has(oStep.showIf);
		var bScreenCondition = bCondition && StepCondition.usesScreen(oStep.showIf);

		function showTarget() {
			oRun.stepStarts(iIndex);
			if (!vTarget) {
				return Promise.resolve();
			}
			var iWait = oStep.waitFor;
			if (oRun.resumed) {
				iWait = Math.max(iWait === undefined ? 5000 : iWait, RESUME_WAIT_MS);
			}
			oRun.waiting = true;
			return TargetResolver.waitFor(vTarget, iWait).then(function (oDom) {
				oRun.waiting = false;
				// the user may have moved on to another app in the meantime
				if (!isCurrent() || !checkApp()) {
					return never();
				}
				oFound = oDom;
				if (oProxy) {
					oProxy.destroy();
					oProxy = null;
				}
			});
		}

		oOptions.beforeShowPromise = function () {
			// conditions that don't look at the screen (earlier values, route, user) are checked
			// first, so a step of another app that is skipped anyway doesn't open that app
			if (bCondition && !bScreenCondition && !StepCondition.check(oStep.showIf, oEnv)) {
				return skip();
			}
			if (!checkApp()) {
				return never();
			}
			if (!bScreenCondition) {
				return showTarget();
			}
			oRun.waiting = true;
			var iWait = StepCondition.waitOf(oStep.showIf, oStep.showIfWait);
			return StepCondition.waitFor(oStep.showIf, oEnv, iWait, function () {
				return !isCurrent();
			}).then(function (bOk) {
				oRun.waiting = false;
				if (!isCurrent() || !checkApp()) {
					return never();
				}
				return bOk ? showTarget() : skip();
			});
		};

		// when resuming, the steps the user has already seen are skipped (once)
		oOptions.showOn = function () {
			if (iIndex < oRun.skipBefore) {
				return false;
			}
			if (iIndex === oRun.skipBefore) {
				oRun.skipBefore = 0;
			}
			return !(vTarget && oStep.skipIfMissing && !TargetResolver.resolve(vTarget));
		};

		if (vTarget) {
			oOptions.attachTo = {
				element: function () {
					var oDom = oFound || TargetResolver.resolve(vTarget);
					if (FrameProxy.isInFrame(oDom)) {
						if (!oProxy) {
							oProxy = new FrameProxy(oDom);
						}
						return oProxy.getElement();
					}
					return oDom;
				},
				on: oStep.position || "bottom"
			};
		}

		return oOptions;
	};

	return TourRunner;
});
