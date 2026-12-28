// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { click, mount, submit, text, type } from "./__tests__/dom.js";
import { SignupForm, signupFormCss, type SignupFormResult } from "./ui.js";

afterEach(() => {
  document.body.innerHTML = "";
});

const COPY = {
  heading: "Get the planning checklist",
  body: "We'll email you the checklist once.",
  confirmation: "You're on the list. Check your inbox.",
};

describe("<SignupForm>", () => {
  it("the honeypot is visually hidden AND out of the tab order — a real visitor never reaches it", async () => {
    const { container } = await mount(<SignupForm source="home" copy={COPY} action={async () => ({ ok: true })} />);
    const honeypot = container.querySelector('input[name="website"]') as HTMLInputElement | null;
    expect(honeypot).not.toBeNull();
    expect(honeypot?.tabIndex).toBe(-1);
    expect(honeypot?.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it("a malformed address shows a field error tied by aria-describedby and moves focus to the field", async () => {
    const action = vi.fn();
    const { container } = await mount(<SignupForm source="home" copy={COPY} action={action} />);
    const email = container.querySelector("#" + container.querySelector("label")?.getAttribute("for")) as HTMLInputElement;
    await type(email, "not-an-email");
    await submit(container.querySelector("form"));

    expect(action).not.toHaveBeenCalled();
    expect(email.getAttribute("aria-invalid")).toBe("true");
    const errorId = email.getAttribute("aria-describedby");
    expect(errorId).not.toBeNull();
    expect(text(container.querySelector(`#${errorId}`))).toMatch(/valid email/i);
    expect(document.activeElement).toBe(email);
  });

  it("a successful sign-up replaces the form with the confirmation and moves focus there", async () => {
    const action = vi.fn(async (): Promise<SignupFormResult> => ({ ok: true }));
    const { container } = await mount(<SignupForm source="home" copy={COPY} action={action} />);
    const email = container.querySelector("#" + container.querySelector("label")?.getAttribute("for")) as HTMLInputElement;
    await type(email, "sam@example.com");
    await submit(container.querySelector("form"));

    expect(action).toHaveBeenCalledWith({ email: "sam@example.com", website: "" });
    expect(container.querySelector("form")).toBeNull();
    const status = container.querySelector('[role="status"]');
    expect(text(status)).toBe(COPY.confirmation);
    expect(document.activeElement).toBe(status);
  });

  it("a server refusal that isn't about the address (rate limit) shows a banner, not a field error, and leaves the form up", async () => {
    const action = vi.fn(async (): Promise<SignupFormResult> => ({ ok: false, code: "rate_limited", error: "Slow down." }));
    const { container } = await mount(<SignupForm source="home" copy={COPY} action={action} />);
    const email = container.querySelector("#" + container.querySelector("label")?.getAttribute("for")) as HTMLInputElement;
    await type(email, "sam@example.com");
    await submit(container.querySelector("form"));

    expect(container.querySelector("form")).not.toBeNull();
    expect(email.getAttribute("aria-invalid")).toBeNull();
    const status = container.querySelector('[role="status"]');
    expect(text(status)).toBe("Slow down.");
  });

  it("never opens a browser dialog", async () => {
    // happy-dom defines neither by default; stub them first so a call would
    // be visible to the spy instead of throwing "not a function".
    window.alert ??= () => undefined;
    window.confirm ??= () => true;
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => undefined);
    const confirmSpy = vi.spyOn(window, "confirm").mockImplementation(() => true);
    const { container } = await mount(<SignupForm source="home" copy={COPY} action={async () => ({ ok: true })} />);
    const email = container.querySelector("#" + container.querySelector("label")?.getAttribute("for")) as HTMLInputElement;
    await type(email, "sam@example.com");
    await submit(container.querySelector("form"));
    await click(container.querySelector('[role="status"]'));

    expect(alertSpy).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    alertSpy.mockRestore();
    confirmSpy.mockRestore();
  });
});

describe("signupFormCss", () => {
  it("gives every control at least a 44px target", () => {
    const matches = signupFormCss().match(/min-height:\s*44px/g) ?? [];
    expect(matches.length).toBeGreaterThanOrEqual(2); // the email field and the submit button
  });
});
