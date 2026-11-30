/**
 * Esc stops the guide wherever the user is: in the guide's popup, in the Fiori app, or inside
 * an embedded page such as SAP GUI for HTML (same-origin iframes, also new ones and pages that
 * load later). The key is caught on the window before the app sees it, so the same Esc does
 * not also close an app dialog or cancel the SAP GUI screen.
 */
sap.ui.define([], function () {
	"use strict";

	var FRAME_POLL_MS = 400;

	function isEscape(oEvent) {
		return (oEvent.key === "Escape" || oEvent.key === "Esc" || oEvent.keyCode === 27) && !oEvent.isComposing;
	}

	/** This window and all same-origin windows inside it. */
	function windowsIn(oWin, aOut) {
		aOut.push(oWin);
		var oFrames;
		try {
			oFrames = oWin.frames;
			for (var i = 0; i < oFrames.length; i++) {
				var oChild = oFrames[i];
				try {
					void oChild.document; // throws for other origins
				} catch (e) {
					continue;
				}
				windowsIn(oChild, aOut);
			}
		} catch (e) {
			// window gone
		}
		return aOut;
	}

	return {
		/**
		 * @param {function(): boolean} fnOnEscape called on Esc; true: the key was used (it is then
		 *        stopped, so the app does not handle it as well)
		 * @returns {function} stops watching
		 */
		watch: function (fnOnEscape) {
			var aWatched = [];
			var fnKey = function (oEvent) {
				if (isEscape(oEvent) && fnOnEscape()) {
					oEvent.preventDefault();
					oEvent.stopPropagation();
					oEvent.stopImmediatePropagation();
				}
			};
			// UI5 and SAP GUI may react on keyup too (e.g. closing a dialog): swallow that as well
			var bSwallowUp = false;
			var fnKeyDown = function (oEvent) {
				bSwallowUp = false;
				fnKey(oEvent);
				bSwallowUp = isEscape(oEvent) && oEvent.defaultPrevented;
			};
			var fnKeyUp = function (oEvent) {
				if (bSwallowUp && isEscape(oEvent)) {
					bSwallowUp = false;
					oEvent.preventDefault();
					oEvent.stopPropagation();
					oEvent.stopImmediatePropagation();
				}
			};
			function attach() {
				windowsIn(window, []).forEach(function (oWin) {
					if (aWatched.indexOf(oWin) < 0) {
						try {
							oWin.addEventListener("keydown", fnKeyDown, true);
							oWin.addEventListener("keyup", fnKeyUp, true);
							aWatched.push(oWin);
						} catch (e) {
							// window gone
						}
					}
				});
				// forget windows of pages that were replaced
				aWatched = aWatched.filter(function (oWin) {
					return !oWin.closed;
				});
			}
			attach();
			var iPoll = setInterval(attach, FRAME_POLL_MS);
			var bStopped = false;
			return function () {
				if (bStopped) {
					return;
				}
				bStopped = true;
				clearInterval(iPoll);
				aWatched.forEach(function (oWin) {
					try {
						oWin.removeEventListener("keydown", fnKeyDown, true);
						oWin.removeEventListener("keyup", fnKeyUp, true);
					} catch (e) {
						// window gone
					}
				});
				aWatched = [];
			};
		}
	};
});
