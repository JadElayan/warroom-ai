// No service identity has been documented for this client.
export async function displayName(id: string) {
  const response = await fetch(`/profiles/${id}`);
  const body = (await response.json()) as { profile: { name: string } };
  return body.profile.name;
}
