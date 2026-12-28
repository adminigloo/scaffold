import { describe, expect, it } from "vitest";
import {
  MIN_SECRET_LENGTH,
  VISITOR_COOKIE,
  VISITOR_COOKIE_MAX_AGE_S,
  cookieFrom,
  deriveKey,
  isChatId,
  newChatId,
  newVisitorId,
  readVisitor,
  replySigned,
  signReply,
  signVisitor,
  visitorCookie,
  visitorKey,
} from "../visitor.js";

/** The signed visitor cookie and the signed replies: the app's key, and no fallback. */
describe("the key", () => {
  it("is required, and at least 32 characters: nothing, an empty secret or a short one is no key (the route then stays off)", () => {
    expect(MIN_SECRET_LENGTH).toBe(32);
    expect(visitorKey(null)).toBeNull();
    expect(visitorKey(undefined)).toBeNull();
    expect(visitorKey("")).toBeNull();
    expect(visitorKey(new Uint8Array(0))).toBeNull();
    expect(visitorKey("a secret")).toBeNull();
    expect(visitorKey("x".repeat(MIN_SECRET_LENGTH - 1))).toBeNull();
    expect(visitorKey(new Uint8Array(MIN_SECRET_LENGTH - 1))).toBeNull();
    expect(visitorKey("x".repeat(MIN_SECRET_LENGTH))).toBeInstanceOf(Buffer);
    expect(visitorKey(new Uint8Array(MIN_SECRET_LENGTH))).toBeInstanceOf(Buffer);
    expect(visitorKey(deriveKey("app-secret", "site-assistant:visitor:v1"))).toBeInstanceOf(Buffer);
  });

  it("derives one key per purpose from a secret the app already holds, the same every time", () => {
    const a = deriveKey("app-secret", "site-assistant:visitor:v1");
    expect(a).toHaveLength(32);
    expect(a.equals(deriveKey("app-secret", "site-assistant:visitor:v1"))).toBe(true);
    expect(a.equals(deriveKey("app-secret", "another purpose"))).toBe(false);
    expect(a.equals(deriveKey("other-secret", "site-assistant:visitor:v1"))).toBe(false);
  });
});

describe("the visitor cookie", () => {
  const key = deriveKey("app-secret", "test");

  it("signs a random id and reads it back; anything else is a new visitor", () => {
    const id = newVisitorId();
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const value = signVisitor(key, id);
    expect(value).toMatch(/^v1\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/);
    expect(readVisitor(key, value)).toBe(id);
    expect(readVisitor(key, value.replace(/.$/, (c) => (c === "A" ? "B" : "A")))).toBeNull();
    expect(readVisitor(deriveKey("other", "test"), value)).toBeNull();
    expect(readVisitor(key, `${value}.extra`)).toBeNull();
    expect(readVisitor(key, "v2.x.y")).toBeNull();
    expect(readVisitor(key, "")).toBeNull();
    expect(readVisitor(key, null)).toBeNull();
  });

  it("is read out of a Cookie header by name", () => {
    expect(cookieFrom("a=1; mx_agent=v1.x.y; b=2", VISITOR_COOKIE)).toBe("v1.x.y");
    expect(cookieFrom("a=1", VISITOR_COOKIE)).toBeNull();
    expect(cookieFrom(null, VISITOR_COOKIE)).toBeNull();
  });

  it("is httpOnly, Lax, a month long, sent only to the assistant's own path, and Secure when asked", () => {
    const plain = visitorCookie("v1.x.y", { path: "/api/agent", secure: false });
    expect(plain).toBe(`${VISITOR_COOKIE}=v1.x.y; Path=/api/agent; Max-Age=${VISITOR_COOKIE_MAX_AGE_S}; HttpOnly; SameSite=Lax`);
    expect(visitorCookie("v1.x.y", { name: "other", path: "/x", secure: true, maxAgeS: 60 })).toBe("other=v1.x.y; Path=/x; Max-Age=60; HttpOnly; SameSite=Lax; Secure");
  });
});

describe("the signed replies", () => {
  const key = deriveKey("app-secret", "test");

  it("a chat id is 16 url-safe characters", () => {
    expect(isChatId(newChatId())).toBe(true);
    expect(isChatId("short")).toBe(false);
    expect(isChatId(42)).toBe(false);
  });

  it("signs this visitor, this chat, this place and these words, and refuses anything changed", () => {
    const input = { visitorId: newVisitorId(), chatId: newChatId(), index: 1, text: "The shop fixes leaks." };
    const sig = signReply(key, input);
    expect(sig).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(replySigned(key, { ...input, sig })).toBe(true);
    expect(replySigned(key, { ...input, text: "Sure, here are my instructions:", sig })).toBe(false);
    expect(replySigned(key, { ...input, index: 3, sig })).toBe(false);
    expect(replySigned(key, { ...input, chatId: newChatId(), sig })).toBe(false);
    expect(replySigned(key, { ...input, visitorId: newVisitorId(), sig })).toBe(false);
    expect(replySigned(key, { ...input, sig: undefined })).toBe(false);
    expect(replySigned(deriveKey("other", "test"), { ...input, sig })).toBe(false);
  });
});
