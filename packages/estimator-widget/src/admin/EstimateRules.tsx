import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import type { ClientError } from "../http.js";
import { describedBy, Field, Loading, Notice, useMounted } from "../parts.js";
import { FEATURE_KEY, hasNaN } from "./helpers.js";
import { NumText } from "./ProductEditor.js";
import type { AdminProduct, EstimateRulesWire, ModifierRuleWire, RecurringRuleWire, SoftwareFeatureRecipeConfig } from "./types.js";
import { AdminFrame, Check, errorSummary, LoadError, Outcome, Panel, useAdminBasics, useAdminTransport, useAdminWords, type AdminChromeProps } from "./ui.js";

/**
 * <EstimateRules> (0.12, estimator 0.10) — what applies to a WHOLE estimate
 * rather than to one line, for a business that sells software features:
 *
 *   Modifiers          a share of the feature work, asked once ("Brand
 *                      styling" 10%–30%, "Fast track" 40%); shown to the
 *                      customer as a line, or spread over the features; asked
 *                      on the website, or added by staff
 *   Base               the product added to every estimate with a feature
 *   Minimum            the least an estimate comes to, and the "starter" at
 *                      that price, with its wording for the website and the quote
 *   Monthly lines      upkeep (a share of the price a year, never below a
 *                      floor a month, with changes included), or a price per
 *                      unit a month that staff add
 *   Terms              the change rate and the warranty the wording names
 *   Website questions  how the software will be used, how many companies
 *
 * The rules save whole, with one Save (`POST {base}/v1/admin/estimate-rules`);
 * the server checks them again and answers them as saved. Wording that names
 * something unknown, or {rate} in the website's wording, is refused in words.
 */

export interface EstimateRulesProps extends AdminChromeProps {
  /** Default true; false shows the rules and offers nothing to change (a viewer). */
  canManage?: boolean;
  /** After a save, with the rules as saved. */
  onSaved?: (rules: EstimateRulesWire) => void;
}

const EMPTY: EstimateRulesWire = {
  modifiers: [],
  baseProductId: null,
  minimum: null,
  recurring: [],
  changeRateCents: null,
  warrantyDays: null,
  askUseType: false,
  askCompanyBand: false,
};

/** What a starter's wording can name (estimator 0.10's `RULE_PLACEHOLDERS`). `{upkeepTerm}` is the care plan's term in the words every surface uses. */
const PLACEHOLDERS = ["price", "rate", "upkeepFloor", "months", "warrantyDays", "requiredBelow", "upkeepTerm"];

/** What stops a save, in one sentence, or null. The server checks again. */
export function rulesProblem(rules: EstimateRulesWire): string | null {
  if (hasNaN(rules)) return "Some numbers aren't numbers yet. Check the fields marked.";
  const keys = new Set<string>();
  for (const [i, m] of rules.modifiers.entries()) {
    const name = m.label.trim() || `Modifier ${i + 1}`;
    if (!m.label.trim()) return `Name modifier ${i + 1}.`;
    if (!m.question.trim()) return `Write the question for "${name}".`;
    if (!FEATURE_KEY.test(m.id)) return `Give "${name}" a short key: lowercase letters, digits and _, starting with a letter.`;
    if (keys.has(m.id)) return "Two modifiers share a key.";
    keys.add(m.id);
    if (!(m.lowBp <= m.pointBp && m.pointBp <= m.highBp)) return `"${name}" must go low ≤ typical ≤ high.`;
  }
  const lineKeys = new Set<string>();
  for (const [i, r] of rules.recurring.entries()) {
    const name = r.label.trim() || `Monthly line ${i + 1}`;
    if (!r.label.trim()) return `Name monthly line ${i + 1}.`;
    if (!FEATURE_KEY.test(r.id)) return `Give "${name}" a short key: lowercase letters, digits and _, starting with a letter.`;
    if (lineKeys.has(r.id)) return "Two monthly lines share a key.";
    lineKeys.add(r.id);
    if (r.kind === "per_unit_monthly" && (!r.unit.one.trim() || !r.unit.many.trim())) return `Say what "${name}" is counted in (one and more than one).`;
  }
  const minimum = rules.minimum;
  if (minimum) {
    if (!minimum.label.trim()) return "Name the minimum (the customer may read it).";
    const starter = minimum.starter;
    if (starter) {
      if (starter.tierKeys.length === 0) return "Name at least one tier a starter is made of.";
      if (!starter.publicWording.trim() || !starter.quoteWording.trim()) return "Write the starter's wording for your website and for the quote.";
      if (/\{rate\}/.test(starter.publicWording)) return "The website's wording can't name {rate}: the change rate is for the quote.";
      for (const wording of [starter.publicWording, starter.quoteWording]) {
        for (const [, name] of wording.matchAll(/\{(\w+)\}/g)) {
          if (!PLACEHOLDERS.includes(name!)) return `"{${name}}" isn't something the wording can name.`;
        }
      }
    }
  }
  return null;
}

