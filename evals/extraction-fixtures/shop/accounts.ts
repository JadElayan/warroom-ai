// Service: accounts. GET /profiles/:id returns { profile: { name: string, email: string }, active: boolean }.
export function profile(id: string) {
  return { profile: { name: id, email: "sample@example.test" }, active: true };
}
