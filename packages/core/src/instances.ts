import type { InstanceId } from "@codeforge/contracts";

/** Accounts seeded on first boot; fixed ids keep threads from before M5 bound to them. */
export const REPLAY_INSTANCE_ID = "ins_00000000-0000-7000-8000-000000000001" as InstanceId;
export const CLAUDE_INSTANCE_ID = "ins_00000000-0000-7000-8000-000000000002" as InstanceId;
export const CODEX_INSTANCE_ID = "ins_00000000-0000-7000-8000-000000000003" as InstanceId;
