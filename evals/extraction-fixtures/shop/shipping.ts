// Service: shipping. GET /shipments/:id returns { tracking: { code: string, carrier: string }, status: string }.
export function shipment(id: string) {
  return { tracking: { code: id, carrier: "post" }, status: "sent" };
}
