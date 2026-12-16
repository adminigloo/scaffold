import type { PostEdit, UploadedMedia } from "../types.js";
import type { CalendarWire, CardFormatSet, ComposeWire, QueueWire, ResultsWire, SocialPreferences } from "../wire.js";
import type { MetricField, MetricTime } from "../results.js";
import type { ActionResult, QueueActions } from "./PostCard.js";

/**
 * THE SCREENS' WAY TO THE HANDLER (social 0.1): plain fetches to the routes
 * of @adminigloo/social/server's handler, wherever the app mounted it
 * (`baseUrl`: "/api/app/{company id}/posts", "/api/admin/posts"). Every
 * refusal comes back as the server's own sentence (`{ error }`), never a
 * throw, so a card shows "Paste the post's own link" rather than a stack.
 */

type Answer<T> = { readonly ok: true; readonly body: T } | { readonly ok: false; readonly message: string };

/** A sentence for an answer that isn't the handler's own (a proxy's page, a timeout), by its status. */
function statusWords(status: number): string {
  if (status === 401) return "You're signed out. Sign in again, then try that again.";
  if (status === 403) return "You don't have permission to do that.";
  if (status === 404) return "That isn't here any more. Reload the page.";
  if (status === 409) return "That post has changed. Reload the page.";
  if (status === 413) return "That's too much to send at once.";
  if (status === 429) return "Too many tries. Wait a minute and try again.";
  if (status === 502 || status === 503) return "The site isn't answering right now. Try again in a minute.";
  if (status === 504) return "The site took too long to answer. Try again.";
  return "That didn't work. Try again.";
}

async function call<T>(fetcher: typeof fetch, url: string, init?: RequestInit): Promise<Answer<T>> {
  let res: Response;
  try {
    res = await fetcher(url, { cache: "no-store", credentials: "same-origin", ...init, headers: { ...(init?.body ? { "content-type": "application/json" } : {}), ...(init?.headers ?? {}) } });
  } catch {
    return { ok: false, message: "We couldn't reach the server. Check your internet connection and try again." };
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    const message = (body as { error?: { message?: unknown } } | null)?.error?.message;
    return { ok: false, message: typeof message === "string" && message ? message : statusWords(res.status) };
  }
  return { ok: true, body: body as T };
}

export interface SocialClient {
  /** The queue as the page shows it. Throws with a sentence when it can't be read. */
  readonly queue: () => Promise<QueueWire>;
  /** Every card format, as samples: in one of the app's looks (social 0.7), or in none. */
  readonly cardFormats: (look?: string | null) => Promise<readonly CardFormatSet[]>;
  /** What the cards' buttons do, the Look picker's included. */
  readonly actions: Required<QueueActions>;
  /** A post from a person's own facts, for today or (social 0.10) a later day. */
  readonly compose: (input: { readonly facts: string; readonly link: string; readonly hashtags?: string; readonly day?: string }) => Promise<ActionResult | { readonly written: ComposeWire }>;
  /** Every post on a run of days, for the calendar (social 0.10). Throws with a sentence when it can't be read. */
  readonly calendar: (from: string, to: string) => Promise<CalendarWire>;
  /** This person's choices for the screen, kept to their account (social 0.10). */
  readonly savePreferences: (preferences: SocialPreferences) => Promise<ActionResult>;
  /** What worked: the posts that went out in the last `days` days (social 0.11). Throws with a sentence when it can't be read. */
  readonly results: (days?: number) => Promise<ResultsWire>;
  /** The posting session's list (JSON), for a link. */
  readonly approvedUrl: string;
}

export function createSocialClient(baseUrl: string, fetcher: typeof fetch = (input, init) => fetch(input, init)): SocialClient {
  const base = baseUrl.replace(/\/+$/, "");
  const post = (path: string, body: unknown) => call<unknown>(fetcher, `${base}/v1/admin/${path}`, { method: "POST", body: JSON.stringify(body) });
  const done = (answer: Answer<unknown>): ActionResult => (answer.ok ? undefined : { error: answer.message });
  const id = (value: string) => encodeURIComponent(value);
  return {
    approvedUrl: `${base}/v1/admin/approved`,
    async queue() {
      const answer = await call<QueueWire>(fetcher, `${base}/v1/admin/posts`);
      if (!answer.ok) throw new Error(answer.message);
      return answer.body;
    },
    async cardFormats(look) {
      const answer = await call<{ sets: readonly CardFormatSet[] }>(fetcher, `${base}/v1/admin/card-formats${look ? `?look=${encodeURIComponent(look)}` : ""}`);
      if (!answer.ok) throw new Error(answer.message);
      return answer.body.sets ?? [];
    },
    actions: {
      save: async (postId: string, edit: PostEdit) => done(await post(`posts/${id(postId)}`, edit)),
      approve: async (ids: string[]) => done(await post("approve", { ids })),
      markPosted: async (postId: string, url: string) => done(await post(`posts/${id(postId)}/posted`, { url })),
      skip: async (postId: string) => done(await post(`posts/${id(postId)}/skip`, {})),
      restyle: async (postId: string, look: string) => done(await post(`posts/${id(postId)}/look`, { look })),
      setMedia: async (postId: string, media: UploadedMedia) => done(await post(`posts/${id(postId)}/media`, { media })),
      restoreCards: async (postId: string) => done(await post(`posts/${id(postId)}/cards`, {})),
      reschedule: async (postId: string, day: string) => done(await post(`posts/${id(postId)}/day`, { day })),
      saveMetrics: async (postId: string, at: MetricTime, numbers: Readonly<Partial<Record<MetricField, number>>>) => done(await post(`posts/${id(postId)}/metrics`, { at, ...numbers })),
    },
    async results(days = 90) {
      const answer = await call<ResultsWire>(fetcher, `${base}/v1/admin/results?days=${days}`);
      if (!answer.ok) throw new Error(answer.message);
      return answer.body;
    },
    async calendar(from, to) {
      const answer = await call<CalendarWire>(fetcher, `${base}/v1/admin/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      if (!answer.ok) throw new Error(answer.message);
      return answer.body;
    },
    savePreferences: async (preferences) => done(await post("preferences", preferences)),
    async compose(input) {
      const answer = await call<ComposeWire>(fetcher, `${base}/v1/admin/compose`, {
        method: "POST",
        body: JSON.stringify({ facts: input.facts, link: input.link, hashtags: input.hashtags ?? "", ...(input.day ? { day: input.day } : {}) }),
      });
      return answer.ok ? { written: answer.body } : { error: answer.message };
    },
  };
}
