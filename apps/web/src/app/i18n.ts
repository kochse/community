import { Injectable, signal } from "@angular/core";

export type Lang = "en" | "de";
export const LANGS: { code: Lang; label: string }[] = [
  { code: "en", label: "English" },
  { code: "de", label: "Deutsch" },
];

type N = { n: number };
const plural = (one: string, many: string) => (p: N) =>
  p.n === 1 ? one : many.replace("{n}", String(p.n));

const en = {
  // App shell
  "app.search": "Search posts…",
  "app.notifications": (p: N) => `Notifications, ${p.n} unread`,
  "app.moderation": "Moderation",
  "app.signIn": "Sign in with Google",
  "app.signOut": "Sign out",
  "app.banned": (p: { until: string; reason: string }) =>
    `You are banned${p.until ? ` until ${p.until}` : ""} and can't post: ${p.reason}`,
  "app.language": "Language",

  // Common
  "common.boards": "Boards",
  "common.loading": "Loading…",
  "common.save": "Save",
  "common.saved": "Saved",
  "common.cancel": "Cancel",
  "common.delete": "Delete",
  "common.edit": "Edit",
  "common.signInTo": "to continue.",
  "common.posts": plural("1 post", "{n} posts"),
  "common.threads": plural("1 thread", "{n} threads"),
  "common.by": (p: { name: string }) => `by ${p.name}`,
  "common.lastPost": (p: { when: string }) => `last post ${p.when}`,
  "common.in": (p: { board: string }) => `in ${p.board}`,
  "common.loadMore": "Load more",
  "common.error": "Something went wrong.",
  "time.justNow": "just now",

  // Errors (fallbacks by HTTP status)
  "error.400": "Please check your input.",
  "error.401": "Please sign in first.",
  "error.403": "You're not allowed to do that.",
  "error.404": "Not found.",
  "error.429": "Slow down — try again in a minute.",

  // Boards
  "boards.title": "Boards",
  "boards.empty": "No boards yet.",
  "boards.loadError": "Could not load boards.",
  "boards.create": "Create a board",
  "boards.name": "Name",
  "boards.slug": "Slug",
  "boards.description": "Description",
  "boards.createButton": "Create board",
  "boards.manage": "Manage boards",
  "boards.moveUp": "Move up",
  "boards.moveDown": "Move down",
  "boards.confirmDelete": (p: { name: string; n: number }) =>
    `Delete "${p.name}" with its ${p.n} threads? This can't be undone.`,

  // Board
  "board.notFound": "Board not found.",
  "board.empty": "No threads yet — start the first one.",
  "board.loadMore": "Load more threads",
  "board.newThread": "New thread",
  "board.threadTitle": "Title",
  "board.postThread": "Post thread",
  "board.signInToPost": "to post.",

  // Thread list
  "row.newPosts": "New posts",
  "row.pinned": "Pinned",
  "row.locked": "Locked",
  "row.solved": "✓ Solved",

  // Thread
  "thread.notFound": "Thread not found.",
  "thread.jumpToAnswer": "Jump to answer",
  "thread.editTitle": "Edit title",
  "thread.delete": "Delete thread",
  "thread.pin": "Pin",
  "thread.unpin": "Unpin",
  "thread.lock": "Lock",
  "thread.unlock": "Unlock",
  "thread.follow": "🔔 Follow",
  "thread.following": "🔕 Unfollow",
  "thread.followHint": "Get notified about new replies",
  "thread.live": "live",
  "thread.offline": "offline",
  "thread.liveHint": "New posts appear automatically",
  "thread.reconnecting": "Reconnecting…",
  "thread.edited": "edited",
  "thread.new": "new",
  "thread.answer": "✓ Answer",
  "thread.addReaction": "Add reaction",
  "thread.markAnswer": "Mark as answer",
  "thread.unmarkAnswer": "Unmark answer",
  "thread.quote": "Quote",
  "thread.report": "Report",
  "thread.wrote": (p: { name: string }) => `${p.name} wrote:`,
  "thread.loadMore": "Load more replies",
  "thread.reply": "Reply",
  "thread.postReply": "Post reply",
  "thread.locked": "🔒 This thread is locked.",
  "thread.confirmDeletePost": "Delete this post?",
  "thread.confirmDeleteThread": "Delete this thread and all its posts?",
  "thread.reportPrompt": "Why are you reporting this post?",
  "thread.reported": "Thanks — a moderator will take a look.",

  // Composer
  "composer.write": "Write",
  "composer.preview": "Preview",
  "composer.image": "🖼 Image",
  "composer.uploading": "Uploading…",
  "composer.message": "Message",
  "composer.nothing": "Nothing to preview.",
  "composer.hint": "Markdown: **bold**, _italic_, `code`, lists, links. Mention people with @.",
  "composer.draft": "Draft restored",
  "composer.verify": "Please confirm you're human — it's your first post.",

  // Profile and settings
  "profile.title": "Profile",
  "profile.changePicture": "Change picture",
  "profile.viewPublic": "View public profile",
  "profile.edit": "Edit profile",
  "profile.name": "Name",
  "profile.signInToSee": "to see your profile.",
  "settings.notifications": "Notifications",
  "settings.emailDigest": "Weekly email with unread notifications",
  "settings.push": "Browser notifications",
  "settings.pushOn": "On for this browser",
  "settings.pushEnable": "Turn on",
  "settings.pushDisable": "Turn off",
  "settings.pushDenied": "Notifications are blocked in your browser settings.",
  "settings.pushUnsupported": "This browser doesn't support push notifications.",
  "settings.data": "Your data",
  "settings.export": "Download my data",
  "settings.deleteTitle": "Delete account",
  "settings.deleteHint":
    "Your account, reactions and notifications are deleted. Your posts stay, shown as “Deleted user”, unless you remove them too.",
  "settings.deleteContent": "Also delete all my threads and posts",
  "settings.deleteConfirm": "Type DELETE to confirm",
  "settings.deleteButton": "Delete my account",
  "settings.deleted": "Your account was deleted.",

  // Public profile
  "user.notFound": "User not found.",
  "user.joined": (p: { when: string }) => `joined ${p.when}`,
  "user.editYours": "Edit your profile",
  "user.role": "Role",
  "user.roleHint":
    "Moderators can pin, lock, edit and delete any post, ban members, and handle reports.",
  "user.makeMod": "Make moderator",
  "user.removeMod": "Remove moderator",
  "user.recentThreads": "Recent threads",
  "user.recentPosts": "Recent posts",
  "user.noThreads": "No threads yet.",
  "user.noPosts": "No posts yet.",
  "user.searchPosts": "Search their posts",
  "user.ban": "Ban",
  "user.banTitle": "Ban this member",
  "user.banReason": "Reason",
  "user.banLength": "Length",
  "user.banDays": plural("1 day", "{n} days"),
  "user.banForever": "Permanent",
  "user.unban": "Lift ban",
  "user.bannedUntil": (p: { until: string; reason: string }) =>
    `Banned ${p.until ? `until ${p.until}` : "permanently"}: ${p.reason}`,
  "role.member": "member",
  "role.moderator": "moderator",
  "role.admin": "admin",

  // Notifications
  "notifications.title": "Notifications",
  "notifications.markAll": "Mark all read",
  "notifications.signIn": "to see your notifications.",
  "notifications.loadError": "Could not load notifications.",
  "notifications.mention": "mentioned you in",
  "notifications.reply": "replied in",
  "notifications.someone": "Someone",
  "notifications.empty": "Nothing yet. Follow threads to hear about new replies.",

  // Search
  "search.title": "Search",
  "search.prompt": "Type something into the search box above.",
  "search.searching": "Searching…",
  "search.failed": "Search failed.",
  "search.results": plural("1 result", "{n} results"),
  "search.empty": "Nothing found.",
  "search.allBoards": "All boards",
  "search.solvedOnly": "Only solved threads",
  "search.byAuthor": (p: { name: string }) => `Posts by ${p.name}`,
  "search.clearAuthor": "Remove author filter",

  // Moderation
  "mod.title": "Moderation",
  "mod.onlyMods": "Only moderators can see this page.",
  "mod.loadError": "Could not load reports.",
  "mod.open": "Open reports",
  "mod.reported": (p: { when: string }) => `reported ${p.when}:`,
  "mod.dismiss": "Dismiss",
  "mod.deletePost": "Delete post",
  "mod.confirmOpening": "That's the thread's opening post. Delete the whole thread?",
  "mod.empty": "No open reports. 🎉",
  "mod.dashboard": "Dashboard",

  // Admin dashboard
  "admin.title": "Dashboard",
  "admin.users": "Members",
  "admin.threads": "Threads",
  "admin.posts": "Posts",
  "admin.active": "Active (7 days)",
  "admin.newUsers": "New members (7 days)",
  "admin.reports": "Open reports",
  "admin.postsPerDay": "Posts per day, last 30 days",
  "admin.table": "Show as table",
  "admin.postsOn": (p: { n: number; day: string }) =>
    `${p.n} ${p.n === 1 ? "post" : "posts"} on ${p.day}`,

  // Tech community additions
  "app.signInGithub": "Sign in with GitHub",
  "app.theme": "Theme",
  "app.themeSystem": "System",
  "app.themeLight": "Light",
  "app.themeDark": "Dark",
  "app.rss": "RSS",
  "app.commandPalette": "Quick jump (Ctrl+K)",

  "feed.boards": "Boards",
  "feed.active": "Active",
  "feed.unsolved": "Unsolved",
  "feed.following": "Following",
  "feed.empty": "No threads here yet.",
  "feed.clearTag": "Clear tag filter",
  "feed.tagFilter": (p: { tag: string }) => `Tag: #${p.tag}`,

  "board.template": "Thread template (optional)",
  "board.templatePlaceholder": "## Problem\n\n## Minimal example\n",
  "board.tags": "Tags (comma-separated, up to 5)",
  "board.tagsPlaceholder": "typescript, cloudflare, question",
  "board.rss": "RSS feed",

  "thread.copyLink": "Copy link",
  "thread.copied": "Copied!",
  "thread.jumpToUnread": "Jump to first unread ↓",
  "thread.tags": "Tags",

  "code.copy": "Copy",
  "code.copied": "Copied!",

  "search.allTags": "All tags",

  "palette.placeholder": "Jump to a board, action, or search…",
  "palette.searchFor": (p: { q: string }) => `Search posts for “${p.q}”`,
  "palette.boards": "Boards",
  "palette.actions": "Actions",
  "palette.home": "Home",
  "palette.search": "Search",
  "palette.notifications": "Notifications",
  "palette.profile": "Profile",
  "palette.moderation": "Moderation",
  "palette.toggleTheme": "Switch theme (System / Light / Dark)",
  "palette.empty": "No matches.",
};

