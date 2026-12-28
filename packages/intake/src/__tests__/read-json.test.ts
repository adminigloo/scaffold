import { describe, expect, it } from "vitest";
import { readModelJson } from "../ai.js";

describe("readModelJson: the first JSON object or array in a reply", () => {
  it("reads a bare answer, a fenced one, and one with words around it", () => {
    expect(readModelJson('{"kind":"cannot_fix"}')).toEqual({ kind: "cannot_fix" });
    expect(readModelJson('```json\n{"kind":"map_value","value":"premium"}\n```')).toEqual({ kind: "map_value", value: "premium" });
    expect(readModelJson('Sure, here it is:\n{"kind":"transform"}\nLet me know.')).toEqual({ kind: "transform" });
    expect(readModelJson('[{"kind":"cannot_fix"}]')).toEqual([{ kind: "cannot_fix" }]);
  });

  it("skips a bracket in the prose that isn't JSON, and brackets inside strings don't count", () => {
    expect(readModelJson('Option [b] fits best: {"value":"b"}')).toEqual({ value: "b" });
    expect(readModelJson('{"note":"a } and a { and a \\" quote","n":1} trailing }')).toEqual({ note: 'a } and a { and a " quote', n: 1 });
  });

  it("takes the first of two answers rather than gluing them together", () => {
    expect(readModelJson('{"a":1} or maybe {"b":2}')).toEqual({ a: 1 });
  });

  it("is null when there's no JSON: plain words, a bracket never closed, a mismatched closer, empty or not text", () => {
    expect(readModelJson("I think it's premium, probably.")).toBeNull();
    expect(readModelJson('{"kind":"map_value"')).toBeNull();
    expect(readModelJson('{"a":[1}')).toBeNull();
    expect(readModelJson("")).toBeNull();
    expect(readModelJson(undefined as unknown as string)).toBeNull();
  });
});
