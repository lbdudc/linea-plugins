/**
 * How many issues wait for a person, beside the Agents tab of LINEA's bar. It asks the service every few minutes while the window is in
 * view (the service keeps the issues a little while, so this costs little), and the agents' pages tell it at once whenever they read
 * the issues. A LINEA without nav badges simply shows none.
 */
const EVERY_MS = 3 * 60_000;
const TITLE = { en: 'waiting for you', es: 'esperándote', gl: 'agardándote' };

let ui = null;
let navId = null;
let timer = null;

/** The pages say how many wait, when they have just read the issues. */
export function setWaiting(count) {
  ui?.setNavBadge?.(navId, count, { title: TITLE });
}

async function ask() {
  if (typeof document !== 'undefined' && document.hidden) return;
  try {
    // straight on the app's client: a count in the background does not light the pages' loading bar
    const { data } = await ui.api.get('/plugins/agents-plugin/api/agents/issues/waiting');
    setWaiting(Number(data?.count) || 0);
  } catch {
    // (signed out, or the service is down: the count stays as it was)
  }
}

export function startNavBadge(theUi, id) {
  if (!theUi?.setNavBadge || timer) return;
  ui = theUi;
  navId = id;
  ask();
  timer = setInterval(ask, EVERY_MS);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (!document.hidden) ask(); });
}
