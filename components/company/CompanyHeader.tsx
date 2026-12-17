import { fiscalYearEndMonth, formatPct, formatPrice, formatSignedNumber, formatSignedPct } from "@/lib/research/format";

export type CompanyHeaderProps = {
  symbol: string;
  name: string;
  exchange: string | null;
  sector: string | null;
  fiscalYearEnd: string | null;
  quote: { price: number; change: number; changePct: number; asOf: number } | null;
  range52: { low: number; high: number } | null;
  range52Through?: string | null;
  nextEarnings: { date: string; hour: "bmo" | "amc" | "dmh" | null } | null;
  // The newest 10-K or 10-Q, which the figures on the page run through.
  filing?: { form: string; filed: string; reportDate: string } | null;
};

const NEW_YORK = "America/New_York";
const HOUR_WORDS = { bmo: "before the open", amc: "after the close", dmh: "during market hours" } as const;
const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const THROUGH = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// When the price is from, to the minute, and where it's from (17 December
// 2026; it said only "Today" or "At close, Nov 18"): "Price at 2:31 pm ET
// today", "Price at 4:00 pm ET, Dec 16". A price more than four days old
// says so, so it can't pass for current.
const CLOCK = new Intl.DateTimeFormat("en-US", { timeZone: NEW_YORK, hour: "numeric", minute: "2-digit" });
const MONTH_DAY = new Intl.DateTimeFormat("en-US", { timeZone: NEW_YORK, month: "short", day: "numeric" });
const STALE_DAYS = 4;

export function priceTimeLabel(asOf: number, now: Date = new Date()): string {
  const traded = new Date(asOf * 1000);
  const time = CLOCK.format(traded).replace("AM", "am").replace("PM", "pm");
  const sameDay = traded.toLocaleDateString("en-US", { timeZone: NEW_YORK }) === now.toLocaleDateString("en-US", { timeZone: NEW_YORK });
  if (sameDay) return `Price at ${time} ET today`;
  const label = `Price at ${time} ET, ${MONTH_DAY.format(traded)}`;
  return now.getTime() - traded.getTime() > STALE_DAYS * 86_400_000 ? `${label}: no newer price available` : label;
}

// What the figures are from, apart from the price: "Figures from the 10-Q
// for the quarter ended Sep 27, 2026, filed Oct 31, 2026".
export function filingLabel(filing: { form: string; filed: string; reportDate: string }): string {
  const date = (d: string) => DAY.format(new Date(`${d}T12:00:00Z`));
  const annual = /^10-K/.test(filing.form) || /^20-F/.test(filing.form);
  const period = filing.reportDate ? ` for the ${annual ? "year" : "quarter"} ended ${date(filing.reportDate)}` : "";
  return `Figures from the ${filing.form}${period}, filed ${date(filing.filed)}`;
}

// The 52-week range: a slim track, filled to today's price, with today as a
// gold dot (gold marks the current figure, phase ten).
// `through` is set when the range comes from the last prices stored rather
// than the latest (fix/price-credits): the note then gives their date.
function RangeBar({ low, high, price, through }: { low: number; high: number; price: number | null; through: string | null }) {
  const span = high - low;
  const position = price != null && span > 0 ? Math.min(100, Math.max(0, ((price - low) / span) * 100)) : null;
  const belowHigh = price != null && high > 0 ? ((high - price) / high) * 100 : null;
  return (
    <div className="rf-range">
      <div className="rf-range-ends">
        <span className="rf-lbl">52-week low {formatPrice(low)}</span>
        <span className="rf-lbl">high {formatPrice(high)}</span>
      </div>
      <div className="rf-range-track" aria-hidden="true">
        {position != null && (
          <>
            <div className="rf-range-fill" style={{ width: `${position}%` }} />
            <div className="rf-range-marker" style={{ left: `${position}%` }} />
          </>
        )}
      </div>
      {(belowHigh != null || through) && (
        <div className="rf-lbl rf-range-note">
          {belowHigh != null && (belowHigh < 0.05 ? "At its 52-week high" : `${formatPct(belowHigh)} below its 52-week high`)}
          {belowHigh != null && through ? " · " : ""}
          {through ? `Range through ${THROUGH.format(new Date(`${through}T12:00:00Z`))}` : ""}
        </div>
      )}
    </div>
  );
}

export function CompanyHeader({ symbol, name, exchange, sector, fiscalYearEnd, quote, range52, range52Through = null, nextEarnings, filing = null }: CompanyHeaderProps) {
  const fyMonth = fiscalYearEndMonth(fiscalYearEnd);
  const kicker = [exchange, sector].filter(Boolean).join(" · ");
  // A rise or fall is marked by an arrow as well as its colour.
  const direction = quote ? (quote.change > 0 ? "pos" : quote.change < 0 ? "neg" : "flat") : "flat";

  return (
    <header className="rf-head">
      <div className="rf-head-main">
        {(kicker || fyMonth) && (
          <div className="rf-lbl">
            {kicker}
            {kicker && fyMonth ? " · " : ""}
            {fyMonth && (
              <>
                <span className="rf-long">Fiscal year ends</span>
                <span className="rf-short">FY ends</span> {fyMonth}
              </>
            )}
          </div>
        )}
        <div className="rf-title-row">
          <h1 className="rf-title">{name}</h1>
          <span className="rf-ticker">{symbol}</span>
        </div>
        {quote ? (
          <div className="rf-price-row">
            <span className="rf-price">{formatPrice(quote.price)}</span>
            <span className={`rf-change ${direction}`}>
              {direction !== "flat" && <span aria-hidden="true">{direction === "pos" ? "▲" : "▼"} </span>}
              {formatSignedNumber(quote.change)} ({formatSignedPct(quote.changePct, 2)})
            </span>
          </div>
        ) : (
          <div className="rf-price-row rf-muted">Price unavailable right now</div>
        )}
        {/* Two dates, kept apart: the price's, from the quote feed, and the
            figures', from the SEC. */}
        {(quote || filing) && (
          <ul className="rf-head-asof">
            {quote && (
              <li>
                <time dateTime={new Date(quote.asOf * 1000).toISOString()}>{priceTimeLabel(quote.asOf)}</time>, from Finnhub
              </li>
            )}
            {filing && (
              <li>
                <time dateTime={filing.filed}>{filingLabel(filing)}</time>, from SEC EDGAR
              </li>
            )}
          </ul>
        )}
      </div>
      {(range52 || nextEarnings) && (
        <div className="rf-head-side">
          {range52 && <RangeBar low={range52.low} high={range52.high} price={quote?.price ?? null} through={range52Through} />}
          {nextEarnings && (
            <div className="rf-head-next">
              <span className="rf-lbl">Next earnings</span>
              <span className="rf-head-next-date">
                {DAY.format(new Date(nextEarnings.date))}
                {nextEarnings.hour ? ` · ${HOUR_WORDS[nextEarnings.hour]}` : ""}
              </span>
            </div>
          )}
        </div>
      )}
    </header>
  );
}
