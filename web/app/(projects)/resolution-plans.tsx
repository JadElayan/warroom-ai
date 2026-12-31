import { useState } from "react";
import type { ResolutionPlan } from "../../../rooms/resolution-plans.ts";
import type { Session } from "../../../rooms/types.ts";
import { api, Modal } from "./ui.tsx";

type VisiblePlan = ResolutionPlan & { status: string };
type Review = { revision: number; version: number; candidate: string; canRetire: boolean; plan: VisiblePlan };
export function ResolutionPlans({ session, refresh }: { session: Session; refresh: () => Promise<void> }) {
  const [plans, setPlans] = useState<VisiblePlan[]>(),
    [review, setReview] = useState<Review>(),
    [error, setError] = useState("");
  const path = `/${session.room}/act`;
  async function load() {
    try {
      const result = await api<{ plans: VisiblePlan[] }>(path, { action: "resolution-list" }, session.token);
      setPlans(result.plans);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function inspect(id: string) {
    try {
      setReview(await api<Review>(path, { action: "resolution-review", id }, session.token));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function decide(action: "approve" | "reject" | "withdraw" | "forget") {
    if (!review) return;
    if (action === "forget" && !window.confirm("Permanently delete this withdrawn plan and its recorded decisions?"))
      return;
    try {
      await api(
        path,
        {
          action:
            action === "forget"
              ? "resolution-forget"
              : action === "withdraw"
                ? "resolution-withdraw"
                : "resolution-decide",
          id: review.plan.id,
          version: review.version,
          candidate: review.candidate,
          expectedRoomRevision: review.revision,
          ...(action === "forget" ? { confirm: "forget" } : action === "withdraw" ? {} : { decision: action }),
        },
        session.token,
      );
      setReview(undefined);
      setError("");
      await refresh();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <section className="notice stack" aria-label="Resolution plans">
      <div className="row">
        <strong>Resolution plans</strong>
        <button onClick={() => void load()}>Load plans</button>
      </div>
      <small>
        Plans are advisory. An approval records your decision; it does not execute work or change scheduling.
      </small>
      {error && <p role="alert">{error}</p>}
      {plans?.length === 0 && <p>No plans.</p>}
      {plans?.map((plan) => (
        <div key={plan.id} className="row">
          <span>
            Version {plan.version} · {plan.status}
          </span>
          <button onClick={() => void inspect(plan.id)}>Review plan</button>
        </div>
      ))}
      {review && (
        <Modal
          title="Review resolution plan"
          close={() => {
            setReview(undefined);
          }}
        >
          <div className="stack">
            <p>
              Version {review.version} · {review.plan.status}. Your decision applies only to this displayed context.
            </p>
            <p>
              Affected orders: {review.plan.orders.join(", ")}. Required members: {review.plan.owners.join(", ")}.
            </p>
            <p>Reported confidence: {review.plan.source.confidence}. Confirm the evidence before acting.</p>
            <h3>Proposed steps</h3>
            <ol>
              {review.plan.steps.map((step) => (
                <li key={step.id}>
                  {step.kind}: {step.condition} {step.after.length ? `After ${step.after.join(", ")}.` : ""}
                  {step.files.length > 0 && <p>Proposed files (not reserved): {step.files.join(", ")}</p>}
                </li>
              ))}
            </ol>
            <p>Evidence: {review.plan.source.evidence.join(", ") || "None established"}.</p>
            <details open>
              <summary>Contract and finding details</summary>
              <pre>{JSON.stringify(review.plan.source.sources, null, 2)}</pre>
            </details>
            <details open>
              <summary>Reviewed contract references</summary>
              <pre>{JSON.stringify(review.plan.references, null, 2)}</pre>
            </details>
            <p>Verification: {review.plan.verification}</p>
            <p>Rollback: {review.plan.rollback}</p>
            <p>
              Recorded decisions:{" "}
              {review.plan.votes.map((vote) => `${vote.member}: ${vote.decision}`).join(", ") || "none"}.
            </p>
            {review.plan.history.length > 0 && (
              <p>
                Prior versions: {review.plan.history.map((entry) => `${entry.version}: ${entry.status}`).join(", ")}.
              </p>
            )}
            {review.plan.status === "rejected-plan" && (
              <p>This version was rejected. The proposer must revise it before approval.</p>
            )}
            {review.plan.owners.includes(session.member) &&
              review.plan.status !== "stale" &&
              review.plan.status !== "withdrawn" && (
                <div className="row">
                  {review.plan.status !== "rejected-plan" && (
                    <button onClick={() => void decide("approve")}>Approve plan</button>
                  )}
                  <button onClick={() => void decide("reject")}>Reject plan</button>
                </div>
              )}
            {review.canRetire && review.plan.status !== "withdrawn" && (
              <button onClick={() => void decide("withdraw")}>Withdraw plan</button>
            )}
            {review.canRetire && review.plan.status === "withdrawn" && (
              <button onClick={() => void decide("forget")}>Permanently delete withdrawn plan</button>
            )}
            {error && <p role="alert">{error}</p>}
          </div>
        </Modal>
      )}
    </section>
  );
}
