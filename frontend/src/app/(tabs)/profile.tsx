import { useAuth } from '@/features/auth/AuthProvider';
import { ProfileScreen } from '@/features/profile/ProfileScreen';

export default function ProfileRoute() {
  const { user } = useAuth();
  // The profile state lives in the screen. Keying it by user guarantees that a different user never
  // starts from the previous one's profile or unsaved edits, even if the screen stays mounted.
  return <ProfileScreen key={user?.id ?? 'anonymous'} />;
}
