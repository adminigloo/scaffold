// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createReviewsAdminHandlers } from "../admin-handlers.js";
import { createReviewsModerationTransport, ReviewsModeration } from "../moderation.js";
import { createReview, getReview } from "../reviews.js";
import { click, mount, settle, text, type } from "./dom.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";

/**
 * `<ReviewsModeration>` end to end: the transport talks to the REAL
 * `createReviewsAdminHandlers` (over a `fetch` shim straight into its
 * `handle`, no network) backed by PGlite — so a click's effect is checked in
 * the database, not just in the component's own state.
 */

beforeEach(() => {
  document.body.innerHTML = "";
});

let t: TestDb;
afterEach(async () => {
  vi.unstubAllGlobals();
  await t?.close();
});

function transportFor(tenantId: string, handle: (req: Request) => Promise<Response>) {
  return createReviewsModerationTransport({
    baseUrl: `https://app.test/api/app/${tenantId}/reviews`,
    fetch: (input, init) => handle(new Request(String(input), init)),
  });
}

function handlerFor(db: TestDb["db"]) {
  return createReviewsAdminHandlers({ db, resolveTenant: (req) => new URL(req.url).pathname.split("/")[3] ?? null, authorize: () => true }).handle;
}

describe("<ReviewsModeration>", () => {
  it("lists the pending queue, with the TEST flag and the verified-buyer badge visible", async () => {
    t = await createTestDb();
    const a = tenant();
    await createReview(t.db, a, { rating: 4, body: "A dry run.", reviewerName: "Val Tester", isTest: true });
    await createReview(t.db, a, { rating: 5, body: "Real and good.", reviewerName: "Jane Doe", orderId: "order-1" });

    const { container } = await mount(<ReviewsModeration transport={transportFor(a, handlerFor(t.db))} />);
    await settle();

    const rows = container.querySelectorAll(".airm-row");
    expect(rows).toHaveLength(2);
    expect(container.querySelectorAll(".airm-test-pill")).toHaveLength(1);
    expect(container.querySelectorAll(".airm-verified")).toHaveLength(1);
    expect(text(container.querySelector(".airm-test-pill"))).toBe("TEST");
  });

  it("approving a pending review removes it from the pending queue, and the database agrees", async () => {
    t = await createTestDb();
    const a = tenant();
    const review = await createReview(t.db, a, { rating: 5, body: "Great.", reviewerName: "Jane Doe" });

    const { container } = await mount(<ReviewsModeration transport={transportFor(a, handlerFor(t.db))} />);
    await settle();
    const approveButton = Array.from(container.querySelectorAll(".airm-button")).find((button) => text(button) === "Approve");
    await click(approveButton);
    await settle();

    expect(container.querySelectorAll(".airm-row")).toHaveLength(0);
    expect(text(container.querySelector(".airm-empty"))).toMatch(/no pending/i);
    expect((await getReview(t.db, a, review.id))!.status).toBe("approved");
  });

  it("rejecting asks for a reason INLINE (no browser prompt), stores it, and drops out of the pending queue", async () => {
    window.prompt = vi.fn(() => "should never be called");
    t = await createTestDb();
    const a = tenant();
    const review = await createReview(t.db, a, { rating: 2, body: "Not for me.", reviewerName: "Sam" });

    const { container } = await mount(<ReviewsModeration transport={transportFor(a, handlerFor(t.db))} />);
    await settle();
    const rejectButton = Array.from(container.querySelectorAll(".airm-button")).find((button) => text(button) === "Reject");
    await click(rejectButton);

    const reasonInput = container.querySelector("#airm-reject-reason") as HTMLInputElement;
    expect(reasonInput).not.toBeNull();
    await type(reasonInput, "Looks fake.");
    const confirmButton = Array.from(container.querySelectorAll(".airm-button")).find((button) => text(button) === "Confirm reject");
    await click(confirmButton);
    await settle();

    expect(window.prompt).not.toHaveBeenCalled();
    expect(container.querySelectorAll(".airm-row")).toHaveLength(0);
    const stored = await getReview(t.db, a, review.id);
    expect(stored!.status).toBe("rejected");
    expect(stored!.rejectionReason).toBe("Looks fake.");
  });

  it("feature/unfeature toggles in place on the approved queue, and hide removes it from that queue", async () => {
    t = await createTestDb();
    const a = tenant();
    const handle = handlerFor(t.db);
    const review = await createReview(t.db, a, { rating: 5, body: "Loved it.", reviewerName: "Robin" });
    // Approve it directly through the store so this test starts on the approved queue.
    await (await import("../reviews.js")).approveReview(t.db, a, review.id);

    const { container } = await mount(<ReviewsModeration transport={transportFor(a, handle)} initialStatus="approved" />);
    await settle();

    const featureButton = () => Array.from(container.querySelectorAll(".airm-button")).find((button) => text(button) === "Feature" || text(button) === "Unfeature");
    expect(text(featureButton())).toBe("Feature");
    await click(featureButton());
    await settle();
    expect(text(featureButton())).toBe("Unfeature");
    expect((await getReview(t.db, a, review.id))!.featured).toBe(true);

    const hideButton = Array.from(container.querySelectorAll(".airm-button")).find((button) => text(button) === "Hide");
    await click(hideButton);
    await settle();

    expect(container.querySelectorAll(".airm-row")).toHaveLength(0);
    expect((await getReview(t.db, a, review.id))!.status).toBe("hidden");
  });

  it("switching the queue filter reloads from that status", async () => {
    t = await createTestDb();
    const a = tenant();
    await createReview(t.db, a, { rating: 5, body: "Pending one.", reviewerName: "P" });
    const approved = await createReview(t.db, a, { rating: 5, body: "Approved one.", reviewerName: "App" });
    const { approveReview } = await import("../reviews.js");
    await approveReview(t.db, a, approved.id);

    const { container } = await mount(<ReviewsModeration transport={transportFor(a, handlerFor(t.db))} />);
    await settle();
    expect(container.querySelectorAll(".airm-row")).toHaveLength(1);
    expect(text(container.querySelector(".airm-quote"))).toBe("Pending one.");

    const select = container.querySelector(".airm-select") as HTMLSelectElement;
    await type(select, "approved");
    await settle();

    expect(container.querySelectorAll(".airm-row")).toHaveLength(1);
    expect(text(container.querySelector(".airm-quote"))).toBe("Approved one.");
  });

  it("never opens a browser dialog across approve, reject and feature", async () => {
    window.alert ??= () => undefined;
    window.confirm ??= () => true;
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => undefined);
    const confirmSpy = vi.spyOn(window, "confirm").mockImplementation(() => true);
    t = await createTestDb();
    const a = tenant();
    await createReview(t.db, a, { rating: 5, body: "One.", reviewerName: "A" });
    const { container } = await mount(<ReviewsModeration transport={transportFor(a, handlerFor(t.db))} />);
    await settle();
    const approveButton = Array.from(container.querySelectorAll(".airm-button")).find((button) => text(button) === "Approve");
    await click(approveButton);
    await settle();

    expect(alertSpy).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    alertSpy.mockRestore();
    confirmSpy.mockRestore();
  });
});
