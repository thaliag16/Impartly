import "server-only";

// The real dependency for the /reports server actions: the service-role RPC (server-only
// SQL functions that take the user id). Kept here, behind "server-only", so the action file
// never imports the admin client itself (lib/supabase/boundary.test.ts).

import type { Rpc } from "../mail/token-store";
import { adminRpc, createAdminClient } from "../supabase/admin";

export function reportsRpc(): Rpc {
  return adminRpc(createAdminClient());
}
