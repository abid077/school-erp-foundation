import frappe
from frappe.utils import cint

FIELDS = {"Item": "is_stock_item", "Sales Invoice": "update_stock",
          "Purchase Invoice": "update_stock", "POS Invoice": "update_stock"}


def require_empty_stock():
    if frappe.db.exists("Stock Ledger Entry", {}) or frappe.db.exists("Item", {"is_stock_item": 1}):
        frappe.throw("Use a fresh site without inventory history or stock items.")


def configure():
    from frappe.custom.doctype.property_setter.property_setter import make_property_setter
    for dt, field in FIELDS.items():
        if not frappe.get_meta(dt).has_field(field):
            continue
        for prop, value, kind in (("default", "0", "Text"), ("hidden", "1", "Check")):
            if frappe.db.get_value("Property Setter", dict(doc_type=dt, field_name=field, property=prop), "value") != value:
                make_property_setter(dt, field, prop, value, kind)
    for page in frappe.get_all("Workspace", filters={"module": "Stock"}, pluck="name"):
        frappe.db.set_value("Workspace", page, "is_hidden", 1)
    frappe.clear_cache()


def reject(doc, method=None):
    frappe.throw(f"Inventory is disabled. {doc.doctype} cannot be posted on this site.")


def check_flags(doc, method=None):
    if cint(doc.get(FIELDS[doc.doctype])):
        reject(doc)
