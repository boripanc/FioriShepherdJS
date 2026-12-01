/**
 * Things a step can do for the user: fill a value into the highlighted field and click the
 * highlighted element, or both in the other order ("click, then type") for fields that only take
 * input after a click. Works for UI5 controls (through the control, so that the app sees the
 * change: model binding, change / liveChange handlers) and for plain HTML fields such as the
 * fields of a SAP GUI for HTML screen in an iframe (through DOM events).
 */
sap.ui.define(["./InputCheck"], function (InputCheck) {
	"use strict";

	/** The UI5 control the element belongs to (in the Launchpad window only), or null. */
	function controlOf(oDom) {
		var oWin = oDom && oDom.ownerDocument && oDom.ownerDocument.defaultView;
		if (!oWin || !oWin.sap || !oWin.sap.ui) {
			return null;
		}
		try {
			var Element = oWin.sap.ui.require("sap/ui/core/Element");
			if (Element && Element.closestTo) {
				return Element.closestTo(oDom) || null;
			}
			var jQuery = oWin.jQuery || oWin.sap.ui.require("sap/ui/thirdparty/jquery");
			return jQuery ? jQuery(oDom).control(0) || null : null;
		} catch (e) {
			return null;
		}
	}

	/** Sets the DOM value so that frameworks which wrap the "value" property still see it. */
	function setDomValue(oInput, sValue) {
		if (oInput.isContentEditable && oInput.value === undefined) {
			oInput.textContent = sValue;
			return;
		}
		var oProto = Object.getPrototypeOf(oInput);
		var oDesc = oProto && Object.getOwnPropertyDescriptor(oProto, "value");
		if (oDesc && oDesc.set) {
			oDesc.set.call(oInput, sValue);
		} else {
			oInput.value = sValue;
		}
	}

	function fire(oTarget, sType, mInit, sClass) {
		var oWin = oTarget.ownerDocument.defaultView || window;
		var C = oWin[sClass || "Event"] || oWin.Event;
		var oEvent = new C(sType, Object.assign({ bubbles: true, cancelable: true, composed: true }, mInit));
		if (mInit && mInit.keyCode) {
			// browsers ignore keyCode / which in the constructor, but UI5 and SAP GUI read them
			Object.defineProperty(oEvent, "keyCode", { value: mInit.keyCode });
			Object.defineProperty(oEvent, "which", { value: mInit.keyCode });
		}
		oTarget.dispatchEvent(oEvent);
	}

	function isVisible(oEl) {
		return !!oEl && oEl.isConnected && oEl.getClientRects().length > 0
			&& (oEl.ownerDocument.defaultView || window).getComputedStyle(oEl).visibility !== "hidden";
	}

	/** A field the user can type into (not read-only or disabled). */
	function isEditable(oEl) {
		if (!oEl) {
			return false;
		}
		if (oEl.isContentEditable) {
			return true;
		}
		return /^(INPUT|TEXTAREA)$/.test(oEl.tagName) && !oEl.readOnly && !oEl.disabled
			&& !/^(hidden|button|submit|checkbox|radio|file|image|reset)$/i.test(oEl.type || "");
	}

	/** The focused element of oDoc, also inside same-origin iframes. */
	function activeIn(oDoc) {
		var oActive = oDoc && oDoc.activeElement;
		while (oActive && /^(IFRAME|FRAME)$/.test(oActive.tagName)) {
			try {
				oActive = oActive.contentDocument && oActive.contentDocument.activeElement;
			} catch (e) {
				return null;
			}
		}
		return oActive;
	}

	function inputsOf(oDoc) {
		return Array.prototype.slice.call(oDoc.querySelectorAll("input, textarea, [contenteditable=true]"));
	}

	/**
	 * Chooses the item of a list-like UI5 control (ComboBox, Select, MultiComboBox) whose key or
	 * text matches sValue (exact, ignoring case; then "starts with").
	 */
	function findItem(oControl, sValue) {
		var aItems = typeof oControl.getItems === "function" ? oControl.getItems() : [];
		var sWanted = sValue.trim().toUpperCase();
		function key(oItem) {
			return String(oItem.getKey ? oItem.getKey() : "").toUpperCase();
		}
		function text(oItem) {
			return String(oItem.getText ? oItem.getText() : "").toUpperCase();
		}
		return aItems.filter(function (o) {
			return key(o) === sWanted || text(o) === sWanted;
		})[0] || aItems.filter(function (o) {
			return sWanted && text(o).indexOf(sWanted) === 0;
		})[0] || null;
	}

	function isA(oControl, sType) {
		return typeof oControl.isA === "function" && oControl.isA(sType);
	}

	/**
	 * Controls that need more than setValue: picks the list item, makes the token, starts the
	 * search, ... Returns true when the control was handled.
	 */
	function fillSpecial(oControl, oInput, sValue) {
		var oItem;
		if (isA(oControl, "sap.m.MultiComboBox")) {
			var aParts = sValue.split(/\s*[,;]\s*/).filter(Boolean);
			var aAdded = [];
			aParts.forEach(function (sPart) {
				var oFound = findItem(oControl, sPart);
				if (oFound) {
					oControl.addSelectedItem(oFound);
					aAdded.push(oFound);
				}
			});
			if (!aAdded.length) {
				return false;
			}
			if (oControl.fireSelectionChange) {
				aAdded.forEach(function (o) {
					oControl.fireSelectionChange({ changedItem: o, selected: true });
				});
			}
			if (oControl.fireSelectionFinish) {
				oControl.fireSelectionFinish({ selectedItems: oControl.getSelectedItems() });
			}
			return true;
		}
		if (isA(oControl, "sap.m.ComboBox") || isA(oControl, "sap.m.Select")) {
			oItem = findItem(oControl, sValue);
			if (!oItem) {
				return false; // free text in a ComboBox: the plain setValue path below
			}
			oControl.setSelectedItem(oItem);
			if (isA(oControl, "sap.m.ComboBox") && oControl.setValue) {
				oControl.setValue(oItem.getText());
			}
			if (oControl.fireSelectionChange) {
				oControl.fireSelectionChange({ selectedItem: oItem });
			}
			if (oControl.fireChange) {
				oControl.fireChange(isA(oControl, "sap.m.Select") ? { selectedItem: oItem }
					: { value: oItem.getText(), newValue: oItem.getText(), itemPressed: true });
			}
			return true;
		}
		if (isA(oControl, "sap.m.MultiInput")) {
			// type the text and confirm it with Enter: the app's validators turn it into tokens
			oControl.setValue(sValue);
			setDomValue(oInput, sValue);
			fire(oInput, "input", { inputType: "insertText", data: sValue }, "InputEvent");
			if (oControl.fireLiveChange) {
				oControl.fireLiveChange({ value: sValue, newValue: sValue });
			}
			pressKeys(oInput, "Enter", 13);
			if (oControl.getValue() && oControl.fireChange) {
				oControl.fireChange({ value: sValue, newValue: sValue });
			}
			return true;
		}
		if (isA(oControl, "sap.m.SearchField")) {
			oControl.setValue(sValue);
			setDomValue(oInput, sValue);
			if (oControl.fireLiveChange) {
				oControl.fireLiveChange({ newValue: sValue });
			}
			fire(oInput, "input");
			return true; // the search itself runs on Enter (pressEnter) like for the user
		}
		if (isA(oControl, "sap.m.StepInput")) {
			var fNumber = Number(sValue.replace(",", "."));
			if (isNaN(fNumber)) {
				return false;
			}
			oControl.setValue(fNumber);
			if (oControl.fireChange) {
				oControl.fireChange({ value: fNumber });
			}
			return true;
		}
		if (isA(oControl, "sap.m.DatePicker") || isA(oControl, "sap.m.TimePicker")) {
			oControl.setValue(sValue);
			setDomValue(oInput, sValue);
			var bValid = typeof oControl.isValidValue === "function" ? oControl.isValidValue() : true;
			if (oControl.fireChange) {
				oControl.fireChange({ value: sValue, newValue: sValue, valid: bValid });
			}
			fire(oInput, "input");
			return true;
		}
		return false;
	}

	function pressKeys(oInput, sKey, iCode) {
		var mKey = { key: sKey, code: sKey, keyCode: iCode, which: iCode };
		fire(oInput, "keydown", mKey, "KeyboardEvent");
		fire(oInput, "keypress", mKey, "KeyboardEvent");
		fire(oInput, "keyup", mKey, "KeyboardEvent");
	}

	return {
		isEditable: isEditable,

		/** True when oInput belongs to a UI5 control that takes a value (fill goes through it). */
		isUi5Field: function (oInput) {
			var oControl = controlOf(oInput);
			return !!oControl && typeof oControl.setValue === "function";
		},

		/**
		 * The editable fields on oDom's page (and in the same-origin iframe it is in) before a
		 * click, so that fieldAfterClick can tell which one the click opened.
		 */
		snapshot: function (oDom) {
			var oDoc = oDom && oDom.ownerDocument;
			return oDoc ? inputsOf(oDoc).filter(isVisible) : [];
		},

		/**
		 * After clicking oDom: the field to type into. In this order: the field that has the focus
		 * now, the field inside oDom, a field that appeared after the click (an in-place editor, a
		 * popover, a value-help dialog). Null when there is none (yet).
		 */
		fieldAfterClick: function (oDom, aBefore) {
			if (!oDom || !oDom.ownerDocument) {
				return null;
			}
			var oDoc = oDom.ownerDocument;
			var oActive = activeIn(oDoc);
			if (oActive && isEditable(oActive) && isVisible(oActive)) {
				return oActive;
			}
			var oInside = oDom.isConnected ? InputCheck.inputOf(oDom) : null;
			if (oInside && isEditable(oInside) && isVisible(oInside)) {
				return oInside;
			}
			var aNew = inputsOf(oDoc).filter(function (oEl) {
				return isEditable(oEl) && isVisible(oEl) && (aBefore || []).indexOf(oEl) < 0;
			});
			return aNew[0] || null;
		},

		/**
		 * Types sValue key by key, the way a keyboard does (keydown, beforeinput, input, keyup
		 * for each character). For fields that only react to real typing, e.g. SAP GUI for HTML
		 * fields that switch to edit mode on the first key, or inputs that show suggestions.
		 */
		typeKeys: function (oInput, sValue) {
			sValue = sValue === undefined || sValue === null ? "" : String(sValue);
			if (!oInput) {
				return false;
			}
			try {
				oInput.focus({ preventScroll: true });
			} catch (e) {
				// not focusable
			}
			setDomValue(oInput, "");
			fire(oInput, "input", { inputType: "deleteContentBackward" }, "InputEvent");
			var sSoFar = "";
			Array.prototype.forEach.call(sValue, function (sChar) {
				var iCode = sChar.toUpperCase().charCodeAt(0);
				var mKey = { key: sChar, code: /[a-z]/i.test(sChar) ? "Key" + sChar.toUpperCase() : "", keyCode: iCode, which: iCode };
				fire(oInput, "keydown", mKey, "KeyboardEvent");
				fire(oInput, "keypress", mKey, "KeyboardEvent");
				fire(oInput, "beforeinput", { inputType: "insertText", data: sChar }, "InputEvent");
				sSoFar += sChar;
				setDomValue(oInput, sSoFar);
				fire(oInput, "input", { inputType: "insertText", data: sChar }, "InputEvent");
				fire(oInput, "keyup", mKey, "KeyboardEvent");
			});
			return true;
		},

		/**
		 * Puts sValue into the field inside oDom.
		 * @returns {boolean} false when there is no field to fill
		 */
		fill: function (oDom, sValue) {
			sValue = sValue === undefined || sValue === null ? "" : String(sValue);
			var oInput = InputCheck.inputOf(oDom);
			if (!oInput) {
				return false;
			}
			try {
				oInput.focus({ preventScroll: true });
			} catch (e) {
				// not focusable
			}
			var oControl = controlOf(oInput);
			if (oControl && fillSpecial(oControl, oInput, sValue)) {
				return true;
			}
			if (oControl && typeof oControl.setValue === "function") {
				// through the control: updates its binding and tells the app (liveChange, change)
				oControl.setValue(sValue);
				setDomValue(oInput, sValue); // some controls only render the value later
				if (typeof oControl.fireLiveChange === "function") {
					oControl.fireLiveChange({ value: sValue, newValue: sValue });
				}
				if (typeof oControl.fireChange === "function") {
					oControl.fireChange({ value: sValue, newValue: sValue });
				}
				fire(oInput, "input");
				return true;
			}
			// plain HTML (SAP GUI for HTML and others): what a browser does when the user types
			setDomValue(oInput, sValue);
			fire(oInput, "input", { inputType: "insertText", data: sValue }, "InputEvent");
			fire(oInput, "change");
			return true;
		},

		/** Clicks oDom the way a mouse does (pointer, mouse and click events). */
		click: function (oDom) {
			if (!oDom || !oDom.isConnected) {
				return false;
			}
			var oRect = oDom.getBoundingClientRect();
			var mPos = {
				clientX: oRect.left + oRect.width / 2,
				clientY: oRect.top + oRect.height / 2,
				button: 0,
				view: oDom.ownerDocument.defaultView
			};
			// the innermost element at the centre gets the events, as with a real click
			var oAt = oDom.ownerDocument.elementFromPoint(mPos.clientX, mPos.clientY);
			var oTarget = oAt && oDom.contains(oAt) ? oAt : oDom;
			var mDown = Object.assign({ buttons: 1, pointerId: 1, pointerType: "mouse", isPrimary: true }, mPos);
			var mUp = Object.assign({ buttons: 0, pointerId: 1, pointerType: "mouse", isPrimary: true }, mPos);
			fire(oTarget, "pointerdown", mDown, "PointerEvent");
			fire(oTarget, "mousedown", mDown, "MouseEvent");
			try {
				oTarget.focus({ preventScroll: true });
			} catch (e) {
				// not focusable
			}
			fire(oTarget, "pointerup", mUp, "PointerEvent");
			fire(oTarget, "mouseup", mUp, "MouseEvent");
			fire(oTarget, "click", Object.assign({ detail: 1 }, mUp), "MouseEvent");
			return true;
		},

		/** Presses Enter in the field inside oDom (keydown, keypress, keyup). */
		pressEnter: function (oDom) {
			var oInput = InputCheck.inputOf(oDom) || oDom;
			if (!oInput) {
				return false;
			}
			pressKeys(oInput, "Enter", 13);
			return true;
		}
	};
});