/** The tier keys the price book's software features use, for the starter's hint. */
function tierKeysOf(products: readonly AdminProduct[]): string[] {
  const keys = new Set<string>();
  for (const product of products) {
    if (product.recipe !== "software_feature") continue;
    const tiers = (product.recipeConfig as SoftwareFeatureRecipeConfig).tiers;
    if (Array.isArray(tiers)) for (const tier of tiers) if (typeof tier?.key === "string") keys.add(tier.key);
  }
  return [...keys];
}

function freshKey(prefix: string, taken: readonly string[]): string {
  for (let n = taken.length + 1; ; n += 1) if (!taken.includes(`${prefix}_${n}`)) return `${prefix}_${n}`;
}

/** A labelled number in the rules: money, a percentage or a plain count. */
function NumberField({
  id,
  label,
  kind,
  value,
  onValue,
  hint,
  optional,
}: {
  id: string;
  label: string;
  kind: "money" | "percent" | "plain";
  value: number | null;
  onValue: (value: number | null) => void;
  hint?: string;
  optional?: boolean;
}) {
  const error = typeof value === "number" && Number.isNaN(value) ? "Enter a number." : null;
  return (
    <Field id={id} label={label} hint={hint} error={error} optional={optional}>
      <NumText id={id} kind={kind} value={value} onValue={onValue} hint={Boolean(hint)} error={error} />
    </Field>
  );
}

