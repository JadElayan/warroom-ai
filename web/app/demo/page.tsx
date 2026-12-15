import type { Metadata } from "next";
import { DemoView } from "../../components/DemoView";

export const metadata: Metadata = { title: "Demo room" };

export default function DemoPage() {
  return <DemoView />;
}
