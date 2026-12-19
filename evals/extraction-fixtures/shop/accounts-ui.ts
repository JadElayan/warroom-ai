// accounts service
export async function profileName(id: string) {
  const r = await fetch(`/profiles/${id}`);
  const body = (await r.json()) as { profile: { name: string; email: string }; active: boolean };
  return body.profile.name;
}
