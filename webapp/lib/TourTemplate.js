/**
 * Tour templates: a tour with "template": true is never shown to users. Wherever a value
 * changes from one guide to the next (sales org, customer, material, a T-code, ...), the
 * author writes a key in double braces, e.g. {{customer}}, in a step value, title or text,
 * the tour title or the start page. "New guide from template" in the editor asks for a value
 * per key and makes a normal tour with the keys replaced.
 *
 * Template fields in the tour JSON:
 *   template        true
 *   templateFields  [{ key, label, default }]  optional label and example value per key
 */
sap.ui.define([], function () {
	"use strict";

	var KEY_PATTERN = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;
	// fields that are about the template itself and don't go into tours made from it
	var TEMPLATE_ONLY = ["template", "templateFields", "isDraft", "source", "url", "updatedAt", "updatedBy"];

	function isTemplate(oTour) {
		return !!(oTour && oTour.template === true);
	}

	/** Keys used in a string, in order of appearance. */
	function keysInString(s, aOut) {
		String(s).replace(KEY_PATTERN, function (sMatch, sKey) {
			if (aOut.indexOf(sKey) < 0) {
				aOut.push(sKey);
			}
			return sMatch;
		});
		return aOut;
	}

	function walk(v, fnString) {
		if (typeof v === "string") {
			return fnString(v);
		}
		if (Array.isArray(v)) {
			return v.map(function (x) {
				return walk(x, fnString);
			});
		}
		if (v && typeof v === "object") {
			var oOut = {};
			Object.keys(v).forEach(function (k) {
				oOut[k] = walk(v[k], fnString);
			});
			return oOut;
		}
		return v;
	}

	/** Every key the tour uses (titles, texts, values, start page, targets), in order. */
	function keysOf(oTour) {
		var aKeys = [];
		var oCopy = Object.assign({}, oTour);
		TEMPLATE_ONLY.concat(["$comment"]).forEach(function (k) {
			delete oCopy[k]; // a comment may explain keys without being one
		});
		walk(oCopy, function (s) {
			keysInString(s, aKeys);
			return s;
		});
		return aKeys;
	}

	/** "sales_org" -> "Sales org" */
	function labelOf(sKey) {
		var s = String(sKey).replace(/[_.-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim().toLowerCase();
		return s.charAt(0).toUpperCase() + s.slice(1);
	}

	/**
	 * The template's keys with label and example value: the keys used in the tour, with what
	 * templateFields says about them. Fields of keys no longer used are dropped.
	 */
	function fieldsOf(oTour) {
		var mKnown = {};
		((oTour && oTour.templateFields) || []).forEach(function (oField) {
			if (oField && oField.key) {
				mKnown[oField.key] = oField;
			}
		});
		return keysOf(oTour || {}).map(function (sKey) {
			var oField = mKnown[sKey] || {};
			return {
				key: sKey,
				label: oField.label || labelOf(sKey),
				"default": oField["default"] === undefined || oField["default"] === null ? "" : String(oField["default"])
			};
		});
	}

	/** Replaces {{key}} in every string; keys without a value are kept as they are. */
	function replaceKeys(v, mValues) {
		return walk(v, function (s) {
			return s.replace(KEY_PATTERN, function (sMatch, sKey) {
				return Object.prototype.hasOwnProperty.call(mValues, sKey) && mValues[sKey] !== undefined && mValues[sKey] !== null
					? String(mValues[sKey]) : sMatch;
			});
		});
	}

	/**
	 * A new tour made from the template: keys replaced by the values, template fields removed,
	 * version 1. The caller gives the new id and title.
	 */
	function fill(oTemplate, mValues) {
		var oTour = replaceKeys(oTemplate, mValues || {});
		TEMPLATE_ONLY.forEach(function (k) {
			delete oTour[k];
		});
		oTour.version = 1;
		oTour.fromTemplate = oTemplate.id;
		return oTour;
	}

	/** The example values of the template, for Preview. */
	function defaults(oTour) {
		var mValues = {};
		fieldsOf(oTour).forEach(function (oField) {
			if (oField["default"] !== "") {
				mValues[oField.key] = oField["default"];
			}
		});
		return mValues;
	}

	/** A key name made from a text, e.g. "Sales organization" -> "sales_organization". */
	function keyFrom(sText) {
		return String(sText || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30);
	}

	function hasKey(s) {
		KEY_PATTERN.lastIndex = 0;
		var b = KEY_PATTERN.test(String(s || ""));
		KEY_PATTERN.lastIndex = 0;
		return b;
	}

	return {
		isTemplate: isTemplate,
		keysOf: keysOf,
		fieldsOf: fieldsOf,
		labelOf: labelOf,
		replaceKeys: replaceKeys,
		fill: fill,
		defaults: defaults,
		keyFrom: keyFrom,
		hasKey: hasKey,
		placeholder: function (sKey) {
			return "{{" + sKey + "}}";
		}
	};
});
