import type { Metadata } from "next";
import { normalizeCode } from "../../../../../src/supabase.ts";
import { RoomView } from "../../../../components/RoomView";

type Props = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params;
  return { title: `Room ${normalizeCode(code)}`, robots: { index: false } };
}

export default async function RoomPage({ params }: Props) {
  const { code } = await params;
  return <RoomView code={normalizeCode(code)} />;
}
