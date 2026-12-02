/** Error messages the API returns, in the language the client asked for (Accept-Language). */

export type Lang = "en" | "de";

const en = {
  invalidCursor: "Invalid cursor.",
  signIn: "Please sign in first.",
  slowDown: "Slow down — try again in a minute.",
  verifyFirst: "Please complete the verification before your first post.",
  onlyMods: "Only moderators can do that.",
  ownPosts: "You can only change your own posts.",
  ownThreads: "You can only change your own threads.",
  banned: (p: { until: string; reason: string }) =>
    `You are banned${p.until ? ` until ${p.until}` : ""}: ${p.reason}`,
  boardNotFound: (p: { slug: string }) => `Board "${p.slug}" not found.`,
  boardExists: (p: { slug: string }) => `Board "${p.slug}" already exists.`,
  onlyAdminsBoards: "Only admins can manage boards.",
  listEveryBoard: "List every board exactly once.",
  threadNotFound: "Thread not found.",
  postNotFound: "Post not found.",
  postNotInThread: "That post is not in this thread.",
  threadLocked: "This thread is locked.",
  deleteOpening: "Delete the thread to remove its opening post.",
  noOpenReport: "No open report with that id.",
  userNotFound: "User not found.",
  onlyAdminsRoles: "Only admins can change roles.",
  adminsFromEnv: "Admins are set with ADMIN_EMAILS, not here.",
  cantBanMods: "Moderators and admins can't be banned.",
  invalidPushEndpoint: "Invalid push endpoint.",
  handleInvalid: "Handles have 3–30 letters, digits or underscores.",
  handleTaken: (p: { handle: string }) => `@${p.handle} is already taken.`,
  invalidTags: "Tags have 1–24 lowercase letters, digits or dashes; at most 5 per thread.",
  pollInvalid: "A poll needs a question and 2–10 different options.",
  pollMissing: "This thread has no poll.",
  pollClosed: "This poll is closed.",
  pollChoice: "Pick one of the poll's options.",
  pollSingle: "This poll allows only one choice.",
  revisionsHidden: "Only the author and moderators can see earlier versions.",
  conversationNotFound: "Conversation not found.",
  messageSelf: "You can't message yourself.",
  messageBlocked: "You can't message this person.",
  imageType: "Use a PNG, JPEG, WebP or GIF image.",
  imageTooBig: (p: { mb: number }) => `Image must be ${p.mb} MB or smaller.`,
  emptyUpload: "Empty upload.",
  websocketExpected: "Expected a WebSocket upgrade.",
  onboardingRequired: "Please confirm the house rules first (Welcome page).",
  messageNotFound: "Message not found.",
  cannotMergeSelf: "Cannot merge a thread into itself.",
};

type Key = keyof typeof en;
type Entry<K extends Key> = (typeof en)[K];

const de: { [K in Key]: Entry<K> } = {
  invalidCursor: "Ungültige Seitenmarke.",
  signIn: "Bitte melde dich zuerst an.",
  slowDown: "Langsam — versuch es in einer Minute noch mal.",
  verifyFirst: "Bitte schließe vor deinem ersten Beitrag die Prüfung ab.",
  onlyMods: "Das dürfen nur Moderatoren.",
  ownPosts: "Du kannst nur deine eigenen Beiträge ändern.",
  ownThreads: "Du kannst nur deine eigenen Threads ändern.",
  banned: (p) => `Du bist${p.until ? ` bis ${p.until}` : ""} gesperrt: ${p.reason}`,
  boardNotFound: (p) => `Board „${p.slug}“ nicht gefunden.`,
  boardExists: (p) => `Board „${p.slug}“ gibt es schon.`,
  onlyAdminsBoards: "Boards dürfen nur Admins verwalten.",
  listEveryBoard: "Jedes Board muss genau einmal vorkommen.",
  threadNotFound: "Thread nicht gefunden.",
  postNotFound: "Beitrag nicht gefunden.",
  postNotInThread: "Dieser Beitrag gehört nicht zu diesem Thread.",
  threadLocked: "Dieser Thread ist gesperrt.",
  deleteOpening: "Lösch den Thread, um seinen ersten Beitrag zu entfernen.",
  noOpenReport: "Keine offene Meldung mit dieser ID.",
  userNotFound: "Nutzer nicht gefunden.",
  onlyAdminsRoles: "Rollen dürfen nur Admins ändern.",
  adminsFromEnv: "Admins werden über ADMIN_EMAILS festgelegt, nicht hier.",
  cantBanMods: "Moderatoren und Admins können nicht gesperrt werden.",
  invalidPushEndpoint: "Ungültiger Push-Endpunkt.",
  handleInvalid: "Handles haben 3–30 Buchstaben, Ziffern oder Unterstriche.",
  handleTaken: (p) => `@${p.handle} ist schon vergeben.`,
  invalidTags:
    "Tags haben 1–24 Kleinbuchstaben, Ziffern oder Bindestriche; höchstens 5 pro Thread.",
  pollInvalid: "Eine Umfrage braucht eine Frage und 2–10 verschiedene Antworten.",
  pollMissing: "Dieser Thread hat keine Umfrage.",
  pollClosed: "Diese Umfrage ist geschlossen.",
  pollChoice: "Wähl eine der Antworten der Umfrage.",
  pollSingle: "Bei dieser Umfrage ist nur eine Antwort erlaubt.",
  revisionsHidden: "Frühere Fassungen sehen nur der Autor und Moderatoren.",
  conversationNotFound: "Unterhaltung nicht gefunden.",
  messageSelf: "Du kannst dir nicht selbst schreiben.",
  messageBlocked: "Du kannst dieser Person nicht schreiben.",
  imageType: "Bitte ein PNG-, JPEG-, WebP- oder GIF-Bild verwenden.",
  imageTooBig: (p) => `Das Bild darf höchstens ${p.mb} MB groß sein.`,
  emptyUpload: "Leerer Upload.",
  websocketExpected: "WebSocket-Upgrade erwartet.",
  onboardingRequired: "Bitte bestätige zuerst die Hausregeln (Willkommensseite).",
  messageNotFound: "Nachricht nicht gefunden.",
  cannotMergeSelf: "Ein Thread kann nicht mit sich selbst zusammengeführt werden.",
};

const dictionaries: Record<Lang, { [K in Key]: Entry<K> }> = { en, de };

type Args<K extends Key> = Entry<K> extends (p: infer P) => string ? [P] : [];
export type Messages = <K extends Key>(key: K, ...args: Args<K>) => string;

export const messages =
  (lang: Lang): Messages =>
  (key, ...args) => {
    const entry = dictionaries[lang][key] as string | ((p: unknown) => string);
    return typeof entry === "function" ? entry(args[0]) : entry;
  };

/** Picks German when the client prefers it (`Accept-Language: de…`), else English. */
export const langFrom = (acceptLanguage: string | null | undefined): Lang =>
  /^\s*de\b/i.test(acceptLanguage ?? "") ? "de" : "en";
