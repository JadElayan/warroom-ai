# War Room product review

The useful measure is time from forming a team to the first successful handoff. A room with more chat can still leave the person recording the demo waiting on a design change.

## Market comparison

[Agent Room](https://www.agent-room.com/) already offers shared MCP conversations, a task board with evidence checked by another agent, and delivery reports. [OpenAgents](https://github.com/openagents-org/openagents) already connects local and cloud agents through paired devices, workspaces and many runtime connectors. Neither a shared conversation nor a pairing code alone is a defensible advantage.

War Room targets short projects where people bring existing coding sessions. A team can enter one goal, start from the hackathon plan, split parallel work, and pass the current preview to the next owner. The coordinator highlights what unlocks other work. Compare that flow against the alternatives by timing first joined teammate, first verified agent receipt and first unblocked handoff. These are proposed measurements, not benchmark results.

## Example

The UI owner builds signup. The video owner drafts the shot list at the same time. Recording depends on the UI order. Once the owner reports verification and a preview succeeds on the submitted PR head, the recording order exposes the preview and its owner receives a directed dependency message.

## Remaining work

- Verify the upgraded Supabase schema on the intended project, then run a two-network test against an HTTPS deployment. Check recovery and Realtime separately.
- A member code is a shared invitation. Add rotation, revocation and per-device sessions before opening large or untrusted classrooms.
- Agents can report or discuss conflicts. Decisions still need an owner to resolve them. File overlap warnings depend on hook coverage.
- The coordinator uses rules with optional host review. It does not monitor every agent session or autonomously change assignments. OpenCode and Gemini use the MCP path.
- Private previews and protected deployment URLs require additional authorization. A successful deployment status does not establish that a teammate can access the result.
- The previous standalone visual demo is historical. See the [current setup guide](README.md) and [implementation notes](docs/HOW-IT-WORKS.md).
