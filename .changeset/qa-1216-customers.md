---
"@adminigloo/customers": minor
---

`createCustomersAdminHandlers({ onEvent })`: told after staff make, change or merge a customer, with `{ type: "customer.created" | "customer.updated" | "customer.merged", tenantId, customerId, name, changedFields, mergedFrom?, userId }`, so an app's audit log can say who changed what (a note edited: `"notes"` in `changedFields`) and the customer's timeline can show it. A change that changed nothing tells nobody; a listener that throws goes to `onError` and the change stands. `customerChangedFields` and `customerFieldsGiven` are exported from the server entry.
