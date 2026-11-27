import { SplashScreen, useGlobalSearchParams, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import { QueryProvider } from '@/api/QueryProvider';
import { FeedbackProvider } from '@/components/feedback';
import { useFocusRingStyles } from '@/components/web/focusRingCss';
import { usePageTitle } from '@/components/web/pageTitle';
import { trackFocus } from '@/components/webDialog';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { RootNavigator } from '@/features/auth/RootNavigator';

// The screen under a modal route. Opening /trips/new directly (reload, deep link) therefore starts
// with My Trips below the dialog, and closing it has somewhere to go.
export const unstable_settings = { anchor: '(tabs)' };

// Hold the splash screen until the stored session has been read (see RootNavigator).
SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  // Web: lets a dialog hand focus back to the button that opened it.
  useEffect(trackFocus, []);
  useFocusRingStyles();
  const { section } = useGlobalSearchParams<{ section?: string }>();
  usePageTitle(usePathname(), section);

  return (
    <AuthProvider>
      <QueryProvider>
        <StatusBar style="dark" />
        {/* Toasts and dialogs, over every screen (including modals); cleared with the session. */}
        <FeedbackProvider>
          <RootNavigator />
        </FeedbackProvider>
      </QueryProvider>
    </AuthProvider>
  );
}
