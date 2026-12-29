/** Distance to the end of the thread that still counts as "at the bottom". */
export const BOTTOM_MARGIN_PX = 80;

export type ScrollReading = {
  /** Was the thread following the newest message before this event? */
  following: boolean;
  /** Position before and after this scroll event. */
  previousTop: number;
  top: number;
  distanceToBottom: number;
  /** Is a gesture of the person moving the thread right now? */
  byPerson: boolean;
};

/**
 * Does the thread keep following the newest message after a scroll event?
 *
 * Being far from the bottom is not enough to stop: when several messages arrive,
 * or rows outside the screen get their real height, the content grows and the
 * bottom moves away without anyone scrolling. Only a movement UP made by the
 * person stops it; reaching the bottom starts it again.
 */
export function nextFollowing({ following, previousTop, top, distanceToBottom, byPerson }: ScrollReading): boolean {
  if (distanceToBottom < BOTTOM_MARGIN_PX) return true;
  if (byPerson && top < previousTop - 1) return false;
  return following;
}
