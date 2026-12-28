app_name = "school_services"
app_title = "School Services"
app_publisher = "School ERP"
app_description = "ERPNext without inventory operations"
app_email = "admin@school.localhost"
app_license = "GPL-3.0-or-later"
required_apps = ["erpnext"]
before_install = "school_services.policy.require_empty_stock"
after_install = "school_services.policy.configure"
after_migrate = "school_services.policy.configure"

doc_events = {
    dt: {"before_insert": "school_services.policy.reject", "before_submit": "school_services.policy.reject"}
    for dt in (
        "Stock Ledger Entry", "Stock Entry", "Stock Reconciliation", "Delivery Note",
        "Purchase Receipt", "Stock Reservation Entry", "Pick List", "Landed Cost Voucher",
        "Subcontracting Receipt", "Stock Closing Entry", "Repost Item Valuation",
        "Serial and Batch Bundle", "Stock Entry Detail", "Packing Slip",
    )
}
for dt in ("Item", "Sales Invoice", "Purchase Invoice", "POS Invoice"):
    doc_events[dt] = {"before_validate": "school_services.policy.check_flags",
                      "before_submit": "school_services.policy.check_flags"}