export type Key = keyof typeof en;
type Entry<K extends Key> = (typeof en)[K];
type Args<K extends Key> = Entry<K> extends (p: infer P) => string ? [P] : [];

/** Every English key must be translated, with the same parameters. */
const de: { [K in Key]: Entry<K> } = {
  "app.search": "Beiträge durchsuchen…",
  "app.notifications": (p) => `Benachrichtigungen, ${p.n} ungelesen`,
  "app.moderation": "Moderation",
  "app.signIn": "Mit Google anmelden",
  "app.signOut": "Abmelden",
  "app.banned": (p) =>
    `Du bist${p.until ? ` bis ${p.until}` : ""} gesperrt und kannst nichts posten: ${p.reason}`,
  "app.language": "Sprache",

  "common.boards": "Boards",
  "common.loading": "Lädt…",
  "common.save": "Speichern",
  "common.saved": "Gespeichert",
  "common.cancel": "Abbrechen",
  "common.delete": "Löschen",
  "common.edit": "Bearbeiten",
  "common.signInTo": "um fortzufahren.",
  "common.posts": plural("1 Beitrag", "{n} Beiträge"),
  "common.threads": plural("1 Thread", "{n} Threads"),
  "common.by": (p) => `von ${p.name}`,
  "common.lastPost": (p) => `letzter Beitrag ${p.when}`,
  "common.in": (p) => `in ${p.board}`,
  "common.loadMore": "Mehr laden",
  "common.error": "Etwas ist schiefgelaufen.",
  "time.justNow": "gerade eben",

  "error.400": "Bitte prüfe deine Eingabe.",
  "error.401": "Bitte melde dich zuerst an.",
  "error.403": "Das darfst du nicht.",
  "error.404": "Nicht gefunden.",
  "error.429": "Langsam — versuch es in einer Minute noch mal.",

  "boards.title": "Boards",
  "boards.empty": "Noch keine Boards.",
  "boards.loadError": "Boards konnten nicht geladen werden.",
  "boards.create": "Board anlegen",
  "boards.name": "Name",
  "boards.slug": "Kürzel",
  "boards.description": "Beschreibung",
  "boards.createButton": "Board anlegen",
  "boards.manage": "Boards verwalten",
  "boards.moveUp": "Nach oben",
  "boards.moveDown": "Nach unten",
  "boards.confirmDelete": (p) =>
    `„${p.name}“ mit allen ${p.n} Threads löschen? Das lässt sich nicht rückgängig machen.`,

  "board.notFound": "Board nicht gefunden.",
  "board.empty": "Noch keine Threads — fang den ersten an.",
  "board.loadMore": "Weitere Threads laden",
  "board.newThread": "Neuer Thread",
  "board.threadTitle": "Titel",
  "board.postThread": "Thread erstellen",
  "board.signInToPost": "um zu posten.",

  "row.newPosts": "Neue Beiträge",
  "row.pinned": "Angepinnt",
  "row.locked": "Gesperrt",
  "row.solved": "✓ Gelöst",

  "thread.notFound": "Thread nicht gefunden.",
  "thread.jumpToAnswer": "Zur Antwort springen",
  "thread.editTitle": "Titel bearbeiten",
  "thread.delete": "Thread löschen",
  "thread.pin": "Anpinnen",
  "thread.unpin": "Lösen",
  "thread.lock": "Sperren",
  "thread.unlock": "Entsperren",
  "thread.follow": "🔔 Folgen",
  "thread.following": "🔕 Nicht mehr folgen",
  "thread.followHint": "Bei neuen Antworten benachrichtigt werden",
  "thread.live": "live",
  "thread.offline": "offline",
  "thread.liveHint": "Neue Beiträge erscheinen automatisch",
  "thread.reconnecting": "Verbinde neu…",
  "thread.edited": "bearbeitet",
  "thread.new": "neu",
  "thread.answer": "✓ Antwort",
  "thread.addReaction": "Reaktion hinzufügen",
  "thread.markAnswer": "Als Antwort markieren",
  "thread.unmarkAnswer": "Antwort-Markierung entfernen",
  "thread.quote": "Zitieren",
  "thread.report": "Melden",
  "thread.wrote": (p) => `${p.name} schrieb:`,
  "thread.loadMore": "Weitere Antworten laden",
  "thread.reply": "Antworten",
  "thread.postReply": "Antwort senden",
  "thread.locked": "🔒 Dieser Thread ist gesperrt.",
  "thread.confirmDeletePost": "Diesen Beitrag löschen?",
  "thread.confirmDeleteThread": "Diesen Thread mit allen Beiträgen löschen?",
  "thread.reportPrompt": "Warum meldest du diesen Beitrag?",
  "thread.reported": "Danke — ein Moderator schaut es sich an.",

  "composer.write": "Schreiben",
  "composer.preview": "Vorschau",
  "composer.image": "🖼 Bild",
  "composer.uploading": "Lädt hoch…",
  "composer.message": "Nachricht",
  "composer.nothing": "Nichts zum Anzeigen.",
  "composer.hint": "Markdown: **fett**, _kursiv_, `Code`, Listen, Links. Erwähne Leute mit @.",
  "composer.draft": "Entwurf wiederhergestellt",
  "composer.verify": "Bitte bestätige, dass du ein Mensch bist — es ist dein erster Beitrag.",

  "profile.title": "Profil",
  "profile.changePicture": "Bild ändern",
  "profile.viewPublic": "Öffentliches Profil ansehen",
  "profile.edit": "Profil bearbeiten",
  "profile.name": "Name",
  "profile.signInToSee": "um dein Profil zu sehen.",
  "settings.notifications": "Benachrichtigungen",
  "settings.emailDigest": "Wöchentliche E-Mail mit ungelesenen Benachrichtigungen",
  "settings.push": "Browser-Benachrichtigungen",
  "settings.pushOn": "In diesem Browser aktiv",
  "settings.pushEnable": "Einschalten",
  "settings.pushDisable": "Ausschalten",
  "settings.pushDenied": "Benachrichtigungen sind in deinen Browser-Einstellungen blockiert.",
  "settings.pushUnsupported": "Dieser Browser unterstützt keine Push-Benachrichtigungen.",
  "settings.data": "Deine Daten",
  "settings.export": "Meine Daten herunterladen",
  "settings.deleteTitle": "Konto löschen",
  "settings.deleteHint":
    "Dein Konto, deine Reaktionen und Benachrichtigungen werden gelöscht. Deine Beiträge bleiben als „Deleted user“ stehen, außer du löschst sie mit.",
  "settings.deleteContent": "Auch alle meine Threads und Beiträge löschen",
  "settings.deleteConfirm": "Zum Bestätigen DELETE eingeben",
  "settings.deleteButton": "Mein Konto löschen",
  "settings.deleted": "Dein Konto wurde gelöscht.",

  "user.notFound": "Nutzer nicht gefunden.",
  "user.joined": (p) => `dabei seit ${p.when}`,
  "user.editYours": "Dein Profil bearbeiten",
  "user.role": "Rolle",
  "user.roleHint":
    "Moderatoren können Threads anpinnen und sperren, alle Beiträge bearbeiten und löschen, Mitglieder sperren und Meldungen bearbeiten.",
  "user.makeMod": "Zum Moderator machen",
  "user.removeMod": "Moderator entfernen",
  "user.recentThreads": "Neueste Threads",
  "user.recentPosts": "Neueste Beiträge",
  "user.noThreads": "Noch keine Threads.",
  "user.noPosts": "Noch keine Beiträge.",
  "user.searchPosts": "Beiträge durchsuchen",
  "user.ban": "Sperren",
  "user.banTitle": "Mitglied sperren",
  "user.banReason": "Grund",
  "user.banLength": "Dauer",
  "user.banDays": plural("1 Tag", "{n} Tage"),
  "user.banForever": "Dauerhaft",
  "user.unban": "Sperre aufheben",
  "user.bannedUntil": (p) => `Gesperrt ${p.until ? `bis ${p.until}` : "auf Dauer"}: ${p.reason}`,
  "role.member": "Mitglied",
  "role.moderator": "Moderator",
  "role.admin": "Admin",

  "notifications.title": "Benachrichtigungen",
  "notifications.markAll": "Alle als gelesen markieren",
  "notifications.signIn": "um deine Benachrichtigungen zu sehen.",
  "notifications.loadError": "Benachrichtigungen konnten nicht geladen werden.",
  "notifications.mention": "hat dich erwähnt in",
  "notifications.reply": "hat geantwortet in",
  "notifications.someone": "Jemand",
  "notifications.empty": "Noch nichts. Folge Threads, um von neuen Antworten zu erfahren.",

  "search.title": "Suche",
  "search.prompt": "Gib oben einen Suchbegriff ein.",
  "search.searching": "Sucht…",
  "search.failed": "Suche fehlgeschlagen.",
  "search.results": plural("1 Treffer", "{n} Treffer"),
  "search.empty": "Nichts gefunden.",
  "search.allBoards": "Alle Boards",
  "search.solvedOnly": "Nur gelöste Threads",
  "search.byAuthor": (p) => `Beiträge von ${p.name}`,
  "search.clearAuthor": "Autorfilter entfernen",

  "mod.title": "Moderation",
  "mod.onlyMods": "Nur Moderatoren können diese Seite sehen.",
  "mod.loadError": "Meldungen konnten nicht geladen werden.",
  "mod.open": "Offene Meldungen",
  "mod.reported": (p) => `meldete ${p.when}:`,
  "mod.dismiss": "Verwerfen",
  "mod.deletePost": "Beitrag löschen",
  "mod.confirmOpening": "Das ist der erste Beitrag des Threads. Den ganzen Thread löschen?",
  "mod.empty": "Keine offenen Meldungen. 🎉",
  "mod.dashboard": "Dashboard",

  "admin.title": "Dashboard",
  "admin.users": "Mitglieder",
  "admin.threads": "Threads",
  "admin.posts": "Beiträge",
  "admin.active": "Aktiv (7 Tage)",
  "admin.newUsers": "Neue Mitglieder (7 Tage)",
  "admin.reports": "Offene Meldungen",
  "admin.postsPerDay": "Beiträge pro Tag, letzte 30 Tage",
  "admin.table": "Als Tabelle anzeigen",
  "admin.postsOn": (p) => `${p.n} ${p.n === 1 ? "Beitrag" : "Beiträge"} am ${p.day}`,

  "app.signInGithub": "Mit GitHub anmelden",
  "app.theme": "Design",
  "app.themeSystem": "System",
  "app.themeLight": "Hell",
  "app.themeDark": "Dunkel",
  "app.rss": "RSS",
  "app.commandPalette": "Schnellsprung (Strg+K)",

  "feed.boards": "Boards",
  "feed.active": "Aktiv",
  "feed.unsolved": "Ungelöst",
  "feed.following": "Gefolgt",
  "feed.empty": "Hier gibt es noch keine Threads.",
  "feed.clearTag": "Tag-Filter entfernen",
  "feed.tagFilter": (p) => `Tag: #${p.tag}`,

  "board.template": "Thread-Vorlage (optional)",
  "board.templatePlaceholder": "## Problem\n\n## Minimales Beispiel\n",
  "board.tags": "Tags (kommagetrennt, bis zu 5)",
  "board.tagsPlaceholder": "typescript, cloudflare, frage",
  "board.rss": "RSS-Feed",

  "thread.copyLink": "Link kopieren",
  "thread.copied": "Kopiert!",
  "thread.jumpToUnread": "Zum ersten ungelesenen ↓",
  "thread.tags": "Tags",

  "code.copy": "Kopieren",
  "code.copied": "Kopiert!",

  "search.allTags": "Alle Tags",

  "palette.placeholder": "Zu Board, Aktion oder Suche springen…",
  "palette.searchFor": (p) => `Nach „${p.q}“ suchen`,
  "palette.boards": "Boards",
  "palette.actions": "Aktionen",
  "palette.home": "Startseite",
  "palette.search": "Suche",
  "palette.notifications": "Benachrichtigungen",
  "palette.profile": "Profil",
  "palette.moderation": "Moderation",
  "palette.toggleTheme": "Design wechseln (System / Hell / Dunkel)",
  "palette.empty": "Keine Treffer.",
};

const dictionaries: Record<Lang, { [K in Key]: Entry<K> }> = { en, de };
const STORAGE_KEY = "lang";

const initialLang = (): Lang => {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === "en" || stored === "de") return stored;
  return navigator.language.toLowerCase().startsWith("de") ? "de" : "en";
};

/** The UI language; fixed for the page's lifetime (switching reloads). */
export const LANG: Lang = initialLang();

/** Translates a key in the current language. */
export const t = <K extends Key>(key: K, ...args: Args<K>): string => {
  const entry = dictionaries[LANG][key] as string | ((p: unknown) => string);
  return typeof entry === "function" ? entry(args[0]) : entry;
};

/** UI strings in English or German. Changing the language reloads the page. */
@Injectable({ providedIn: "root" })
export class I18n {
  readonly lang = signal<Lang>(LANG);
  readonly t = t;

  constructor() {
    document.documentElement.lang = LANG;
  }

  /** Formats an ISO date as a short local date. */
  readonly date = (iso: string) => new Date(iso).toLocaleDateString(LANG, { dateStyle: "medium" });

  setLang(lang: Lang) {
    if (lang === LANG) return;
    localStorage.setItem(STORAGE_KEY, lang);
    location.reload();
  }
}
