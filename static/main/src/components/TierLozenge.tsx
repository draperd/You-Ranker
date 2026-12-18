import Lozenge from "@atlaskit/lozenge";
import type { Tier } from "../ranking";

/** The tier names, as the lozenge (and the e2e tests) show them. */
export const TIER_NAMES: Record<Tier, string> = {
  1: "Done",
  2: "In Progress",
  3: "To Do",
};

/** Each tier's lozenge appearance: green Done, blue In Progress, grey To Do. */
export const TIER_APPEARANCE: Record<
  Tier,
  "success" | "inprogress" | "default"
> = {
  1: "success",
  2: "inprogress",
  3: "default",
};

/** The issue's tier as a lozenge, named for its status category. */
export function TierLozenge({
  tier,
  testId = "tier-lozenge",
}: {
  tier: Tier;
  /** The lozenge's testId, so e2e can read the tier order off the rows. */
  testId?: string;
}) {
  return (
    <Lozenge appearance={TIER_APPEARANCE[tier]} testId={testId}>
      {TIER_NAMES[tier]}
    </Lozenge>
  );
}
