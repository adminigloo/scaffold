import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { calculateBodyFor, calculateKey, chosenOptionValueIds } from "./answers.js";
import type { EstimatorPublicTransport } from "./client.js";
import { DetailsSection } from "./details.js";
import { Done } from "./done.js";
import { EstimatePriceCard, type EstimatePriceState } from "./estimate-price.js";
import { COMPANY_BAND_CHOICES, COMPANY_BAND_QUESTION, moneyRange, USE_TYPE_CHOICES, USE_TYPE_QUESTION } from "./estimate-words.js";
import { CustomerFields, RadioChips, Stepper } from "./fields.js";
import {
  buildSubmitBody,
  EMPTY_DETAILS,
  firstInvalidField,
  mapSubmitIssues,
  validateDetails,
  type DetailsErrors,
  type DetailsField,
  type DetailsValues,
} from "./form.js";
import { formatModifier, friendlyError } from "./format.js";
import { CheckIcon, headingTag, Notice, useMounted, useStepFocus } from "./parts.js";
import { wait } from "./transport.js";
import type {
  CalculateBody,
  CalculateEstimateBody,
  CustomerCompanyBand,
  CustomerInputs,
  ModifierAnswer,
  PublicConfig,
  PublicEstimatePrice,
  PublicProduct,
  SubmitResponse,
  UseType,
  WireIssue,
} from "./types.js";

/**
 * The multi-item flow (0.12, `<EstimateTool multiItem>`; estimator 0.10): one
 * estimate for several things, priced together.
 *
 *   what       every feature (and add-on) the customer needs, as toggles
 *   a card     per thing picked: how far it should go (its tiers, in the
 *              business's words: "Stock: switched on as built",
 *              "Tailored: your labels, settings and roles", "Extended: new
 *              screens or logic"), its counts, "Not sure" wherever the business
 *              offers it, and Remove
 *   project    the estimate's own questions, when the business asks them:
 *              each modifier ("Do you want a custom design?"), how the
 *              software will be used, how many companies
 *   price      `POST {base}/v1/calculate-estimate`, 300 ms after the last
 *              change: each line with its working in words, the one-time
 *              price, the monthly lines (and whether the first term is
 *              required), the starter's terms
 *   details    the same form as the single flow; the lead is every line
 *
 * THE WIDGET DOES NO ARITHMETIC, and never holds an hour, a rate, a cost or a
 * margin: it sends what the customer answered and shows what the server
 * worked out. A product the business adds to every estimate itself (stage
 * "base", the project base) isn't offered: the server adds it, and it shows
 * on the price as a line.
 */

interface ItemAnswers {
  values: CustomerInputs;
  quantity: number | null;
  /** Option id → value id. */
  choices: Record<string, string>;
}

type ModifierChoice = "yes" | "no" | "not_sure";

function startAnswers(product: PublicProduct): ItemAnswers {
  const choices: Record<string, string> = {};
  const ids = chosenOptionValueIds(product, null);
  for (const option of product.options) {
    const id = ids.find((value) => option.values.some((v) => v.id === value));
    if (id) choices[option.id] = id;
  }
  return { values: {}, quantity: 1, choices };
}

/** The server's issues about one line's answers (`["items", 2, "inputs", "tier"]`), by product. */
function itemIssues(issues: readonly WireIssue[] | undefined, products: readonly PublicProduct[]): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const issue of issues ?? []) {
    const [top, index, inputs, key] = issue.path;
    if (top !== "items" || typeof index !== "number" || inputs !== "inputs" || typeof key !== "string") continue;
    const product = products[index];
    if (!product) continue;
    const own = (out[product.id] ??= {});
    if (!own[key]) own[key] = issue.message;
  }
  return out;
}

