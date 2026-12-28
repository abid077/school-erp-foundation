"""Non-writing smoke tests for an isolated trial site. Run via bench execute."""
import frappe
from frappe.utils import cint
from school_services.policy import FIELDS


def run():
    for app in ("frappe", "erpnext", "school_services"):
        assert app in frappe.get_installed_apps(), app
    for dt in ("Journal Entry", "Payment Entry", "Project", "Lead", "Asset", "Sales Order",
               "Purchase Order", "Issue", "Sales Invoice", "Purchase Invoice"):
        assert frappe.get_meta(dt).name == dt, dt
    assert not frappe.db.exists("Workspace", {"module": "Stock", "is_hidden": 0})
    for dt, field in FIELDS.items():
        meta = frappe.get_meta(dt).get_field(field)
        if not meta and dt == "POS Invoice":
            continue
        assert meta and cint(meta.hidden) and not cint(meta.default), (dt, field)
        doc = frappe.new_doc(dt)
        doc.set(field, 1)
        expect_rejection(doc, "before_validate")
    for dt in ("Stock Entry", "Stock Ledger Entry", "Stock Reconciliation", "Delivery Note", "Purchase Receipt"):
        expect_rejection(frappe.new_doc(dt), "before_insert")
    assert not frappe.db.exists("Stock Ledger Entry", {})
    return {"installed": frappe.get_installed_apps(), "stock_ledger_entries": 0,
            "inventory_hooks": "passed", "metadata": "passed"}


def expect_rejection(doc, event):
    try:
        doc.run_method(event)
    except frappe.ValidationError as exc:
        if "Inventory is disabled" in str(exc):
            return
        raise
    raise AssertionError(f"{doc.doctype} allowed inventory")
