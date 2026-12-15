# War Room deployment

See [How War Room works](HOW-IT-WORKS.md) for setup, permissions and recovery. The Vercel root is `web`. The npm workspace lockfile lives at the repository root.

| Client                     | Entry point         | Supabase access                                             |
| -------------------------- | ------------------- | ----------------------------------------------------------- |
| Projects and paired agents | /api/rooms          | Server-only project RPCs, member checks and revision checks |
| Six-character viewer       | /r/CODE             | Public roster and feed by short code                        |
| Six-character plugin       | Published room RPCs | Create, join and append events with a member token          |

Both protocols write one `warroom_projects` row per room. The short-code API locks the row for each write and advances its revision. Project saves with a stale revision retry. The viewer never receives the stored credentials or the recovery index. Only the short-code creation function sets public_code.

The migration leaves older tables in place. It does not import unauthenticated relay history. Reinvite members of old relay rooms. A six-character room is suitable for non-sensitive demos only. Keep using the same plugin version across a team. Legacy messages are feed events. They do not wake the private Projects listener. Project notes, direct messages and browser-only order updates are not mirrored to the public feed.