export interface MultiItemFlowProps {
  config: PublicConfig;
  transport: EstimatorPublicTransport;
  locale: string;
  /** The flow's id prefix. */
  ids: string;
  /** The title's heading level: sections are one down, each card two. */
  level: number;
  /** The title and intro, drawn by the tool. */
  header: ReactNode;
  /** Starts picked. */
  presetId: string | null;
  /** With `presetId`: offer only it. */
  lockProduct: boolean;
  bookHref?: string;
  poweredBy?: boolean;
  onSubmitted?: (result: SubmitResponse) => void;
  onEstimatePriceChange?: (price: PublicEstimatePrice | null) => void;
  /** Saved (true) or not, for the root's `data-aiew-tool`. */
  onDone: (done: boolean) => void;
  /** The business has estimate rules (its config has `estimate`): its estimates are only ever priced as a whole. */
  composed?: boolean;
}

export function MultiItemFlow(props: MultiItemFlowProps) {
  const { config, transport, locale, ids, level } = props;
  const mounted = useMounted();
  const Section = headingTag(level + 1);
  const Card = headingTag(level + 2);

  // ---- what is offered, and what is picked ----------------------------------
  const preset = props.presetId ? config.products.find((p) => p.id === props.presetId) : undefined;
  const offered = useMemo(
    () => (props.lockProduct && preset ? [preset] : config.products.filter((p) => p.stage !== "base")),
    [config.products, props.lockProduct, preset],
  );
  const features = offered.filter((p) => p.stage !== "addon");
  const addons = offered.filter((p) => p.stage === "addon");
  const [picked, setPicked] = useState<string[]>(() => (preset && preset.stage !== "base" ? [preset.id] : []));
  const [answers, setAnswers] = useState<Record<string, ItemAnswers>>({});
  // In the business's order, whatever order they were picked in: the server lists them by stage anyway.
  const pickedProducts = offered.filter((p) => picked.includes(p.id));
  const chipRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const answersOf = (product: PublicProduct): ItemAnswers => answers[product.id] ?? startAnswers(product);
  const setItem = (product: PublicProduct, patch: Partial<ItemAnswers>) =>
    setAnswers((current) => ({ ...current, [product.id]: { ...(current[product.id] ?? startAnswers(product)), ...patch } }));

  // ---- the estimate's own questions ------------------------------------------
  const questions = config.estimate ?? null;
  const [modifierAnswers, setModifierAnswers] = useState<Record<string, ModifierChoice>>({});
  const [useType, setUseType] = useState<UseType | null>(null);
  const [band, setBand] = useState<CustomerCompanyBand | null>(null);
  const modifiers: ModifierAnswer[] = (questions?.modifiers ?? []).flatMap((m) => {
    const answer = modifierAnswers[m.id];
    return answer === "yes" || answer === "not_sure" ? [{ id: m.id, answer }] : [];
  });

  // ---- the request ------------------------------------------------------------
  const items: CalculateBody[] = pickedProducts.map((product) => {
    const a = answersOf(product);
    return calculateBodyFor(product, { inputs: a.values, quantity: a.quantity, optionValueIds: Object.values(a.choices) });
  });
  const body: CalculateEstimateBody = {
    items,
    ...(modifiers.length > 0 ? { modifiers } : {}),
    ...(questions?.askUseType && useType ? { useType } : {}),
    ...(questions?.askCompanyBand && band ? { customerCompanyBand: band } : {}),
  };
  const priceKey = JSON.stringify([items.map(calculateKey), body.modifiers ?? [], body.useType ?? null, body.customerCompanyBand ?? null]);

  // ---- the price ---------------------------------------------------------------
  const [priceState, setPriceState] = useState<EstimatePriceState>({ status: "idle" });
  const [lastPrice, setLastPrice] = useState<PublicEstimatePrice | null>(null);
  const [loading, setLoading] = useState(false);
  const [everPriced, setEverPriced] = useState(false);
  const [missing, setMissing] = useState<Record<string, string[]>>({});
  const [itemErrors, setItemErrors] = useState<Record<string, Record<string, string>>>({});
  const requestId = useRef(0);
  const canPrice = typeof transport.calculateEstimate === "function";

  // ---- the details form and the result -------------------------------------
  const [details, setDetails] = useState<DetailsValues>(EMPTY_DETAILS);
  const [detailErrors, setDetailErrors] = useState<DetailsErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<SubmitResponse | null>(null);
  const formShownAt = useRef<number | null>(null);
  const firedFor = useRef<string | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const doneRef = useStepFocus<HTMLHeadingElement>(focusTick);
  const startRef = useRef<HTMLHeadingElement | null>(null);

  const shownPrice = priceState.status === "priced" ? priceState.price : null;
  const priceChange = useRef(props.onEstimatePriceChange);
  priceChange.current = props.onEstimatePriceChange;
  useEffect(() => {
    priceChange.current?.(shownPrice);
  }, [shownPrice]);

  const { onDone } = props;
  useEffect(() => {
    onDone(result !== null);
  }, [result, onDone]);

  useEffect(() => {
    if (result) return;
    if (items.length === 0) {
      requestId.current += 1;
      setLoading(false);
      setMissing({});
      setPriceState({ status: "idle" });
      return;
    }
    const calculate = transport.calculateEstimate;
    if (!calculate) return;
    const id = ++requestId.current;
    const asked = pickedProducts;
    setLoading(true);
    const timer = setTimeout(() => {
      void calculate.call(transport, body).then((res) => {
        // An answer to a question the customer has since changed is ignored.
        if (id !== requestId.current || !mounted.current) return;
        setLoading(false);
        if (!res.ok) {
          const mapped = itemIssues(res.error.issues, asked);
          if (Object.keys(mapped).length > 0) {
            setItemErrors(mapped);
            setPriceState({ status: "error", message: "Check the answers above." });
          } else if (res.error.code === "estimates_closed") {
            setPriceState({ status: "error", message: friendlyError(res.error, "calculate") });
          } else {
            setPriceState({ status: "error", message: "We couldn't update the price. Check your connection." });
          }
          return;
        }
        setItemErrors({});
        const answer = res.data;
        if (answer.status === "priced" && answer.price) {
          setMissing({});
          setPriceState({ status: "priced", price: answer.price });
          setLastPrice(answer.price);
          setEverPriced(true);
          return;
        }
        const still: Record<string, string[]> = {};
        for (const entry of answer.missing) {
          const product = asked[entry.index];
          if (product) still[product.id] = entry.keys;
        }
        setMissing(still);
        // Nothing missing but nothing to price ("Pick at least one feature…"): the server's words.
        setPriceState(answer.message ? { status: "needs_inputs", message: answer.message } : { status: "needs_inputs" });
      });
    }, 300);
    return () => clearTimeout(timer);
    // `priceKey` stands for everything the price depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [priceKey, transport, result]);

  // ---- editing ------------------------------------------------------------------
  const toggle = (product: PublicProduct) => {
    setPicked((current) => (current.includes(product.id) ? current.filter((id) => id !== product.id) : [...current, product.id]));
  };
  const remove = (product: PublicProduct) => {
    setPicked((current) => current.filter((id) => id !== product.id));
    // The card and its button are gone: focus goes back to the product's toggle.
    chipRefs.current[product.id]?.focus();
  };
  const onFields = (product: PublicProduct, next: CustomerInputs, changed: string[]) => {
    const current = answersOf(product).values;
    const merged = { ...current };
    for (const key of changed) merged[key] = next[key] ?? null;
    setItem(product, { values: merged });
    if (changed.some((key) => itemErrors[product.id]?.[key])) {
      setItemErrors((all) => {
        const own = { ...(all[product.id] ?? {}) };
        for (const key of changed) delete own[key];
        return { ...all, [product.id]: own };
      });
    }
  };

  // ---- submit -------------------------------------------------------------------
  const showDetails = everPriced && pickedProducts.length > 0;
  useEffect(() => {
    if (showDetails && formShownAt.current === null) formShownAt.current = Date.now();
  }, [showDetails]);

  const updateDetail = (field: keyof DetailsValues, value: string) => {
    setDetails((current) => ({ ...current, [field]: value }));
    if (field !== "website" && detailErrors[field as DetailsField]) {
      setDetailErrors((current) => {
        const next = { ...current };
        delete next[field as DetailsField];
        return next;
      });
    }
  };
  const focusField = (field: DetailsField | null) => {
    if (field && typeof document !== "undefined") document.getElementById(`${ids}-${field}`)?.focus();
  };

  const submit = async (event: FormEvent | null) => {
    event?.preventDefault();
    if (submitting) return;
    const errors = validateDetails(details);
    setDetailErrors(errors);
    if (Object.keys(errors).length > 0) {
      setSubmitError(null);
      focusField(firstInvalidField(errors));
      return;
    }
    if (pickedProducts.length === 0) {
      setSubmitError("Pick what you need first.");
      return;
    }
    if (priceState.status !== "priced") {
      setSubmitError(
        priceState.status === "needs_inputs" && priceState.message ? priceState.message : "Answer the questions above to see your price first.",
      );
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    const shownAt = formShownAt.current ?? Date.now();
    const floor = config.minFillMs;
    // Until the CLOCK says the floor has passed (as the single flow).
    if (floor > 0) {
      for (let elapsed = Date.now() - shownAt; elapsed < floor; elapsed = Date.now() - shownAt) await wait(floor - elapsed);
    }
    const res = await transport.submit(
      buildSubmitBody({
        values: details,
        items,
        photoIds: [],
        fillMs: Date.now() - shownAt,
        estimate: { modifiers, useType: body.useType ?? null, customerCompanyBand: body.customerCompanyBand ?? null },
      }),
    );
    if (!mounted.current) return;
    setSubmitting(false);
    if (res.ok) {
      setResult(res.data);
      setFocusTick((n) => n + 1);
      if (firedFor.current !== res.data.estimateId) {
        firedFor.current = res.data.estimateId;
        props.onSubmitted?.(res.data);
      }
      return;
    }
    const error = res.error;
    if (error.code === "invalid") {
      const mapped = mapSubmitIssues(error.issues);
      setDetailErrors(mapped.details);
      const lines = itemIssues(error.issues, pickedProducts);
      if (Object.keys(lines).length > 0) setItemErrors(lines);
      setSubmitError(friendlyError(error, "submit"));
      focusField(firstInvalidField(mapped.details));
      return;
    }
    setSubmitError(friendlyError(error, "submit"));
  };

  const startOver = () => {
    setPicked([]);
    setAnswers({});
    setModifierAnswers({});
    setUseType(null);
    setBand(null);
    setResult(null);
    setDetails(EMPTY_DETAILS);
    setDetailErrors({});
    setSubmitError(null);
    setPriceState({ status: "idle" });
    setLastPrice(null);
    setEverPriced(false);
    setMissing({});
    setItemErrors({});
    formShownAt.current = null;
    // Back to the first question, once it's on the screen again.
    setTimeout(() => startRef.current?.focus(), 0);
  };

  // ---- render ---------------------------------------------------------------------
  if (result) {
    const money = lastPrice ? { currency: lastPrice.currency, locale } : null;
    return (
      <Done
        result={result}
        config={config}
        locale={locale}
        price={null}
        name={details.name}
        photoCount={0}
        bookHref={props.bookHref}
        headingRef={doneRef}
        level={level}
        onStartOver={startOver}
        poweredBy={props.poweredBy}
        confirmLine="They'll get in touch to confirm the price and the details, usually on a short call."
        bookLabel="Book a call"
        {...(lastPrice?.onCall === "all"
          ? { amount: { text: "Priced on the call" } }
          : lastPrice?.onCall === "part"
            ? { amount: { suffix: ", for the parts priced here" } }
            : {})}
        recap={
          lastPrice && money ? (
            <>
              {lastPrice.onCallNote ? (
                <p className="aiew-tax" data-aiew-recap-on-call="">
                  {lastPrice.onCallNote}
                </p>
              ) : null}
              {lastPrice.taxNote ? <p className="aiew-tax">{lastPrice.taxNote}</p> : null}
              {lastPrice.recurring.map((line, i) => (
                <p key={`${i}:${line.label}`} className="aiew-tax" data-aiew-recap-monthly="">
                  {line.label}: {moneyRange(line.monthlyLow, line.monthlyHigh, money.currency, money.locale)} a month
                </p>
              ))}
            </>
          ) : null
        }
      />
    );
  }

  const pickChips = (products: readonly PublicProduct[], labelledBy: string, data: string) => (
    <div className="aiew-chips" role="group" aria-labelledby={labelledBy} data-aiew-pick={data}>
      {products.map((product) => (
        <button
          key={product.id}
          ref={(el) => {
            chipRefs.current[product.id] = el;
          }}
          type="button"
          className="aiew-chip"
          aria-pressed={picked.includes(product.id)}
          data-value={product.id}
          onClick={() => toggle(product)}
        >
          <CheckIcon className="aiew-chip-check" />
          <span>{product.name}</span>
        </button>
      ))}
    </div>
  );

  const chipsFor = (labelledBy: string, choices: ReadonlyArray<{ value: string; label: string }>, value: string | null, onChange: (value: string) => void, data: string) => (
    <RadioChips labelledBy={labelledBy} choices={choices} value={value} onChange={onChange} data={data} />
  );

  return (
    <>
      {props.header}

      <section className="aiew-section" aria-labelledby={`${ids}-what`} data-aiew-picker="">
        <Section className="aiew-h3" id={`${ids}-what`} ref={startRef} tabIndex={-1}>
          What do you need?
        </Section>
        <p className="aiew-desc">Pick everything you&apos;d like priced. You can add or remove things at any time.</p>
        {addons.length > 0 && features.length > 0 ? (
          <>
            <span className="aiew-group-label" id={`${ids}-features`}>
              Features
            </span>
            {pickChips(features, `${ids}-features`, "features")}
            <span className="aiew-group-label" id={`${ids}-addons`}>
              Add-ons
            </span>
            {pickChips(addons, `${ids}-addons`, "addons")}
          </>
        ) : (
          pickChips(offered, `${ids}-what`, "all")
        )}
      </section>

      {!canPrice ? (
        <Notice tone="error" data="no-estimate-pricing">
          {props.composed
            ? "This business prices each estimate as a whole, and this page can't do that yet. Get in touch for a price."
            : "This page can't price several things together yet. Pick one thing at a time, or get in touch for a price."}
        </Notice>
      ) : null}

      {pickedProducts.map((product) => {
        const a = answersOf(product);
        const cardId = `${ids}-item-${product.id}`;
        const still = priceState.status === "needs_inputs" && !loading ? (missing[product.id] ?? []) : [];
        const stillLabels = still.map((key) => product.fields.find((f) => f.key === key)?.label ?? null).filter((label): label is string => Boolean(label));
        return (
          <section key={product.id} className="aiew-pick-card" aria-labelledby={`${cardId}-title`} data-aiew-item={product.id}>
            <div className="aiew-pick-head">
              <Card className="aiew-h3" id={`${cardId}-title`}>
                {product.name}
              </Card>
              <button type="button" className="aiew-btn aiew-btn-secondary aiew-btn-sm" aria-label={`Remove ${product.name}`} onClick={() => remove(product)} data-aiew-remove={product.id}>
                Remove
              </button>
            </div>
            {product.description ? <p className="aiew-desc">{product.description}</p> : null}
            {!product.isEstimatable ? <p className="aiew-desc">This one is priced on a call. Leave your details and we&apos;ll talk it through.</p> : null}
            {product.isEstimatable && product.fields.length > 0 ? (
              <CustomerFields
                fields={product.fields}
                values={a.values}
                onChange={(next, changed) => onFields(product, next, changed)}
                errors={itemErrors[product.id] ?? {}}
              />
            ) : null}
            {product.isEstimatable && product.quantity ? (
              <div className="aiew-field" data-aiew-field="quantity">
                <label className="aiew-label" htmlFor={`${cardId}-qty`}>
                  {product.quantity.label}
                </label>
                <Stepper id={`${cardId}-qty`} label={product.quantity.label} value={a.quantity} min={1} max={product.quantity.max} onValue={(quantity) => setItem(product, { quantity })} />
              </div>
            ) : null}
            {product.isEstimatable && product.options.length > 0
              ? product.options.map((option) => (
                  <div key={option.id} className="aiew-stack-sm">
                    <span className="aiew-group-label" id={`${cardId}-opt-${option.id}`}>
                      {option.name}
                    </span>
                    <RadioChips
                      labelledBy={`${cardId}-opt-${option.id}`}
                      choices={option.values.map((v) => ({
                        value: v.id,
                        label: v.label,
                        ...(v.priceModifier !== 0 ? { extra: formatModifier(v.priceModifier, config.currency, locale) } : {}),
                      }))}
                      value={a.choices[option.id] ?? null}
                      onChange={(valueId) => setItem(product, { choices: { ...a.choices, [option.id]: valueId } })}
                    />
                  </div>
                ))
              : null}
            {stillLabels.length > 0 ? (
              <p className="aiew-hint" data-aiew-missing={product.id}>
                Still to answer: {stillLabels.join("; ")}
              </p>
            ) : null}
          </section>
        );
      })}

      {questions && pickedProducts.length > 0 ? (
        <section className="aiew-section" aria-labelledby={`${ids}-project`} data-aiew-estimate-questions="">
          <Section className="aiew-h3" id={`${ids}-project`}>
            About the whole project
          </Section>
          {questions.modifiers.map((m) => (
            <div key={m.id} className="aiew-field" data-aiew-modifier={m.id}>
              <span className="aiew-label" id={`${ids}-mod-${m.id}`}>
                {m.question}
              </span>
              {chipsFor(
                `${ids}-mod-${m.id}`,
                [
                  { value: "yes", label: "Yes" },
                  { value: "no", label: "No" },
                  { value: "not_sure", label: "Not sure" },
                ],
                modifierAnswers[m.id] ?? null,
                (value) => setModifierAnswers((current) => ({ ...current, [m.id]: value as ModifierChoice })),
                `modifier-${m.id}`,
              )}
            </div>
          ))}
          {questions.askUseType ? (
            <div className="aiew-field" data-aiew-use-type="">
              <span className="aiew-label" id={`${ids}-use`}>
                {USE_TYPE_QUESTION}
              </span>
              {chipsFor(`${ids}-use`, USE_TYPE_CHOICES, useType, (value) => setUseType(value as UseType), "use-type")}
            </div>
          ) : null}
          {questions.askCompanyBand ? (
            <div className="aiew-field" data-aiew-company-band="">
              <span className="aiew-label" id={`${ids}-band`}>
                {COMPANY_BAND_QUESTION}
              </span>
              {chipsFor(`${ids}-band`, COMPANY_BAND_CHOICES, band, (value) => setBand(value as CustomerCompanyBand), "company-band")}
            </div>
          ) : null}
        </section>
      ) : null}

      {canPrice ? <EstimatePriceCard state={priceState} previous={lastPrice} loading={loading} locale={locale} /> : null}

      {showDetails ? (
        <DetailsSection
          ids={ids}
          heading={Section}
          values={details}
          errors={detailErrors}
          onChange={updateDetail}
          onSubmit={(event) => void submit(event)}
          submitError={submitError}
          submitting={submitting}
          emailsEnabled={config.emailsEnabled}
          businessName={config.businessName}
        />
      ) : null}

      {props.poweredBy ? <p className="aiew-powered">Powered by AdminIgloo</p> : null}
    </>
  );
}
