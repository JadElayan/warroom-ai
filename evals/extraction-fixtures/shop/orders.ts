// Service: orders. POST /orders returns { order: { id: string, total: number }, state: string }.
export function createOrder() {
  return { order: { id: "sample", total: 10 }, state: "new" };
}
