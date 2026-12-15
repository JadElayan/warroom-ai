import type { Metadata } from "next";
import { DemoRoom } from "../../../components/DemoRoom";

export const metadata: Metadata = {
  title: "Workflow demo",
  description: "A sample War Room: who is connected, and the team's work as one line of numbered steps.",
};

export default function DemoPage() {
  return <DemoRoom />;
}
