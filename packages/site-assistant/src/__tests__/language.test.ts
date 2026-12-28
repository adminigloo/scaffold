import { describe, expect, it } from "vitest";
import { AGENT_LANGUAGE_NOTE, guessLanguage, writtenIn } from "../language.js";

/** Which language a message or a reply is in, cheaply and the same every time. */
describe("guessLanguage", () => {
  it("is English unless one language clearly leads", () => {
    expect(guessLanguage("What do you fix?")).toBe("en");
    expect(guessLanguage("Can we talk Mon at 3pm EST?")).toBe("en");
    expect(guessLanguage("¿Cuánto cuesta un calentador?")).toBe("es");
    expect(guessLanguage("Hola, necesito un plomero para mi casa.")).toBe("es");
    expect(guessLanguage("Combien ça coûte pour vous?")).toBe("fr");
    expect(guessLanguage("Bonjour, je voudrais un appel avec vous.")).toBe("fr");
  });

  it("an opening ¿ or ¡ counts for two, since English never uses one", () => {
    expect(guessLanguage("¿Hablan?")).toBe("es");
  });
});

describe("writtenIn", () => {
  it("reads a reply sentence by sentence, leaving out quoted or ¿…? spans, and is Spanish or French only when most sentences are", () => {
    expect(writtenIn("The shop fixes leaks. You asked \"¿Hablan español?\" and the answer is in English here.")).toBe("en");
    expect(writtenIn("Hola, la tienda arregla fugas para casas. También cambia calentadores de agua para la zona.")).toBe("es");
    expect(writtenIn("The shop fixes leaks. La tienda también cambia calentadores para casas.")).toBe("en");
    expect(writtenIn("")).toBe("en");
  });
});

describe("the language notes", () => {
  it("are one plain line each, in the visitor's language", () => {
    expect(guessLanguage(AGENT_LANGUAGE_NOTE.es)).toBe("es");
    expect(guessLanguage(AGENT_LANGUAGE_NOTE.fr)).toBe("fr");
    expect(Object.keys(AGENT_LANGUAGE_NOTE)).toEqual(["es", "fr"]);
  });
});
