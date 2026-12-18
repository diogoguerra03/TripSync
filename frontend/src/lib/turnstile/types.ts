/** Why the challenge cannot hand out a token right now. */
export type CaptchaProblem = 'script' | 'challenge' | 'unsupported';

export type TurnstileChallengeProps = {
  siteKey: string;
  /** Bumped by the gate to ask for a fresh challenge (after a token was spent, expired or failed). */
  resetSignal: number;
  onToken: (token: string) => void;
  onExpired: () => void;
  onProblem: (problem: CaptchaProblem) => void;
};
