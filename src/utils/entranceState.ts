// In-memory entrance animation flag: persists across client-side page transitions,
// resets automatically whenever the site is reloaded / refreshed.
let hasPlayed = false;

export const hasPlayedEntrance = (): boolean => hasPlayed;

export const markEntrancePlayed = (): void => {
  hasPlayed = true;
};
