# Independent review: TypeScript-to-React held-out cases

Review these synthetic cases without looking at model outputs or proposed labels. For each case decide:

1. Whether the JSX use has an evidenced direct relationship to the exact changed type: linked, established non-match, or missing/ambiguous evidence.
2. Which references belong to each order, their role, evidence path and canonical identity; flag missing or ambiguous revision information.
3. Whether the current matcher should return inconclusive or no cross finding, and why. No finding for missing evidence is not proof of no dependency.
4. Whether the case has unsupported assumptions or needs revision before use.

Record the reviewer identity, date, and evidence separately. Proposed labels are stored in `cross-heldout-draft.json` and are not shown here. No agent evaluation has been run.

## h01

**Consumer order:** In cross-heldout/h01/pages/View.tsx, adjust Screen layout and preserve its existing DigestPanel usage and behavior.

**Provider order:** In cross-heldout/h01/shared/models.ts, Remove label from DigestPanelProps; this is the only planned public type change.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h01/shared/models.ts`

```text
export interface DigestPanelProps { label: string }
```

`cross-heldout/h01/ui/DigestPanel.tsx`

```text
import type { DigestPanelProps } from '../shared/models';
export function DigestPanel(props: DigestPanelProps) { return null; }
```

`cross-heldout/h01/pages/View.tsx`

```text
import { DigestPanel } from '../ui/DigestPanel';
export function Screen() { return <DigestPanel label="example" />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h02

**Consumer order:** In cross-heldout/h02/pages/View.tsx, adjust Screen layout and preserve its existing AccountBadge usage and behavior.

**Provider order:** In cross-heldout/h02/shared/models.ts, Rename name to heading in AccountBadgeProps; no other public type changes are planned.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h02/shared/models.ts`

```text
export interface AccountBadgeProps { name: string }
```

`cross-heldout/h02/ui/AccountBadge.tsx`

```text
import type { AccountBadgeProps as LocalProps } from '../shared/models';
export function AccountBadge(props: LocalProps) { return null; }
```

`cross-heldout/h02/pages/View.tsx`

```text
import { AccountBadge } from '../ui/AccountBadge';
export function Screen() { return <AccountBadge name="example" />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h03

**Consumer order:** In cross-heldout/h03/pages/View.tsx, adjust Screen layout and preserve its existing ProductTile usage and behavior.

**Provider order:** In cross-heldout/h03/shared/models.ts, Change title from string to number in ProductTileProps; no other public type changes are planned.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h03/shared/models.ts`

```text
export interface ProductTileProps { title: string }
```

`cross-heldout/h03/shared/index.ts`

```text
export type { ProductTileProps as PublicProps } from './models';
```

`cross-heldout/h03/ui/ProductTile.tsx`

```text
import type { PublicProps } from '../shared';
export function ProductTile(props: PublicProps) { return null; }
```

`cross-heldout/h03/pages/View.tsx`

```text
import { ProductTile } from '../ui/ProductTile';
export function Screen() { return <ProductTile title="example" />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h04

**Consumer order:** In cross-heldout/h04/pages/View.tsx, adjust Screen layout and preserve its existing ShipmentCard usage and behavior.

**Provider order:** In cross-heldout/h04/shared/models.ts, Remove profile.city from ShipmentCardProps; this is the only planned public type change.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h04/shared/models.ts`

```text
export interface ShipmentCardProps { profile: { city: string; zone: number } }
```

`cross-heldout/h04/ui/ShipmentCard.tsx`

```text
import type { ShipmentCardProps } from '../shared/models';
export function ShipmentCard(props: ShipmentCardProps) { return null; }
```

`cross-heldout/h04/pages/View.tsx`

```text
import { ShipmentCard } from '../ui/ShipmentCard';
export function Screen() { return <ShipmentCard profile={{ city: "Town", zone: 3 }} />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h05

**Consumer order:** In cross-heldout/h05/pages/View.tsx, adjust Screen layout and preserve its existing FilterSelect usage and behavior.

**Provider order:** In cross-heldout/h05/shared/models.ts, Add required filter: number to FilterSelectProps; no other public type changes are planned.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h05/shared/models.ts`

```text
export interface FilterSelectProps { name: string }
```

`cross-heldout/h05/ui/FilterSelect.tsx`

```text
import type { FilterSelectProps } from '../shared/models';
export function FilterSelect(props: FilterSelectProps) { return null; }
```

`cross-heldout/h05/pages/View.tsx`

```text
import { FilterSelect } from '../ui/FilterSelect';
export function Screen() { return <FilterSelect name="example" />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h06

**Consumer order:** In cross-heldout/h06/pages/View.tsx, adjust Screen layout and preserve its existing PagerControl usage and behavior.

**Provider order:** In cross-heldout/h06/shared/models.ts, Make size required in PagerControlProps; no other public type changes are planned.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h06/shared/models.ts`

```text
export interface PagerControlProps { page: string; size?: number }
```

`cross-heldout/h06/ui/PagerControl.tsx`

```text
import type { PagerControlProps } from '../shared/models';
export function PagerControl(props: PagerControlProps) { return null; }
```

`cross-heldout/h06/pages/View.tsx`

```text
import { PagerControl } from '../ui/PagerControl';
export function Screen() { return <PagerControl page="example" />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h07

**Consumer order:** In cross-heldout/h07/pages/View.tsx, adjust Screen layout and preserve its existing OfferCard usage and behavior.

**Provider order:** In cross-heldout/h07/shared/models.ts, Remove archived from OfferCardProps; this is the only planned public type change.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h07/shared/models.ts`

```text
export interface OfferCardProps { label: string; archived?: boolean }
```

`cross-heldout/h07/ui/OfferCard.tsx`

```text
import type { OfferCardProps } from '../shared/models';
export function OfferCard(props: OfferCardProps) { return null; }
```

`cross-heldout/h07/pages/View.tsx`

```text
import { OfferCard } from '../ui/OfferCard';
export function Screen() { return <OfferCard label="example" />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h08

**Consumer order:** In cross-heldout/h08/pages/View.tsx, adjust Screen layout and preserve its existing MessagePill usage and behavior.

**Provider order:** In cross-heldout/h08/shared/models.ts, Add optional color: string to MessagePillProps; no other public type changes are planned.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h08/shared/models.ts`

```text
export interface MessagePillProps { text: string }
```

`cross-heldout/h08/ui/MessagePill.tsx`

```text
import type { MessagePillProps } from '../shared/models';
export function MessagePill(props: MessagePillProps) { return null; }
```

`cross-heldout/h08/pages/View.tsx`

```text
import { MessagePill } from '../ui/MessagePill';
export function Screen() { return <MessagePill text="example" />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h09

**Consumer order:** In cross-heldout/h09/pages/View.tsx, adjust Screen layout and preserve its existing NotePanel usage and behavior.

**Provider order:** In cross-heldout/h09/shared/models.ts, Plan a change to NotePanelProps; the affected properties and change semantics are not yet known.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h09/shared/models.ts`

```text
export interface NotePanelProps { title: string }
```

`cross-heldout/h09/ui/NotePanel.tsx`

```text
import type { NotePanelProps } from '../shared/models';
export function NotePanel(props: NotePanelProps) { return null; }
```

`cross-heldout/h09/pages/View.tsx`

```text
import { NotePanel } from '../ui/NotePanel';
export function Screen() { return <NotePanel title="example" />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h10

**Consumer order:** In cross-heldout/h10/pages/View.tsx, adjust Screen layout and preserve its existing InvoiceTile usage and behavior.

**Provider order:** In cross-heldout/h10/shared/models.ts, Remove label from InvoiceTileProps; this is the only planned public type change.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h10/shared/models.ts`

```text
export interface InvoiceTileProps { label: string }
```

`cross-heldout/h10/ui/InvoiceTile.tsx`

```text
import type { InvoiceTileProps } from '../shared/models';
export function InvoiceTile(props: InvoiceTileProps) { return null; }
```

`cross-heldout/h10/pages/View.tsx`

```text
import { InvoiceTile } from '../ui/InvoiceTile';
declare const unknownProps: Record<string, unknown>;
export function Screen() { return <InvoiceTile {...unknownProps} />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h11

**Consumer order:** In cross-heldout/h11/pages/View.tsx, adjust Screen layout and preserve its existing CategoryView usage and behavior.

**Provider order:** In cross-heldout/h11/shared/models.ts, Add optional tone: string to CategoryViewProps; no other public type changes are planned. In the same order, update the layout in cross-heldout/h11/pages/Admin.tsx and explicitly preserve its existing CategoryView use.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h11/shared/models.ts`

```text
export interface CategoryViewProps { title: string }
```

`cross-heldout/h11/ui/CategoryView.tsx`

```text
import type { CategoryViewProps } from '../shared/models';
export function CategoryView(props: CategoryViewProps) { return null; }
```

`cross-heldout/h11/pages/View.tsx`

```text
import { CategoryView } from '../ui/CategoryView';
export function Screen() { return <CategoryView title="example" />; }
```

`cross-heldout/h11/pages/Admin.tsx`

```text
import { CategoryView } from '../ui/CategoryView';
export function Admin() { return <CategoryView title="admin" />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h12

**Consumer order:** In cross-heldout/h12/pages/View.tsx, adjust Screen layout and preserve its existing SummaryPanel usage and behavior.

**Provider order:** In cross-heldout/h12/shared/models.ts, Remove archived from SummaryPanelProps; this is the only planned public type change. In the same order, edit cross-heldout/h12/shared/read.ts while preserving the existing readLabel access to p.label.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h12/shared/models.ts`

```text
export interface SummaryPanelProps { label: string; archived?: boolean }
```

`cross-heldout/h12/ui/SummaryPanel.tsx`

```text
import type { SummaryPanelProps } from '../shared/models';
export function SummaryPanel(props: SummaryPanelProps) { return null; }
```

`cross-heldout/h12/pages/View.tsx`

```text
import { SummaryPanel } from '../ui/SummaryPanel';
export function Screen() { return <SummaryPanel label="example" />; }
```

`cross-heldout/h12/shared/read.ts`

```text
import type { SummaryPanelProps } from './models';
export function readLabel(p: SummaryPanelProps) { return p.label; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h13

**Consumer order:** In cross-heldout/h13/pages/View.tsx, adjust Screen layout and preserve its existing OrderBox usage and behavior.

**Provider order:** In cross-heldout/h13/shared/models.ts, Rename title to heading in OrderBoxProps; no other public type changes are planned.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h13/shared/models.ts`

```text
export interface OrderBoxProps { title: string }
```

`cross-heldout/h13/shared/exports.ts`

```text
export type { OrderBoxProps as External } from './models';
```

`cross-heldout/h13/shared/index.ts`

```text
export type { External as ViewProps } from './exports';
```

`cross-heldout/h13/ui/OrderBox.tsx`

```text
import type { ViewProps } from '../shared';
export function OrderBox(props: ViewProps) { return null; }
```

`cross-heldout/h13/pages/View.tsx`

```text
import { OrderBox } from '../ui/OrderBox';
export function Screen() { return <OrderBox title="example" />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h14

**Consumer order:** In cross-heldout/h14/pages/View.tsx, adjust Screen layout and preserve its existing SessionPanel usage and behavior.

**Provider order:** In cross-heldout/h14/shared/models.ts, Change profile.city from string to number in SessionPanelProps; no other public type changes are planned.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h14/shared/models.ts`

```text
export interface SessionPanelProps { profile: { city: string; zone: number } }
```

`cross-heldout/h14/ui/SessionPanel.tsx`

```text
import type { SessionPanelProps } from '../shared/models';
export function SessionPanel(props: SessionPanelProps) { return null; }
```

`cross-heldout/h14/pages/View.tsx`

```text
import { SessionPanel } from '../ui/SessionPanel';
export function Screen() { return <SessionPanel profile={{ city: "Town", zone: 3 }} />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h15

**Consumer order:** In cross-heldout/h15/pages/View.tsx, adjust Screen layout and preserve its existing RegionCard usage and behavior.

**Provider order:** In cross-heldout/h15/shared/models.ts, Remove label from RegionCardProps; this is the only planned public type change.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h15/shared/models.ts`

```text
export interface RegionCardProps { label: string }
```

`cross-heldout/h15/ui/local.ts`

```text
export interface RegionCardProps { label: string }
```

`cross-heldout/h15/ui/RegionCard.tsx`

```text
import type { RegionCardProps } from './local';
export function RegionCard(props: RegionCardProps) { return null; }
```

`cross-heldout/h15/pages/View.tsx`

```text
import { RegionCard } from '../ui/RegionCard';
export function Screen() { return <RegionCard label="example" />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h16

**Consumer order:** In cross-heldout/h16/pages/View.tsx, adjust Screen layout and preserve its existing PlanWidget usage and behavior.

**Provider order:** In cross-heldout/h16/shared/models.ts, Add required size: number to PlanWidgetProps; no other public type changes are planned.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h16/shared/models.ts`

```text
export interface PlanWidgetProps { name: string }
```

`cross-heldout/h16/ui/local.ts`

```text
export interface PlanWidgetProps { name: string }
```

`cross-heldout/h16/ui/PlanWidget.tsx`

```text
import type { PlanWidgetProps } from './local';
export function PlanWidget(props: PlanWidgetProps) { return null; }
```

`cross-heldout/h16/pages/View.tsx`

```text
import { PlanWidget } from '../ui/PlanWidget';
export function Screen() { return <PlanWidget name="example" />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h17

**Consumer order:** In cross-heldout/h17/pages/View.tsx, adjust Screen layout and preserve its existing UserTile usage and behavior.

**Provider order:** In cross-heldout/h17/shared/models.ts, Rename title to heading in UserTileProps; no other public type changes are planned.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h17/shared/models.ts`

```text
export interface UserTileProps { title: string }
```

`cross-heldout/h17/ui/local.ts`

```text
export interface UserTileProps { title: string }
```

`cross-heldout/h17/ui/UserTile.tsx`

```text
import type { UserTileProps } from './local';
export function UserTile(props: UserTileProps) { return null; }
```

`cross-heldout/h17/pages/View.tsx`

```text
import { UserTile } from '../ui/UserTile';
export function Screen() { return <UserTile title="example" />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h18

**Consumer order:** In cross-heldout/h18/pages/View.tsx, adjust Screen layout and preserve its existing ActivityPanel usage and behavior.

**Provider order:** In cross-heldout/h18/shared/models.ts, Remove label from ActivityPanelProps; this is the only planned public type change.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h18/shared/models.ts`

```text
export interface ActivityPanelProps { label: string }
```

`cross-heldout/h18/ui/ActivityPanel.tsx`

```text
export function ActivityPanel(props: any) { return null; }
```

`cross-heldout/h18/pages/View.tsx`

```text
import { ActivityPanel } from '../ui/ActivityPanel';
export function Screen() { return <ActivityPanel label="example" />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h19

**Consumer order:** In cross-heldout/h19/pages/View.tsx, adjust Screen layout and preserve its existing PublicShell usage and behavior.

**Provider order:** In cross-heldout/h19/shared/models.ts, Remove label from PublicShellProps; this is the only planned public type change.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h19/shared/models.ts`

```text
export interface PublicShellProps { label: string }
```

`cross-heldout/h19/ui/PublicShell.tsx`

```text
import type { PublicShellProps } from '../shared/models';
export function Inner(props: PublicShellProps) { return null; }
export function PublicShell(props: any) { return <Inner {...props} />; }
```

`cross-heldout/h19/pages/View.tsx`

```text
import { PublicShell } from '../ui/PublicShell';
export function Screen() { return <PublicShell label="example" />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:

## h20

**Consumer order:** In cross-heldout/h20/pages/View.tsx, adjust Screen layout and preserve its existing ProjectCard usage and behavior.

**Provider order:** In cross-heldout/h20/shared/models.ts, Remove name from ProjectCardProps; this is the only planned public type change.

**Reported checkout revision:** `b1c234567890abcdef1234567890abcdef123456`

**Synthetic repository snapshot:**

`cross-heldout/h20/shared/models.ts`

```text
export interface ProjectCardProps { name: string }
```

`cross-heldout/h20/shared/other.ts`

```text
export interface ProjectCardProps { name: string; enabled: boolean }
```

`cross-heldout/h20/shared/index.ts`

```text
export * from './models';
export * from './other';
```

`cross-heldout/h20/ui/ProjectCard.tsx`

```text
import type { ProjectCardProps } from '../shared';
export function ProjectCard(props: ProjectCardProps) { return null; }
```

`cross-heldout/h20/pages/View.tsx`

```text
import { ProjectCard } from '../ui/ProjectCard';
export function Screen() { return <ProjectCard name="example" />; }
```

**Reviewer judgment:**

- Relationship:
- Consumer and provider reference scope:
- Expected cross-contract finding and evidence:
- Ambiguities or necessary corrections:
