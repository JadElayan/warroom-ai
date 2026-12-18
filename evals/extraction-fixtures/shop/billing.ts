// Service: billing. PATCH /invoices/:id returns { invoice: { id: string, amount: number }, paid: boolean }.
export function updateInvoice(id: string) {
  return { invoice: { id, amount: 5 }, paid: false };
}
