import {
  isPhotoRefusal,
  photoCentsText,
  photoOutcomeLabel,
  shortNetworkKey,
  type PhotoEstimatesReport as Report,
} from "__SCOPE__/estimator";
import { Badge, Card, CardHeader, EmptyState, StatCard, Table, TBody, TD, TH, THead, TR } from "@/components/ui";

/**
 * THE PHOTO-ESTIMATES SCREEN'S BODY (create-app 0.45, __SCOPE__/estimator 0.8):
 * what reading customers' photos has cost and who has been asking, from
 * `photoEstimatesReport`. Presentational, so both screens draw it the same:
 * the business's /admin/estimator/photos and each company's
 * /app/estimates/photos. The page reads the report and checks who may see it.
 *
 *   Today          spend against the day's budget, readings, and requests
 *                  refused (by the rate limit, a visitor's daily limit, or the
 *                  budget). The budget resets at midnight UTC.
 *   Last 7 days    the same, a row a day, today first.
 *   Networks today each visitor's key for today (a salted hash, never the
 *                  address) with its requests, refusals and coarse place. Keys
 *                  are cleared after their day, so there is no weekly view.
 *   Latest         the newest requests, how each ended.
 *
 * Times are UTC, the package's day.
 */
export function PhotoEstimatesReport({
  report,
  productNames,
}: {
  readonly report: Report;
  /** Product id → name, for the latest requests. */
  readonly productNames: Readonly<Record<string, string>>;
}) {
  const today = report.today;
  const refused = today.refusedByRateLimit + today.refusedByVisitorLimit + today.refusedByBudget;
  const share = today.capMicros > 0 ? Math.floor((today.spentMicros / today.capMicros) * 100) : 0;
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="photos-today">
        <h2 id="photos-today" className="mb-3 text-base font-semibold text-ink">
          Today (UTC)
        </h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard
            label="Spent on photo reading"
            value={`${photoCentsText(today.spentMicros)}¢`}
            detail={today.capMicros > 0 ? `${share}% of today's ${photoCentsText(today.capMicros)}¢ budget` : "No budget set: reading is off"}
          />
          <StatCard
            label="Photos read"
            value={String(today.tenants.reduce((sum, t) => sum + t.read, 0))}
            detail={`${today.tenants.reduce((sum, t) => sum + t.readings, 0)} sent to the model`}
          />
          <StatCard
            label="Requests refused"
            value={String(refused)}
            detail={`${today.refusedByRateLimit} too many, ${today.refusedByVisitorLimit} at a visitor's limit, ${today.refusedByBudget} at the budget`}
          />
        </div>
      </section>

      <Card>
        <CardHeader title="Last 7 days" hint="Spend comes from the readings themselves; requests from the log." />
        <Table>
          <THead>
            <TR>
              <TH>Day</TH>
              <TH className="text-right">Spent</TH>
              <TH className="text-right">Read</TH>
              <TH className="text-right">Requests</TH>
              <TH className="text-right">Refused</TH>
              <TH className="text-right">Bot-like</TH>
            </TR>
          </THead>
          <TBody>
            {report.days.map((day) => (
              <TR key={day.day}>
                <TD>{day.day}</TD>
                <TD className="text-right tabular-nums">{photoCentsText(day.spentMicros)}¢</TD>
                <TD className="text-right tabular-nums">
                  {day.read} of {day.readings}
                </TD>
                <TD className="text-right tabular-nums">{day.requests}</TD>
                <TD className="text-right tabular-nums">{day.refused}</TD>
                <TD className="text-right tabular-nums">{day.botLike}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>

      <Card>
        <CardHeader title="Networks today" hint="Each is a visitor's key under today's random salt, never an address. Cleared after the day." />
        {report.networksToday.length === 0 ? (
          <p className="px-4 py-6 text-sm text-ink-muted">No photo requests yet today.</p>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Network</TH>
                <TH>Where</TH>
                <TH className="text-right">Requests</TH>
                <TH className="text-right">Refused</TH>
                <TH className="text-right">Bot-like</TH>
                <TH>Last seen</TH>
              </TR>
            </THead>
            <TBody>
              {report.networksToday.map((network) => (
                <TR key={`${network.tenantId}:${network.networkKey}`}>
                  <TD className="font-mono text-xs">{shortNetworkKey(network.networkKey)}</TD>
                  <TD>{network.place ?? "Unknown"}</TD>
                  <TD className="text-right tabular-nums">{network.requests}</TD>
                  <TD className="text-right tabular-nums">{network.refused}</TD>
                  <TD className="text-right tabular-nums">{network.botLike}</TD>
                  <TD className="tabular-nums">{utcTime(network.lastSeen)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      {report.latest.length === 0 ? (
        <EmptyState title="No photo requests yet">
          When a customer adds a photo on the estimate page and asks for it to be read, the request is listed here: when, for which product,
          and how it ended. Kept for 30 days.
        </EmptyState>
      ) : (
        <Card>
          <CardHeader title="Latest requests" hint="Kept for 30 days. Never the photo, never anything the customer typed." />
          <Table>
            <THead>
              <TR>
                <TH>When (UTC)</TH>
                <TH>Product</TH>
                <TH>How it ended</TH>
                <TH>Where</TH>
                <TH>Network</TH>
              </TR>
            </THead>
            <TBody>
              {report.latest.map((request) => (
                <TR key={request.id}>
                  <TD className="tabular-nums whitespace-nowrap">{utcDateTime(request.at)}</TD>
                  <TD>{request.productId ? (productNames[request.productId] ?? "A removed product") : "—"}</TD>
                  <TD>
                    <Badge tone={isPhotoRefusal(request.outcome) ? "warn" : request.outcome === "read" ? "ok" : "neutral"}>
                      {photoOutcomeLabel(request.outcome)}
                    </Badge>
                    {request.botLike ? <span className="ml-2 text-xs text-ink-muted">bot-like</span> : null}
                  </TD>
                  <TD>{request.place ?? "Unknown"}</TD>
                  <TD className="font-mono text-xs">{shortNetworkKey(request.networkKey)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
    </div>
  );
}

const TIME = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const DATE_TIME = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

function utcTime(at: Date): string {
  return TIME.format(at);
}

function utcDateTime(at: Date): string {
  return DATE_TIME.format(at);
}
