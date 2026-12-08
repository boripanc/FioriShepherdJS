sap.ui.define(["sap/ui/core/mvc/Controller", "sap/ui/model/Filter", "sap/ui/model/FilterOperator", "sap/m/Token"], function (Controller, Filter, FilterOperator, Token) {
	"use strict";
	return Controller.extend("fiori.shepherd.guide.demo.view.Main", {
		onInit: function () {
			// typed text + Enter becomes a token
			this.byId("newTags").addValidator(function (mArgs) {
				return new Token({ key: mArgs.text, text: mArgs.text });
			});
		},
		// a field that only appears after a click (like an in-place editor)
		onAddNote: function () {
			this.byId("addNote").setVisible(false);
			var oNote = this.byId("newNote");
			oNote.setVisible(true);
			setTimeout(function () {
				oNote.focus();
			}, 50);
		},
		onSearch: function (oEvent) {
			var sQuery = oEvent.getParameter("query");
			this.byId("ordersTable").getBinding("items").filter(sQuery ? new Filter({
				filters: [new Filter("customer", FilterOperator.Contains, sQuery), new Filter("id", FilterOperator.Contains, sQuery)],
				and: false
			}) : []);
		},
		onFilter: function (oEvent) {
			var sKey = oEvent.getParameter("item").getKey();
			this.byId("ordersTable").getBinding("items").filter(sKey ? new Filter("status", FilterOperator.EQ, sKey) : []);
		},
		// like a real app: a wrong date turns the field red (value state Error)
		onDateChange: function (oEvent) {
			var bValid = oEvent.getParameter("valid");
			oEvent.getSource().setValueState(bValid ? "None" : "Error");
			oEvent.getSource().setValueStateText(bValid ? "" : "Enter a valid date");
		},
		onCreate: function () {
			this.byId("createDialog").open();
		},
		onCloseDialog: function () {
			this.byId("createDialog").close();
		}
	});
});
