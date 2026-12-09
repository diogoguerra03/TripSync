import type { BottomTabNavigationOptions } from 'expo-router/js-tabs';
import { Easing } from 'react-native';

import { duration, easing, SCREEN_DISTANCE } from '@/theme';

type TransitionOptions = Pick<
  BottomTabNavigationOptions,
  'sceneStyleInterpolator' | 'transitionSpec'
>;

/**
 * The transition between the screens of the tabs: My Trips, Profile and a trip's page, in that
 * order from left to right. A screen further right (opening a trip from My Trips) comes in from the
 * right while the one that was shown leaves to the left and fades; going back (the back arrow,
 * My Trips, the browser's Back) runs the other way. Same duration both ways (`duration.navigation`),
 * opacity and a short translation only: nothing is resized, nothing waits for it (the new screen is
 * there, and usable, from the first frame), and a navigation during it starts from where it is.
 *
 * While the app is not ready (hydration, the first frame: a deep link or a reload shows its screen at
 * once) and with reduced motion, the same transition takes no time at all. It is never switched
 * off (`animation: 'none'`): the navigator would then change how it holds its screens, and on
 * native (react-native-screens) that remounts every screen of the tabs.
 */
export function tabTransition(enabled: boolean): TransitionOptions {
  return {
    sceneStyleInterpolator: ({ current }) => ({
      sceneStyle: {
        opacity: current.progress.interpolate({
          inputRange: [-1, 0, 1],
          outputRange: [0, 1, 0],
        }),
        transform: [
          {
            translateX: current.progress.interpolate({
              inputRange: [-1, 0, 1],
              outputRange: [-SCREEN_DISTANCE, 0, SCREEN_DISTANCE],
            }),
          },
        ],
      },
    }),
    transitionSpec: {
      animation: 'timing',
      config: {
        duration: enabled ? duration.navigation : duration.instant,
        easing: Easing.bezier(...easing.standard),
      },
    },
  };
}
