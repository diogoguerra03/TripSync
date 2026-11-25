import { AccountSetupGate } from '@/features/username/AccountSetupGate';

/** Forced account completion (loading /me, retry, username). Only exists while signed in and incomplete. */
export default function AccountSetupRoute() {
  return <AccountSetupGate />;
}
