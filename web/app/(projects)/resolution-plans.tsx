import { useState } from "react";
import type { ResolutionPlan } from "../../../rooms/resolution-plans.ts";
import type { Session } from "../../../rooms/types.ts";
import { api, Modal } from "./ui.tsx";

type VisiblePlan = ResolutionPlan & { status: string };
type Review = {
  revision: number;
  version: number;
  candidate: string;
  canRetire: boolean;
  canCancelSimulation: boolean;
  plan: VisiblePlan;
};
type SimulationRequest = {
  action: string;
  id: string;
  version: number;
  candidate: string;
  expectedRoomRevision: number;
  requestId: string;
  step?: string;
};
export function ResolutionPlans({ session, refresh }: { session: Session; refresh: () => Promise<void> }) {
  const [plans, setPlans] = useState<VisiblePlan[]>(),
    [review, setReview] = useState<Review>(),
    [error, setError] = useState(""),
    [pendingSimulation, setPendingSimulation] = useState<SimulationRequest>();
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
  async function submitSimulation(request: SimulationRequest) {
    setPendingSimulation(request);
    try {
      await api(path, request, session.token);
      setPendingSimulation(undefined);
      setError("");
      await inspect(request.id);
      await refresh();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function simulate(action: "start" | "complete" | "fail" | "retry" | "cancel", step = "s1") {
    if (!review || pendingSimulation) return;
    void submitSimulation({
      action: `resolution-sim-${action}`,
      id: review.plan.id,
      version: review.version,
      candidate: review.candidate,
      expectedRoomRevision: review.revision,
      requestId: crypto.randomUUID(),
      ...(action === "start" || action === "cancel" ? {} : { step }),
    });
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
            <h3>{review.plan.steps.length > 1 ? "Recommendation alternatives" : "Selected recommendation"}</h3>
            <ol>
              {review.plan.steps.map((step) => (
                <li key={step.id}>
                  {step.kind}: {step.condition}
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
            {review.plan.simulationSteps && (
              <>
                <h3>Ordered simulation steps to approve</h3>
                <ol>
                  {review.plan.simulationSteps.map((step) => (
                    <li key={step.id}>
                      {step.id}: {step.kind}
                      {step.after.length ? ` (after ${step.after.join(", ")})` : ""}
                    </li>
                  ))}
                </ol>
              </>
            )}
            <h3>Dry run</h3>
            <p>Simulation records a member's assessment only. It does not run tests, commands, or code.</p>
            {review.plan.dryRuns
              ?.filter((run) => run.planVersion === review.version)
              .map((run) => (
                <div key={run.planVersion}>
                  <p>
                    Simulated status:{" "}
                    {review.plan.status === "stale" && (run.status === "active" || run.status === "failed")
                      ? "stale"
                      : run.status}
                    . Attempts: {run.attempts}.
                  </p>
                  <p>{run.steps?.map((step) => `${step.id}: ${step.status} (${step.attempts} attempts)`).join(", ")}</p>
                  <p>
                    History:{" "}
                    {run.history
                      .map(
                        (entry) =>
                          `${entry.member}: ${entry.action.replace("resolution-sim-", "")}${entry.step ? ` ${entry.step}` : ""}`,
                      )
                      .join(", ")}
                    .
                  </p>
                </div>
              ))}
            {review.plan.steps.length > 1 && (
              <p>
                Select one recommendation and obtain fresh approvals before simulating; alternatives are not execution
                steps.
              </p>
            )}
            {review.plan.owners.includes(session.member) &&
              (() => {
                const run = review.plan.dryRuns?.find((item) => item.planVersion === review.version);
                const currentStep =
                  run?.steps?.find((step) => step.status === "active" || step.status === "failed")?.id ?? "s1";
                return (
                  <div className="row">
                    {!run && review.plan.status === "approved" && review.plan.steps.length === 1 && (
                      <button
                        disabled={!!pendingSimulation}
                        onClick={() => {
                          simulate("start");
                        }}
                      >
                        Start dry run
                      </button>
                    )}
                    {run?.status === "active" && review.plan.status === "approved" && (
                      <>
                        <button
                          disabled={!!pendingSimulation}
                          onClick={() => {
                            simulate("complete", currentStep);
                          }}
                        >
                          Mark simulated complete
                        </button>
                        <button
                          disabled={!!pendingSimulation}
                          onClick={() => {
                            simulate("fail", currentStep);
                          }}
                        >
                          Mark simulated failure
                        </button>
                      </>
                    )}
                    {run?.status === "failed" && review.plan.status === "approved" && run.attempts < 3 && (
                      <button
                        disabled={!!pendingSimulation}
                        onClick={() => {
                          simulate("retry", currentStep);
                        }}
                      >
                        Retry simulation
                      </button>
                    )}
                    {(run?.status === "active" || run?.status === "failed") && (
                      <button
                        disabled={!!pendingSimulation}
                        onClick={() => {
                          simulate("cancel");
                        }}
                      >
                        Cancel dry run
                      </button>
                    )}
                  </div>
                );
              })()}
            {!review.plan.owners.includes(session.member) &&
              review.canCancelSimulation &&
              review.plan.dryRuns?.some(
                (run) => run.planVersion === review.version && (run.status === "active" || run.status === "failed"),
              ) && (
                <button
                  disabled={!!pendingSimulation}
                  onClick={() => {
                    simulate("cancel");
                  }}
                >
                  Cancel orphaned dry run
                </button>
              )}
            {pendingSimulation && (
              <div>
                <button onClick={() => void submitSimulation(pendingSimulation)}>Retry the same request</button>
                <button
                  onClick={() => {
                    setPendingSimulation(undefined);
                    void inspect(review.plan.id);
                  }}
                >
                  Refresh and discard retry
                </button>
              </div>
            )}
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
