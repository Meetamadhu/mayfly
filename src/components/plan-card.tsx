import { planCardPrice, planLines, type Plan } from "@/lib/plans";

/** Check mark used on the public plan cards. */
export function PlanTick() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

/** Name, price and blurb. The included lines stay on the pricing page. */
export function PlanCardDetails({
  plan,
  heading: Heading = "h2",
  badge,
  lines = false,
}: {
  plan: Plan;
  heading?: "h2" | "h3";
  badge?: string | null;
  lines?: boolean;
}) {
  const price = planCardPrice(plan);
  return (
    <>
      <div className="pr-card-head">
        <Heading>{plan.name}</Heading>
        {plan.id === "enterprise" ? <strong className="pr-inline-price">{price.amount}</strong> : null}
        {badge ? <span className="pr-tag">{badge}</span> : null}
      </div>
      <p className="pr-price">
        {plan.id === "enterprise" ? null : (
          <>
            {price.from ? <span>from</span> : null}
            <strong>{price.amount}</strong>
          </>
        )}
        <span>{price.per}</span>
      </p>
      <p className="pr-blurb">{plan.blurb}</p>
      {lines ? (
        <ul className="pr-lines">
          {planLines(plan).map((line) => (
            <li key={line}>
              <PlanTick />
              {line}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