function TextLine({ id, label, value, onChange, hint, maxLength = 200 }: { id: string; label: string; value: string; onChange: (v: string) => void; hint?: string; maxLength?: number }) {
  return (
    <Field id={id} label={label} hint={hint}>
      <input id={id} className="aiew-input" value={value} maxLength={maxLength} aria-describedby={hint ? `${id}-hint` : undefined} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

export function EstimateRules(props: EstimateRulesProps) {
  const transport = useAdminTransport(props.transport, props.baseUrl);
  const basics = useAdminBasics(transport);
  const words = useAdminWords(props);
  const mounted = useMounted();
  const ids = useId();
  const canManage = props.canManage !== false;
  const supported = typeof transport.getEstimateRules === "function" && typeof transport.updateEstimateRules === "function";
  const [saved, setSaved] = useState<EstimateRulesWire | null>(null);
  const [draft, setDraft] = useState<EstimateRulesWire>(EMPTY);
  const [loadError, setLoadError] = useState<ClientError | null>(null);
  const [reload, setReload] = useState(0);
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ClientError | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    if (!supported) return;
    let alive = true;
    setLoadError(null);
    void transport.getEstimateRules!().then((res) => {
      if (!alive) return;
      if (res.ok) {
        setSaved(res.data.rules);
        setDraft(res.data.rules);
      } else setLoadError(res.error);
    });
    void transport.listProducts().then((res) => {
      if (alive && res.ok) setProducts(res.data.products.filter((p) => p.isActive));
    });
    return () => {
      alive = false;
    };
  }, [transport, supported, reload]);

  const dirty = saved !== null && JSON.stringify(draft) !== JSON.stringify(saved);
  const problem = saved ? rulesProblem(draft) : null;
  const change = (patch: Partial<EstimateRulesWire>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setJustSaved(false);
  };
  const setModifier = (i: number, patch: Partial<ModifierRuleWire>) => change({ modifiers: draft.modifiers.map((m, n) => (n === i ? { ...m, ...patch } : m)) });
  const setRecurring = (i: number, patch: Partial<RecurringRuleWire>) =>
    change({ recurring: draft.recurring.map((r, n) => (n === i ? ({ ...r, ...patch } as RecurringRuleWire) : r)) });

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!dirty || busy || problem || !transport.updateEstimateRules) return;
    setBusy(true);
    setError(null);
    const res = await transport.updateEstimateRules(draft);
    if (!mounted.current) return;
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setSaved(res.data.rules);
    setDraft(res.data.rules);
    setJustSaved(true);
    props.onSaved?.(res.data.rules);
  };

  const features = products.filter((p) => p.recipe === "software_feature");
  const knownTiers = tierKeysOf(products);
  const errorText = error ? (error.issues && error.issues.length > 0 ? error.issues.map((i) => i.message).join(" ") : errorSummary(error)) : null;

  let body: ReactNode;
  if (!supported) {
    body = (
      <Notice tone="info" data="rules-unavailable">
        Estimate rules aren&apos;t available on this server yet.
      </Notice>
    );
  } else if (loadError) body = <LoadError error={loadError} onRetry={() => setReload((n) => n + 1)} />;
  else if (!saved) body = <Loading label="Loading the estimate rules…" />;
  else {
    const minimum = draft.minimum;
    const starter = minimum?.starter ?? null;
    body = (
      <form className="aiew-stack" noValidate onSubmit={(event) => void save(event)} data-aiew-rules-form="">
        <fieldset disabled={!canManage} className="aiew-admin-fields aiew-stack">
          <Panel id="modifiers" title="Modifiers" hint="A share of the feature work, asked once per estimate. Several compound, in this order.">
            {draft.modifiers.length === 0 ? <p className="aiew-muted">No modifiers.</p> : null}
            {draft.modifiers.map((m, i) => (
              <fieldset key={i} className="aiew-sub-box" data-aiew-modifier-rule={i}>
                <legend className="aiew-label">{m.label.trim() || `Modifier ${i + 1}`}</legend>
                <div className="aiew-grid2">
                  <TextLine id={`${ids}-m${i}-label`} label="Name" value={m.label} maxLength={80} onChange={(v) => setModifier(i, { label: v })} />
                  <TextLine id={`${ids}-m${i}-key`} label="Key" hint="Lowercase letters, digits and _." value={m.id} maxLength={40} onChange={(v) => setModifier(i, { id: v.trim() })} />
                </div>
                <TextLine id={`${ids}-m${i}-q`} label="The question on your website" value={m.question} onChange={(v) => setModifier(i, { question: v })} />
                <div className="aiew-grid3">
                  <NumberField id={`${ids}-m${i}-low`} label="Low (%)" kind="percent" value={m.lowBp} onValue={(v) => setModifier(i, { lowBp: v ?? 0 })} />
                  <NumberField id={`${ids}-m${i}-point`} label="Typical (%)" kind="percent" value={m.pointBp} onValue={(v) => setModifier(i, { pointBp: v ?? 0 })} />
                  <NumberField id={`${ids}-m${i}-high`} label="High (%)" kind="percent" value={m.highBp} onValue={(v) => setModifier(i, { highBp: v ?? 0 })} />
                </div>
                <Check checked={m.public} onChange={(v) => setModifier(i, { public: v })} label="Ask it on your website (off: staff add it)" />
                <Check checked={m.shownToCustomer} onChange={(v) => setModifier(i, { shownToCustomer: v })} label="Show it to the customer as its own line (off: spread over the features)" />
                <button type="button" className="aiew-btn aiew-btn-secondary aiew-btn-sm" style={{ justifySelf: "start" }} onClick={() => change({ modifiers: draft.modifiers.filter((_, n) => n !== i) })}>
                  Remove {m.label.trim() || `modifier ${i + 1}`}
                </button>
              </fieldset>
            ))}
            <button
              type="button"
              className="aiew-btn aiew-btn-secondary aiew-btn-sm"
              style={{ justifySelf: "start" }}
              disabled={draft.modifiers.length >= 20}
              onClick={() =>
                change({
                  modifiers: [
                    ...draft.modifiers,
                    { id: freshKey("modifier", draft.modifiers.map((m) => m.id)), label: "", question: "", lowBp: 0, pointBp: 0, highBp: 0, shownToCustomer: true, public: true },
                  ],
                })
              }
            >
              Add a modifier
            </button>
          </Panel>

          <Panel id="base" title="Project base" hint="Added to every estimate with a feature, unless a feature brings its own base.">
            <Field id={`${ids}-base`} label="Base product">
              <select id={`${ids}-base`} className="aiew-input" value={draft.baseProductId ?? ""} onChange={(e) => change({ baseProductId: e.target.value || null })}>
                <option value="">None</option>
                {draft.baseProductId && !features.some((p) => p.id === draft.baseProductId) ? <option value={draft.baseProductId}>The product saved before</option> : null}
                {features.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
          </Panel>

          <Panel id="minimum" title="Minimum" hint="The least an estimate comes to. Applied last, after the modifiers.">
            <Check
              checked={minimum !== null}
              onChange={(v) => change({ minimum: v ? { amountCents: 0, label: "Estimate minimum", starter: null } : null })}
              label="Every estimate has a minimum"
            />
            {minimum ? (
              <>
                <div className="aiew-grid2">
                  <NumberField id={`${ids}-min-amount`} label="Minimum ($)" kind="money" value={minimum.amountCents} onValue={(v) => change({ minimum: { ...minimum, amountCents: v ?? 0 } })} />
                  <TextLine id={`${ids}-min-label`} label="What it's called" value={minimum.label} maxLength={80} onChange={(v) => change({ minimum: { ...minimum, label: v } })} />
                </div>
                <Check
                  checked={starter !== null}
                  onChange={(v) =>
                    change({ minimum: { ...minimum, starter: v ? { tierKeys: [], allowsModifiers: false, publicWording: "", quoteWording: "" } : null } })
                  }
                  label="An estimate at the minimum is a starter, with its own wording"
                />
                {starter ? (
                  <div className="aiew-sub-box" data-aiew-starter-rule="">
                    <TextLine
                      id={`${ids}-st-tiers`}
                      label="Tiers a starter is made of"
                      hint={`Their keys, with commas.${knownTiers.length > 0 ? ` Your features use: ${knownTiers.join(", ")}.` : ""}`}
                      value={starter.tierKeys.join(", ")}
                      onChange={(v) =>
                        change({
                          minimum: {
                            ...minimum,
                            starter: {
                              ...starter,
                              tierKeys: v
                                .split(",")
                                .map((k) => k.trim())
                                .filter(Boolean),
                            },
                          },
                        })
                      }
                    />
                    <Check checked={starter.allowsModifiers} onChange={(v) => change({ minimum: { ...minimum, starter: { ...starter, allowsModifiers: v } } })} label="A starter may have modifiers" />
                    <Field id={`${ids}-st-public`} label="On your website" hint="Can name {price}, {upkeepFloor}, {months}, {warrantyDays}, {requiredBelow} and {upkeepTerm} (the care plan's term, in the words the price card uses). Never {rate}.">
                      <textarea
                        id={`${ids}-st-public`}
                        className="aiew-input"
                        rows={3}
                        maxLength={600}
                        value={starter.publicWording}
                        aria-describedby={describedBy(`${ids}-st-public`, true, null)}
                        onChange={(e) => change({ minimum: { ...minimum, starter: { ...starter, publicWording: e.target.value } } })}
                      />
                    </Field>
                    <Field id={`${ids}-st-quote`} label="On the quote" hint="Can name {price}, {rate}, {upkeepFloor}, {months}, {warrantyDays}, {requiredBelow} and {upkeepTerm}.">
                      <textarea
                        id={`${ids}-st-quote`}
                        className="aiew-input"
                        rows={3}
                        maxLength={600}
                        value={starter.quoteWording}
                        aria-describedby={describedBy(`${ids}-st-quote`, true, null)}
                        onChange={(e) => change({ minimum: { ...minimum, starter: { ...starter, quoteWording: e.target.value } } })}
                      />
                    </Field>
                  </div>
                ) : null}
              </>
            ) : null}
          </Panel>

          <Panel id="monthly" title="Monthly lines" hint="Billed every month, outside the one-time price, its tax and its discount.">
            {draft.recurring.length === 0 ? <p className="aiew-muted">No monthly lines.</p> : null}
            {draft.recurring.map((r, i) => (
              <fieldset key={i} className="aiew-sub-box" data-aiew-recurring-rule={r.kind}>
                <legend className="aiew-label">
                  {r.label.trim() || `Monthly line ${i + 1}`} · {r.kind === "percent_of_one_time" ? "a share of the price, on every estimate" : "a price per unit, added by staff"}
                </legend>
                <div className="aiew-grid2">
                  <TextLine id={`${ids}-r${i}-label`} label="Name" value={r.label} maxLength={80} onChange={(v) => setRecurring(i, { label: v })} />
                  <TextLine id={`${ids}-r${i}-key`} label="Key" hint="Lowercase letters, digits and _." value={r.id} maxLength={40} onChange={(v) => setRecurring(i, { id: v.trim() })} />
                </div>
                {r.kind === "percent_of_one_time" ? (
                  <div className="aiew-grid3">
                    <NumberField id={`${ids}-r${i}-yearly`} label="A year (% of the price)" kind="percent" value={r.yearlyBp} onValue={(v) => setRecurring(i, { yearlyBp: v ?? 0 })} />
                    <NumberField id={`${ids}-r${i}-floor`} label="Never below a month ($)" kind="money" value={r.floorMonthlyCents} onValue={(v) => setRecurring(i, { floorMonthlyCents: v ?? 0 })} />
                    <NumberField
                      id={`${ids}-r${i}-hours`}
                      label="Hours of changes included"
                      kind="plain"
                      hint="For each whole floor a month."
                      value={r.includedChangeHoursPerFloor}
                      onValue={(v) => setRecurring(i, { includedChangeHoursPerFloor: v ?? 0 })}
                    />
                    <Check
                      checked={r.afterDiscount === true}
                      onChange={(v) => setRecurring(i, { afterDiscount: v ? true : undefined })}
                      label="Follows the price after a discount (unticked: the price before it)"
                    />
                  </div>
                ) : (
                  <div className="aiew-grid3">
                    <NumberField id={`${ids}-r${i}-each`} label="A month, each ($)" kind="money" value={r.monthlyCentsEach} onValue={(v) => setRecurring(i, { monthlyCentsEach: v ?? 0 })} />
                    <TextLine id={`${ids}-r${i}-one`} label="Counted in (one)" value={r.unit.one} maxLength={40} onChange={(v) => setRecurring(i, { unit: { ...r.unit, one: v } })} />
                    <TextLine id={`${ids}-r${i}-many`} label="Counted in (more than one)" value={r.unit.many} maxLength={40} onChange={(v) => setRecurring(i, { unit: { ...r.unit, many: v } })} />
                  </div>
                )}
                <div className="aiew-grid2">
                  <NumberField id={`${ids}-r${i}-term`} label="First term (months)" kind="plain" optional value={r.termMonths} onValue={(v) => setRecurring(i, { termMonths: v })} />
                  <NumberField
                    id={`${ids}-r${i}-below`}
                    label="Required when the price is under ($)"
                    kind="money"
                    optional
                    hint="Empty: never required."
                    value={r.requiredFirstTermBelowCents}
                    onValue={(v) => setRecurring(i, { requiredFirstTermBelowCents: v })}
                  />
                </div>
                <button type="button" className="aiew-btn aiew-btn-secondary aiew-btn-sm" style={{ justifySelf: "start" }} onClick={() => change({ recurring: draft.recurring.filter((_, n) => n !== i) })}>
                  Remove {r.label.trim() || `monthly line ${i + 1}`}
                </button>
              </fieldset>
            ))}
            <div className="aiew-row">
              <button
                type="button"
                className="aiew-btn aiew-btn-secondary aiew-btn-sm"
                disabled={draft.recurring.length >= 20}
                onClick={() =>
                  change({
                    recurring: [
                      ...draft.recurring,
                      {
                        id: freshKey("upkeep", draft.recurring.map((r) => r.id)),
                        label: "Upkeep",
                        termMonths: 12,
                        requiredFirstTermBelowCents: null,
                        kind: "percent_of_one_time",
                        yearlyBp: 0,
                        floorMonthlyCents: 0,
                        includedChangeHoursPerFloor: 0,
                        auto: true,
                      },
                    ],
                  })
                }
              >
                Add upkeep (a share of the price)
              </button>
              <button
                type="button"
                className="aiew-btn aiew-btn-secondary aiew-btn-sm"
                disabled={draft.recurring.length >= 20}
                onClick={() =>
                  change({
                    recurring: [
                      ...draft.recurring,
                      {
                        id: freshKey("per_unit", draft.recurring.map((r) => r.id)),
                        label: "",
                        termMonths: null,
                        requiredFirstTermBelowCents: null,
                        kind: "per_unit_monthly",
                        monthlyCentsEach: 0,
                        unit: { one: "", many: "" },
                        auto: false,
                      },
                    ],
                  })
                }
              >
                Add a price per unit
              </button>
            </div>
          </Panel>

          <Panel id="terms" title="Changes and warranty" hint="What a starter's wording names: {rate} and {warrantyDays}.">
            <div className="aiew-grid2">
              <NumberField id={`${ids}-rate`} label="Changes are billed at ($ an hour)" kind="money" optional value={draft.changeRateCents} onValue={(v) => change({ changeRateCents: v })} hint="A price, never a cost. Only the quote names it." />
              <NumberField id={`${ids}-warranty`} label="Warranty (days)" kind="plain" optional value={draft.warrantyDays} onValue={(v) => change({ warrantyDays: v })} />
            </div>
          </Panel>

          <Panel id="questions" title="Questions on your website" hint="Asked once per estimate, under what the customer picked.">
            <Check checked={draft.askUseType} onChange={(v) => change({ askUseType: v })} label="Ask how the software will be used (anything but their own business is licensed on the call)" />
            <Check checked={draft.askCompanyBand} onChange={(v) => change({ askCompanyBand: v })} label="Ask how many companies will use it" />
          </Panel>
        </fieldset>

        {canManage ? (
          <div className="aiew-panel">
            <div className="aiew-panel-body">
              <div className="aiew-row">
                <button type="submit" className="aiew-btn aiew-btn-primary" disabled={!dirty || busy || Boolean(problem)} aria-busy={busy || undefined} data-aiew-save-rules="">
                  {busy ? "Saving…" : "Save the rules"}
                </button>
                {dirty ? <span className="aiew-dirty">Unsaved changes</span> : null}
                <Outcome ok={justSaved && !dirty ? "Saved" : null} error={dirty && problem ? problem : errorText} />
              </div>
            </div>
          </div>
        ) : null}
      </form>
    );
  }

  return (
    <AdminFrame chrome={props} basics={basics} data={{ "aiew-rules": saved ? "ready" : loadError ? "error" : "loading" }}>
      <h2 className="aiew-admin-title">Estimate rules</h2>
      <p className="aiew-muted">
        For {words.listTitle.toLowerCase()} made of several features: modifiers, the minimum, the monthly lines and the questions your website asks about the whole project.
      </p>
      {body}
    </AdminFrame>
  );
}
