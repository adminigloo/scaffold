/**
 * WHICH LANGUAGE A MESSAGE OR A REPLY IS IN, and the one line said in the
 * visitor's language. Generic: no site's words are in here.
 */
/**
 * SAID IN THE VISITOR'S LANGUAGE WHEN IT ISN'T ENGLISH: the assistant answers
 * in English only (the check reads English only), but says so plainly in
 * Spanish or French rather than leaving a Spanish or French question to get
 * an English-only reply with no acknowledgment. Each line is plain text that
 * itself passes the honesty check unchanged.
 */
export const AGENT_LANGUAGE_NOTE: Readonly<Record<"es" | "fr", string>> = {
  es: "Por ahora respondo solo en inglés en este chat.",
  fr: "Pour l'instant, je réponds seulement en anglais dans ce chat.",
};

/**
 * WHICH LANGUAGE THE VISITOR WROTE IN, cheaply: common words and the marks
 * only Spanish (¿ ¡ ñ á í ó ú) or only French (è ê à ç ù û â î ô œ ë) use.
 * English unless one language clearly leads (two votes or more, and more
 * than the other); an opening ¿ or ¡ is two votes, since English never uses
 * one. Plain code, the same answer every time; a wrong guess costs a line
 * in the wrong language, never a fact, since it never changes what's said,
 * only whether this one extra note is added. No word an English message
 * uses as an abbreviation ("Mon", "EST", "mi", "ou"): "Can we talk Mon at
 * 3pm EST?" would otherwise read as French.
 */
const SPANISH_WORDS = new Set([
  "hablan", "habla", "hablas", "español", "espanol", "usted", "ustedes", "puedo", "puede", "pueden", "cuánto", "cuanto", "cuesta", "precio",
  "precios", "cómo", "como", "qué", "que", "quién", "dónde", "cuándo", "tienen", "hacen", "necesito", "quiero", "gracias", "hola", "para", "está",
  "están", "sí", "también", "llamada", "tiempo", "negocio", "empresa", "construir", "preguntar", "ejemplos", "construyen", "una", "eres",
  "trabajan", "ofrecen", "mantenimiento", "restaurantes", "tienda", "respondo", "inglés", "ahora",
]);
const FRENCH_WORDS = new Set([
  "vous", "nous", "combien", "temps", "prend", "ça", "avec", "je", "bonjour", "merci", "français", "francais", "parlez", "quel", "quelle",
  "c'est", "votre", "vos", "faites", "coûte", "coute", "prix", "appel", "entreprise", "faire", "exemples", "récemment", "recemment",
  "construisez", "construit", "où", "une", "qu'est", "qu'un", "estimateur", "êtes", "ligne", "entre", "anglais", "réponds", "l'instant", "seulement",
]);

export type AgentLanguage = "en" | "es" | "fr";

export function guessLanguage(text: string): AgentLanguage {
  const lower = text.toLowerCase().replace(/[’‘]/g, "'");
  let es = (lower.match(/[ñáíóú]/g) ?? []).length + 2 * (lower.match(/[¿¡]/g) ?? []).length;
  let fr = (lower.match(/[èêàçùûâîôœë]/g) ?? []).length;
  for (const word of lower.split(/[^a-z0-9áéíóúñüèêàçùûâîôœë']+/)) {
    if (SPANISH_WORDS.has(word)) es += 1;
    if (FRENCH_WORDS.has(word)) fr += 1;
  }
  if (es >= 2 && es > fr) return "es";
  if (fr >= 2 && fr > es) return "fr";
  return "en";
}

/**
 * WHICH LANGUAGE A REPLY IS WRITTEN IN: sentence by sentence, so one French
 * line inside an English answer doesn't make the whole answer French (the
 * language note itself is one such line). Questions in ¿…? and anything in
 * quotes are left out first (an English answer may repeat "¿Hablan
 * español?"), sentences under three words don't count, and the reply is
 * Spanish or French only when most of its sentences are.
 */
export function writtenIn(text: string): AgentLanguage {
  const rest = text.replace(/¿[^?]*\?/g, " ").replace(/¡[^!]*!/g, " ").replace(/["“][^"”]*["”]/g, " ");
  const sentences = rest
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.split(/\s+/).length >= 3);
  if (sentences.length === 0) return "en";
  const langs = sentences.map(guessLanguage);
  if (langs.filter((lang) => lang === "es").length > sentences.length / 2) return "es";
  if (langs.filter((lang) => lang === "fr").length > sentences.length / 2) return "fr";
  return "en";
}
