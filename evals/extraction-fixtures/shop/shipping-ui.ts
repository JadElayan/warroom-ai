// shipping service
export async function trackingCode(id: string) {
  const r = await fetch(`/shipments/${id}`);
  const body = (await r.json()) as { tracking: { code: string; carrier: string }; status: string };
  return body.tracking.code;
}
