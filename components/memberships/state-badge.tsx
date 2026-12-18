import { STATE_LABEL, type MembershipState } from "@/lib/memberships/pure";
import { Badge } from "@/components/ui/badge";

const TONE: Record<MembershipState, "neutral" | "info" | "warning" | "success" | "danger"> = { PENDING: "warning", NOT_STARTED: "info", ACTIVE: "success", EXPIRING: "warning", EXPIRED: "danger", USED_UP: "danger", CANCELLED: "neutral" };
export const StateBadge = ({ state }: { state: MembershipState }) => <Badge tone={TONE[state]} data-testid="membership-state">{STATE_LABEL[state]}</Badge>;
