import { addSteps } from "../../../rooms/plan.ts";
import type { Board, Session } from "../../../rooms/types.ts";
import { preferences } from "../../lib/preferences.ts";
import { label } from "./desktop.tsx";
import { api, Form } from "./ui.tsx";

export const canSetUp = () => !!window.warroomDesktop?.plan && !!preferences().agent;

/** In the app, one sentence is enough: the person's agent names the room and splits the work into steps. */
export function AgentSetup({
  recovery,
  enter,
}: {
  recovery: () => string;
  enter: (session: Session) => Promise<void>;
}) {
  const { agent } = preferences();
  const plan = window.warroomDesktop?.plan;
  if (!agent || !plan) return null;
  return (
    <section className="panel agent-setup" aria-label="Set up a room">
      <Form
        label={"Set up with " + label(agent)}
        busyLabel={label(agent) + " is planning. This can take a minute…"}
        submit={async ({ goal = "" }) => {
          const { name, steps } = await plan(agent, goal).catch(() => {
            throw Error(
              label(agent) +
                " couldn’t make a plan. Check that it is within its usage limit and try again, or use New room.",
            );
          });
          const { person } = preferences();
          const session = await api<Session>("", { name, goal, person, template: "empty", recovery: recovery() });
          const path = "/" + session.room;
          await addSteps(
            steps,
            (body) => api(path + "/act", body, session.token),
            () => api<Board>(path, undefined, session.token),
          );
          await enter(session);
        }}
      >
        <label>
          What do you want to build?
          <textarea
            name="goal"
            required
            maxLength={600}
            rows={3}
            placeholder="A site where students on campus swap leftover meal swipes"
          />
        </label>
      </Form>
      <small>
        {label(agent)} names the room and splits the work into steps for your team. This uses a little of your plan.
        Nothing is built until you press Start in the room.
      </small>
    </section>
  );
}
