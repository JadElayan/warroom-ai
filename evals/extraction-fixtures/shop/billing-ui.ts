// billing service
export async function invoiceAmount(id: string) {
  const r = await fetch(`/invoices/${id}`, { method: "PATCH" });
  const body = (await r.json()) as { invoice: { id: string; amount: number }; paid: boolean };
  return body.invoice.amount;
}
