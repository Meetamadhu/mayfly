"use client";

import { useState } from "react";
import { HOURLY_RATES, estimateBill, formatRupees } from "@/lib/plans";

/** Each preview is awake 3 hours in total and its pull request stays open 4 days, as the calculator starts. */
const EXAMPLE = { size: "standard" as const, hoursAwake: 3, daysOpen: 4 };

const hours = (value: number) => `${value.toLocaleString("en-IN")} hours`;

/**
 * What a month costs on Pay as you go, and how the previews' time splits between awake and asleep. The split is in
 * hours: pricing the asleep hours at Mayfly's rate would claim a saving against a bill nobody is offered.
 */
export function HomeEstimate() {
  const [pullRequests, setPullRequests] = useState(40);
  const est = estimateBill({ ...EXAMPLE, pullRequests });
  const open = pullRequests * EXAMPLE.daysOpen * 24;
  const share = est.awakeHours / open;

  return (
    <div className="lp-cost" id="estimate" role="group" aria-labelledby="lp-cost-title">
      <div className="lp-cost-input">
        <h3 id="lp-cost-title">What a month could cost</h3>
        <div className="lp-cost-field">
          <label htmlFor="lp-cost-prs">Pull requests a month</label>
          <span aria-hidden="true">{pullRequests}</span>
        </div>
        <input id="lp-cost-prs" type="range" min={5} max={200} step={5} value={pullRequests} onChange={(event) => setPullRequests(Number(event.target.value))} />
        <p className="lp-cost-note">
          An illustration. Each preview is awake for {EXAMPLE.hoursAwake} hours in total over the {EXAMPLE.daysOpen} days its pull request is open, on the Standard size at{" "}
          {formatRupees(HOURLY_RATES[EXAMPLE.size])} an awake hour. Small is {formatRupees(HOURLY_RATES.small)}. Your numbers will differ.
        </p>
        <a className="lp-proof-more" href="/pricing#calculator">
          Estimate your own bill <span aria-hidden="true">→</span>
        </a>
      </div>
      <div className="lp-cost-out" aria-live="polite">
        <p className="lp-cost-total">
          <strong>{formatRupees(est.mayfly)}</strong> a month on Pay as you go
        </p>
        <p className="lp-cost-note">
          {formatRupees(est.mayfly / pullRequests)} a pull request. You pay only while previews are awake, about {Math.round(share * 100)}% of the time.
        </p>
        <span className="lp-cost-bar" aria-hidden="true">
          <span data-life="awake" style={{ width: `${share * 100}%` }} />
          <span data-life="asleep" />
        </span>
        <dl className="lp-cost-split">
          <div>
            <dt>
              <i data-life="awake" aria-hidden="true" />
              Awake, {hours(est.awakeHours)}
            </dt>
            <dd>{formatRupees(est.mayfly)}</dd>
          </div>
          <div>
            <dt>
              <i data-life="asleep" aria-hidden="true" />
              Asleep, {hours(open - est.awakeHours)}
            </dt>
            <dd>₹0</dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
