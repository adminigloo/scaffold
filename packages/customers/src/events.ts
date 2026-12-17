import type { CustomerWire } from "./wire.js";

/**
 * Customers' events (0.4): told from the staff routes after a customer is
 * made, changed or merged, so an app's audit log can say who changed what
 * and the customer's timeline can show a note edited. The same rules as
 * invoicing's events: after the write, awaited before the answer, contained
 * (a throwing listener goes to `onError`), and no event for a change that
 * changed nothing.
 */

export type CustomersEventType = "customer.created" | "customer.updated" | "customer.merged";

export interface CustomersEvent {
  readonly type: CustomersEventType;
  readonly tenantId: string;
  /** The customer as they stand after the change (on a merge, the one kept). */
  readonly customerId: string;
  readonly name: string;
  /**
   * Which of the customer's fields the change touched: `name`, `companyName`,
   * `emails`, `phones`, `notes`, `tags`, `addresses`. On a create, the fields
   * that were given. On a merge, what the kept customer gained.
   */
  readonly changedFields: readonly CustomerField[];
  /** On a merge: the customer folded into this one. */
  readonly mergedFrom?: string;
  /** The person `authorize` named; null when it named nobody. */
  readonly userId: string | null;
}

export type CustomersEventListener = (event: CustomersEvent) => void | Promise<void>;

export type CustomerField = "name" | "companyName" | "emails" | "phones" | "notes" | "tags" | "addresses";

const FIELDS: readonly CustomerField[] = ["name", "companyName", "emails", "phones", "notes", "tags", "addresses"];

function valueOf(customer: CustomerWire, field: CustomerField): string {
  switch (field) {
    case "name":
      return customer.name;
    case "companyName":
      return customer.companyName ?? "";
    case "notes":
      return customer.notes ?? "";
    case "emails":
      return customer.emails.join("\n");
    case "phones":
      return customer.phones.join("\n");
    case "tags":
      return customer.tags.join("\n");
    case "addresses":
      return customer.addresses.map((address) => `${address.label ?? ""}|${address.text}`).join("\n");
  }
}

/** The fields whose value differs between two readings of the same customer. */
export function customerChangedFields(before: CustomerWire, after: CustomerWire): CustomerField[] {
  return FIELDS.filter((field) => valueOf(before, field) !== valueOf(after, field));
}

/** The fields a new customer was made with (whatever isn't empty). */
export function customerFieldsGiven(customer: CustomerWire): CustomerField[] {
  return FIELDS.filter((field) => valueOf(customer, field) !== "");
}
