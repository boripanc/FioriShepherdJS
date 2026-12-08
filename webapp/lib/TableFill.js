/**
 * "Fill table rows" steps: the guide types a list of values into the rows of a table, one row
 * after the other, e.g. the items (material, quantity) of a sales order in SAP GUI for HTML.
 *
 * The step's target is one cell of the table (any row; the guide starts in that row). Step field:
 *
 *   fillRows: {
 *     rows: [["TG11", "10"], ["TG12", "5"]],   one entry per table row; a plain string is one column.
 *                                              Also "TG11;10\nTG12;5" (lines, columns split by
 *                                              Tab or ";", as pasted from Excel)
 *     columns: [2, 4],                         optional: the table columns the values go into (in
 *                                              order). Default: the column of the target cell.
 *     startRow: 1,                             optional: first row (default: the row of the target)
 *     skipFilled: true,                        rows that already have a value in the first column
 *                                              are skipped (default true), so the guide adds rows
 *                                              below the ones that are there
 *     pageDown: "P+",                          when the visible rows are full: "P+" (default) types
 *                                              this into the SAP GUI command field + Enter (page
 *                                              down in a table control), a target to click (a
 *                                              scroll button), "key" (Page Down key) or false (stop)
 *     rowDelay: 200                            ms between two rows, so the user can follow
 *   }
 *   Short forms: fillRows: ["TG11", "TG12"] or fillRows: "TG11\nTG12".
 *
 * Two kinds of tables are found:
 *   - cells whose id holds the cell index, like SAP GUI for HTML table controls:
 *     "M0:46:2:3B256:2:2[1,2]_c" is row 1, column 2. Other cells are found by changing the index;
 *     no CSS selector (and no escaping of ":", "[", ",") is involved. In SAP GUI the row number
 *     counts the visible rows, so it starts again at 1 after scrolling: because of that the guide
 *     looks for the next empty row again after each page.
 *   - any other HTML table or grid (sap.m.Table, sap.ui.table.Table, plain <table>): the rows
 *     after the target's row, the cell at the same position. "columns" count cells from 1.
 */
