import { DemoRoom } from "./demo-room";
export const metadata = {
  title: "Workflow demo · War Room",
  description: "Explore a sample War Room as two agents catch an overlapping edit and hand off work.",
};
export default function DemoPage() {
  return <DemoRoom />;
}
