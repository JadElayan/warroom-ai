// orders service
export async function submitOrder() {
  const r = await fetch("/orders", { method: "POST" });
  const body = (await r.json()) as { order: { id: string; total: number }; state: string };
  return body.order.total;
}
