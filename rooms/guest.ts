export function guestName(members: readonly { name: string }[]) {
  const names = new Set(members.map((m) => m.name.toLowerCase()));
  let number = 1;
  while (names.has("guest " + String(number))) number++;
  return "Guest " + String(number);
}
