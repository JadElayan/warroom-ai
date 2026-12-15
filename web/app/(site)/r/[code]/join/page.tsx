import type { Metadata } from "next";
import { normalizeCode } from "../../../../../../src/supabase.ts";
import { JoinRoom } from "../../../../../components/JoinRoom";

type Props = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params;
  return { title: `Join room ${normalizeCode(code)}`, robots: { index: false } };
}

export default async function JoinPage({ params }: Props) {
  const { code } = await params;
  return <JoinRoom code={normalizeCode(code)} />;
}