sap.ui.define(["./TargetResolver", "./StepAction", "./InputCheck"], function (TargetResolver, StepAction, InputCheck) {
	"use strict";

	var ID_INDEX = /^(.*)\[(\d+),(\d+)\]([^\[\]]*)$/;
	var MAX_PAGES = 30;
	var MAX_SKIPPED = 500;
	var PAGE_TIMEOUT_MS = 8000;
	var FIELD_TIMEOUT_MS = 2000;

	function isVisible(oEl) {
		return !!oEl && oEl.isConnected && !!oEl.ownerDocument.defaultView && oEl.getClientRects().length > 0;
	}

	function splitLine(sLine) {
		return sLine.indexOf("\t") >= 0 ? sLine.split("\t") : sLine.split(";");
	}

	/** The step's fillRows in its long form, or null when it has no values. */
	function normalize(vFill) {
		if (vFill === undefined || vFill === null || vFill === false) {
			return null;
		}
		var oFill = typeof vFill === "object" && !Array.isArray(vFill) ? Object.assign({}, vFill) : { rows: vFill };
		var vRows = oFill.rows !== undefined ? oFill.rows : oFill.values;
		if (typeof vRows === "string") {
			vRows = vRows.split(/\r?\n/).filter(function (s) {
				return s.trim() !== "";
			}).map(splitLine);
		}
		oFill.rows = (Array.isArray(vRows) ? vRows : []).map(function (vRow) {
			var aCells = Array.isArray(vRow) ? vRow : [vRow];
			return aCells.map(function (v) {
				return v === undefined || v === null ? "" : String(v).trim();
			});
		}).filter(function (aRow) {
			return aRow.some(function (s) {
				return s !== "";
			});
		});
		if (!oFill.rows.length) {
			return null;
		}
		if (typeof oFill.columns === "string") {
			oFill.columns = oFill.columns.split(/[\s,;]+/).filter(Boolean);
		}
		if (typeof oFill.columns === "number") {
			oFill.columns = [oFill.columns];
		}
		oFill.columns = Array.isArray(oFill.columns) ? oFill.columns.map(Number).filter(function (n) {
			return n >= 0 && Math.floor(n) === n;
		}) : [];
		oFill.skipFilled = oFill.skipFilled !== false;
		if (oFill.pageDown === undefined) {
			oFill.pageDown = "P+";
		}
		return oFill;
	}

	/** Cell element with an index in its id ("...[row,col]..."), from oDom or one of its parents / children. */
	function indexedCell(oDom) {
		for (var oNode = oDom; oNode && oNode.nodeType === 1; oNode = oNode.parentElement) {
			if (oNode.id && ID_INDEX.test(oNode.id)) {
				return oNode;
			}
			if (oNode.tagName === "TR" || oNode.getAttribute("role") === "row") {
				break;
			}
		}
		var oInner = oDom && oDom.querySelector && oDom.querySelector("[id*='[']");
		return oInner && ID_INDEX.test(oInner.id) ? oInner : null;
	}

	/**
	 * Where oDom sits in its table.
	 * @returns {{kind: string, row: number, col: number}|null} kind "id" (index in the cell ids,
	 *   SAP GUI numbers) or "rows" (position in an HTML table / grid, counted from 1)
	 */
	function locate(oDom) {
		if (!oDom) {
			return null;
		}
		var oCell = indexedCell(oDom);
		if (oCell) {
			var aMatch = ID_INDEX.exec(oCell.id);
			return {
				kind: "id", prefix: aMatch[1], suffix: aMatch[4], row: Number(aMatch[2]), col: Number(aMatch[3]),
				doc: oCell.ownerDocument
			};
		}
		var oTd = oDom.closest && oDom.closest("td, th, [role=gridcell], [role=cell]");
		var oTr = oTd && oTd.closest("tr, [role=row]");
		if (!oTr || !oTr.parentElement) {
			return null;
		}
		var aRows = rowsOf(oTr);
		return { kind: "rows", rowEl: oTr, rows: aRows, row: aRows.indexOf(oTr) + 1, col: cellsOf(oTr).indexOf(oTd) + 1 };
	}

	function rowsOf(oTr) {
		var sRole = oTr.getAttribute("role");
		return Array.prototype.filter.call(oTr.parentElement.children, function (oEl) {
			return oEl.tagName === oTr.tagName && (oEl.getAttribute("role") || "") === (sRole || "");
		});
	}

	function cellsOf(oTr) {
		return Array.prototype.filter.call(oTr.children, function (oEl) {
			return /^(TD|TH)$/.test(oEl.tagName) || /^(gridcell|cell|rowheader)$/.test(oEl.getAttribute("role") || "");
		});
	}

	/** Documents to look for id cells in: the last one (if it is still shown), the iframes, the Launchpad. */
	function documentsOf(oGrid) {
		var aDocs = [];
		if (oGrid.doc && oGrid.doc.defaultView) {
			aDocs.push(oGrid.doc);
		}
		TargetResolver.frameDocuments(true).concat([document]).forEach(function (oDoc) {
			if (aDocs.indexOf(oDoc) < 0) {
				aDocs.push(oDoc);
			}
		});
		return aDocs;
	}

	function cellAt(oGrid, iRow, iCol) {
		if (oGrid.kind === "rows") {
			var oTr = oGrid.rows[iRow - 1];
			return oTr && oTr.isConnected ? cellsOf(oTr)[iCol - 1] || null : null;
		}
		var sId = oGrid.prefix + "[" + iRow + "," + iCol + "]" + oGrid.suffix;
		var aDocs = documentsOf(oGrid);
		for (var i = 0; i < aDocs.length; i++) {
			var oCell = aDocs[i].getElementById(sId);
			if (isVisible(oCell)) {
				oGrid.doc = aDocs[i];
				return oCell;
			}
		}
		return null;
	}

	/** Row numbers that have a cell in column iCol now (id tables). */
	function rowNumbers(oGrid, iCol) {
		var aRows = [];
		documentsOf(oGrid).some(function (oDoc) {
			var aCells = oDoc.querySelectorAll("[id^=\"" + (oGrid.prefix + "[").replace(/["\\]/g, "\\$&") + "\"]");
			Array.prototype.forEach.call(aCells, function (oCell) {
				var aMatch = ID_INDEX.exec(oCell.id);
				if (aMatch && aMatch[1] === oGrid.prefix && aMatch[4] === oGrid.suffix && Number(aMatch[3]) === iCol && isVisible(oCell)) {
					aRows.push(Number(aMatch[2]));
				}
			});
			return aRows.length > 0;
		});
		return aRows.sort(function (a, b) {
			return a - b;
		});
	}

	function fieldOf(oCell) {
		return oCell ? InputCheck.inputOf(oCell) : null;
	}

	/** What is in the cell now: the field's value, or the cell's text when it has no field. */
	function valueOf(oCell) {
		var oInput = fieldOf(oCell);
		if (oInput) {
			return String(oInput.value !== undefined ? oInput.value : oInput.textContent || "").trim();
		}
		return "";
	}

	function delay(iMs) {
		return new Promise(function (resolve) {
			setTimeout(resolve, iMs);
		});
	}

	function typeInto(oInput, sValue, bTypeKeys) {
		if (!StepAction.isUi5Field(oInput) || bTypeKeys) {
			StepAction.typeKeys(oInput, sValue);
		}
		StepAction.fill(oInput, sValue);
	}

	/** Puts sValue into the cell; clicks it first when it has no editable field yet. */
	function fillCell(oCell, sValue, mOptions) {
		var oInput = fieldOf(oCell);
		if (oInput && StepAction.isEditable(oInput)) {
			typeInto(oInput, sValue, mOptions.typeKeys);
			return Promise.resolve(true);
		}
		var aBefore = StepAction.snapshot(oCell);
		StepAction.click(oInput || oCell);
		var iStart = Date.now();
		return new Promise(function (resolve) {
			(function poll() {
				var oField = Date.now() - iStart >= 100 ? StepAction.fieldAfterClick(oCell, aBefore) : null;
				if (!oField && Date.now() - iStart < (mOptions.clickWait || 300) + FIELD_TIMEOUT_MS && mOptions.isActive()) {
					setTimeout(poll, 100);
					return;
				}
				if (oField) {
					typeInto(oField, sValue, mOptions.typeKeys);
				}
				resolve(!!oField);
			})();
		});
	}

	/** A fingerprint of the visible rows, to see when the table was redrawn. */
	function signature(oGrid, iCol) {
		return rowNumbers(oGrid, iCol).map(function (iRow) {
			return iRow + "=" + valueOf(cellAt(oGrid, iRow, iCol));
		}).join("|");
	}

	/**
	 * Shows the next rows: page down in the table, then waits until the table is drawn again.
	 * @returns {Promise<boolean>} false when the table cannot page
	 */
	function pageDown(oGrid, oFill, iCol, oLastCell) {
		var vPage = oFill.pageDown;
		if (!vPage || oGrid.kind !== "id") {
			return Promise.resolve(false);
		}
		var sBefore = signature(oGrid, iCol);
		if (vPage === "key") {
			var oField = fieldOf(oLastCell) || oLastCell;
			if (!oField) {
				return Promise.resolve(false);
			}
			var mKey = { key: "PageDown", code: "PageDown", keyCode: 34, which: 34 };
			["keydown", "keyup"].forEach(function (sType) {
				var oEvent = new (oField.ownerDocument.defaultView.KeyboardEvent)(sType, Object.assign({ bubbles: true, cancelable: true }, mKey));
				Object.defineProperty(oEvent, "keyCode", { value: 34 });
				Object.defineProperty(oEvent, "which", { value: 34 });
				oField.dispatchEvent(oEvent);
			});
		} else if (typeof vPage === "string") {
			var oOkCode = TargetResolver.resolve({ webgui: "okcode" });
			if (!oOkCode) {
				return Promise.resolve(false);
			}
			StepAction.fill(oOkCode, vPage);
			StepAction.pressEnter(oOkCode);
		} else {
			var oButton = TargetResolver.resolve(vPage);
			if (!oButton) {
				return Promise.resolve(false);
			}
			StepAction.click(oButton);
		}
		var iStart = Date.now();
		return new Promise(function (resolve) {
			(function poll() {
				var bGone = oLastCell && (!oLastCell.isConnected || !oLastCell.ownerDocument.defaultView);
				var sNow = signature(oGrid, iCol);
				var bRedrawn = sNow !== "" && (bGone || sNow !== sBefore);
				if (bRedrawn || Date.now() - iStart > PAGE_TIMEOUT_MS) {
					// the screen may still be busy for a moment after the rows show up
					setTimeout(function () {
						resolve(bRedrawn);
					}, 300);
					return;
				}
				setTimeout(poll, 150);
			})();
		});
	}

	/**
	 * Fills the rows.
	 * @param {HTMLElement} oDom the step's target (a cell of the table)
	 * @param {object} oFill normalize()d fillRows
	 * @param {object} mOptions isActive(): false stops; onRow(iDone, iTotal); typeKeys; clickWait
	 * @returns {Promise<{filled: number, total: number, reason: string}>} reason "done", "noTable",
	 *   "noRow" (no more rows / cannot page), "noField" (a cell took no input), "stopped"
	 */
	function run(oDom, oFill, mOptions) {
		mOptions = Object.assign({ isActive: function () {
			return true;
		}, onRow: function () {} }, mOptions);
		var oGrid = locate(oDom);
		var aRows = oFill.rows;
		var iTotal = aRows.length;
		if (!oGrid || oGrid.col < 1 && oGrid.kind === "rows") {
			return Promise.resolve({ filled: 0, total: iTotal, reason: "noTable" });
		}
		var aCols = oFill.columns && oFill.columns.length ? oFill.columns : [oGrid.col];
		var iFirstCol = aCols[0];
		var iRow = Number(oFill.startRow) > 0 ? Number(oFill.startRow) : oGrid.row;
		var iEntry = 0;
		var iPages = 0;
		var iSkipped = 0;
		var bSkipFilled = oFill.skipFilled;
		var oLastCell = null;
		var iRowDelay = typeof oFill.rowDelay === "number" ? Math.max(oFill.rowDelay, 0) : 200;

		function result(sReason) {
			return { filled: iEntry, total: iTotal, reason: sReason };
		}

		function nextRow() {
			if (!mOptions.isActive()) {
				return Promise.resolve(result("stopped"));
			}
			if (iEntry >= iTotal) {
				return Promise.resolve(result("done"));
			}
			var oCell = cellAt(oGrid, iRow, iFirstCol);
			if (!oCell) {
				if (iPages >= MAX_PAGES) {
					return Promise.resolve(result("noRow"));
				}
				iPages++;
				return pageDown(oGrid, oFill, iFirstCol, oLastCell || cellAt(oGrid, iRow - 1, iFirstCol)).then(function (bPaged) {
					if (!bPaged || !mOptions.isActive()) {
						return result(mOptions.isActive() ? "noRow" : "stopped");
					}
					// SAP GUI counts the visible rows: after a page the numbers start again, and the
					// rows filled so far may still be on the screen
					var aNow = rowNumbers(oGrid, iFirstCol);
					if (aNow.indexOf(iRow) < 0) {
						iRow = aNow[0];
					}
					bSkipFilled = true;
					return nextRow();
				});
			}
			if (bSkipFilled && valueOf(oCell) !== "" && iSkipped < MAX_SKIPPED) {
				iSkipped++;
				iRow++;
				return nextRow();
			}
			var aValues = aRows[iEntry];
			var pFill = Promise.resolve(true);
			aCols.forEach(function (iCol, k) {
				var sValue = aValues[k];
				if (sValue === undefined || sValue === "") {
					return;
				}
				pFill = pFill.then(function (bOk) {
					var oTarget = cellAt(oGrid, iRow, iCol);
					if (!bOk || !oTarget || !mOptions.isActive()) {
						return bOk && !!oTarget;
					}
					oLastCell = oTarget;
					return fillCell(oTarget, sValue, mOptions);
				});
			});
			return pFill.then(function (bOk) {
				if (!mOptions.isActive()) {
					return result("stopped");
				}
				if (!bOk) {
					return result("noField");
				}
				iEntry++;
				iRow++;
				mOptions.onRow(iEntry, iTotal);
				return iEntry < iTotal ? delay(iRowDelay).then(nextRow) : result("done");
			});
		}

		return nextRow();
	}

	return {
		normalize: normalize,
		locate: locate,
		run: run,
		/** "TG11;10\nTG12;5" for the editor's text box */
		toText: function (vFill) {
			var oFill = normalize(vFill);
			return oFill ? oFill.rows.map(function (aRow) {
				return aRow.join("; ");
			}).join("\n") : "";
		}
	};
});
