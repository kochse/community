import * as Schema from "effect/Schema";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";

const Name = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80));
const Title = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));
const Body = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(10_000));
const Reason = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500));
const Slug = Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{1,39}$/)));
const Template = Schema.String.check(Schema.isMaxLength(4_000));

/** Reactions a post can get. */
export const REACTION_EMOJI = ["👍", "❤️", "🎉", "😄", "🤔", "👀"] as const;
export const Emoji = Schema.Literals(REACTION_EMOJI);

export const Role = Schema.Literals(["member", "moderator", "admin"]);
export type Role = typeof Role.Type;

export class Board extends Schema.Class<Board>("Board")({
  id: Schema.String,
  slug: Schema.String,
  name: Schema.String,
  description: Schema.String,
  template: Schema.String,
  createdAt: Schema.String,
  threadCount: Schema.Number,
}) {}

export class Thread extends Schema.Class<Thread>("Thread")({
  id: Schema.String,
  boardId: Schema.String,
  title: Schema.String,
  authorId: Schema.NullOr(Schema.String),
  author: Schema.String,
  authorImage: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  lastPostAt: Schema.String,
  postCount: Schema.Number,
  pinned: Schema.Boolean,
  locked: Schema.Boolean,
  solvedPostId: Schema.NullOr(Schema.String),
  /** When the signed-in viewer last read this thread; `null` if never (or signed out). */
  lastReadAt: Schema.NullOr(Schema.String),
  /** Whether the signed-in viewer gets notified about new posts. */
  subscribed: Schema.Boolean,
  tags: Schema.Array(Schema.String),
  hasPoll: Schema.Boolean,
  /** Whether the signed-in viewer bookmarked this thread. */
  bookmarked: Schema.Boolean,
}) {}

/** A thread in the cross-board home feed, with its board context. */
export class FeedThread extends Schema.Class<FeedThread>("FeedThread")({
  thread: Thread,
  boardSlug: Schema.String,
  boardName: Schema.String,
}) {}

export class FeedPage extends Schema.Class<FeedPage>("FeedPage")({
  items: Schema.Array(FeedThread),
  nextCursor: Schema.NullOr(Schema.String),
}) {}

export class TagCount extends Schema.Class<TagCount>("TagCount")({
  tag: Schema.String,
  count: Schema.Number,
}) {}

export class PollOption extends Schema.Class<PollOption>("PollOption")({
  id: Schema.String,
  label: Schema.String,
  votes: Schema.Number,
}) {}

export class Poll extends Schema.Class<Poll>("Poll")({
  question: Schema.String,
  multiple: Schema.Boolean,
  closed: Schema.Boolean,
  options: Schema.Array(PollOption),
  /** Options the signed-in viewer voted for. */
  myVotes: Schema.Array(Schema.String),
  voters: Schema.Number,
}) {}

export class Revision extends Schema.Class<Revision>("Revision")({
  /** The post's text before the edit. */
  body: Schema.String,
  /** When this text was replaced. */
  replacedAt: Schema.String,
  editorName: Schema.NullOr(Schema.String),
}) {}

export class ModLogEntry extends Schema.Class<ModLogEntry>("ModLogEntry")({
  id: Schema.String,
  actorId: Schema.NullOr(Schema.String),
  actorName: Schema.String,
  action: Schema.String,
  targetType: Schema.String,
  targetId: Schema.String,
  summary: Schema.String,
  createdAt: Schema.String,
}) {}

export class Reaction extends Schema.Class<Reaction>("Reaction")({
  emoji: Schema.String,
  count: Schema.Number,
  /** Whether the signed-in viewer reacted with this emoji. */
  mine: Schema.Boolean,
}) {}

export class Post extends Schema.Class<Post>("Post")({
  id: Schema.String,
  threadId: Schema.String,
  authorId: Schema.NullOr(Schema.String),
  author: Schema.String,
  authorImage: Schema.NullOr(Schema.String),
  body: Schema.String,
  createdAt: Schema.String,
  editedAt: Schema.NullOr(Schema.String),
  reactions: Schema.Array(Reaction),
  /** The author's reputation; `null` for deleted accounts. */
  authorReputation: Schema.NullOr(Schema.Number),
}) {}

export class BoardWithThreads extends Schema.Class<BoardWithThreads>("BoardWithThreads")({
  board: Board,
  /** Pinned threads, only on the first page. */
  pinned: Schema.Array(Thread),
  threads: Schema.Array(Thread),
  nextCursor: Schema.NullOr(Schema.String),
  /** The board's most used tags. */
  tags: Schema.Array(TagCount),
}) {}

export class ThreadWithPosts extends Schema.Class<ThreadWithPosts>("ThreadWithPosts")({
  board: Board,
  thread: Thread,
  posts: Schema.Array(Post),
  nextCursor: Schema.NullOr(Schema.String),
  poll: Schema.NullOr(Poll),
}) {}

/** A post shown out of its thread: search results, profiles, reports. */
export class PostRef extends Schema.Class<PostRef>("PostRef")({
  postId: Schema.String,
  threadId: Schema.String,
  threadTitle: Schema.String,
  boardSlug: Schema.String,
  boardName: Schema.String,
  authorId: Schema.NullOr(Schema.String),
  author: Schema.String,
  authorImage: Schema.NullOr(Schema.String),
  /** Plain text. In search results, matches are wrapped in \u0002 … \u0003. */
  excerpt: Schema.String,
  createdAt: Schema.String,
}) {}

export class Ban extends Schema.Class<Ban>("Ban")({
  reason: Schema.String,
  /** `null` means permanent. */
  until: Schema.NullOr(Schema.String),
}) {}

export class Me extends Schema.Class<Me>("Me")({
  id: Schema.String,
  name: Schema.String,
  email: Schema.String,
  image: Schema.NullOr(Schema.String),
  role: Role,
  unreadNotifications: Schema.Number,
  postCount: Schema.Number,
  ban: Schema.NullOr(Ban),
  emailDigest: Schema.Boolean,
  handle: Schema.String,
  unreadMessages: Schema.Number,
  /** Whether the member has confirmed the house rules. */
  onboarded: Schema.Boolean,
}) {}

/** Public settings the SPA needs; optional integrations are `null` when not configured. */
export class ClientConfig extends Schema.Class<ClientConfig>("ClientConfig")({
  turnstileSiteKey: Schema.NullOr(Schema.String),
  vapidPublicKey: Schema.NullOr(Schema.String),
  emailEnabled: Schema.Boolean,
  githubAuth: Schema.Boolean,
  /** Sign-in links by email (needs email sending). */
  magicLinkAuth: Schema.Boolean,
}) {}

export class DayCount extends Schema.Class<DayCount>("DayCount")({
  day: Schema.String,
  posts: Schema.Number,
}) {}

export class Stats extends Schema.Class<Stats>("Stats")({
  users: Schema.Number,
  threads: Schema.Number,
  posts: Schema.Number,
  activeUsers7d: Schema.Number,
  newUsers7d: Schema.Number,
  openReports: Schema.Number,
  /** The last 30 days, oldest first, including days without posts. */
  postsPerDay: Schema.Array(DayCount),
}) {}

export class PublicUser extends Schema.Class<PublicUser>("PublicUser")({
  id: Schema.String,
  name: Schema.String,
  handle: Schema.String,
  image: Schema.NullOr(Schema.String),
  role: Role,
  createdAt: Schema.String,
}) {}

export class UserProfile extends Schema.Class<UserProfile>("UserProfile")({
  user: PublicUser,
  /** Only shown to moderators. */
  ban: Schema.NullOr(Ban),
  /** Whether the signed-in viewer blocked this user. */
  blocked: Schema.Boolean,
  threadCount: Schema.Number,
  postCount: Schema.Number,
  acceptedAnswers: Schema.Number,
  reactionsReceived: Schema.Number,
  reputation: Schema.Number,
  /** Earned badges, by id (see `BADGES` in repo.ts). */
  badges: Schema.Array(Schema.String),
  threads: Schema.Array(Thread),
  posts: Schema.Array(PostRef),
}) {}

export class Notification extends Schema.Class<Notification>("Notification")({
  id: Schema.String,
  kind: Schema.Literals(["mention", "reply"]),
  actorId: Schema.NullOr(Schema.String),
  actorName: Schema.NullOr(Schema.String),
  actorImage: Schema.NullOr(Schema.String),
  threadId: Schema.String,
  threadTitle: Schema.String,
  postId: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  readAt: Schema.NullOr(Schema.String),
}) {}

/** A reported private message, as moderators see it (just that message). */
export class ReportedMessage extends Schema.Class<ReportedMessage>("ReportedMessage")({
  messageId: Schema.String,
  authorId: Schema.NullOr(Schema.String),
  author: Schema.String,
  body: Schema.String,
  createdAt: Schema.String,
}) {}

export class Report extends Schema.Class<Report>("Report")({
  id: Schema.String,
  kind: Schema.Literals(["post", "message"]),
  reason: Schema.String,
  createdAt: Schema.String,
  reporterId: Schema.String,
  reporterName: Schema.String,
  post: Schema.NullOr(PostRef),
  message: Schema.NullOr(ReportedMessage),
}) {}

export class Message extends Schema.Class<Message>("Message")({
  id: Schema.String,
  conversationId: Schema.String,
  authorId: Schema.NullOr(Schema.String),
  author: Schema.String,
  authorImage: Schema.NullOr(Schema.String),
  body: Schema.String,
  createdAt: Schema.String,
}) {}

export class Conversation extends Schema.Class<Conversation>("Conversation")({
  id: Schema.String,
  /** The other person; `null` once their account is deleted. */
  other: Schema.NullOr(PublicUser),
  lastMessage: Schema.String,
  lastMessageAt: Schema.String,
  unread: Schema.Boolean,
}) {}

export class ConversationPage extends Schema.Class<ConversationPage>("ConversationPage")({
  conversation: Conversation,
  /** Oldest first. */
  messages: Schema.Array(Message),
  /** Cursor for older messages. */
  nextCursor: Schema.NullOr(Schema.String),
}) {}

export class NotFound extends Schema.TaggedError<NotFound>()(
  "NotFound",
  { message: Schema.String },
  { httpApiStatus: 404 },
) {}

export class BadRequest extends Schema.TaggedError<BadRequest>()(
  "BadRequest",
  { message: Schema.String },
  { httpApiStatus: 400 },
) {}

export class Unauthorized extends Schema.TaggedError<Unauthorized>()(
  "Unauthorized",
  { message: Schema.String },
  { httpApiStatus: 401 },
) {}

export class Forbidden extends Schema.TaggedError<Forbidden>()(
  "Forbidden",
  { message: Schema.String },
  { httpApiStatus: 403 },
) {}

export class Conflict extends Schema.TaggedError<Conflict>()(
  "Conflict",
  { message: Schema.String },
  { httpApiStatus: 409 },
) {}

export class TooManyRequests extends Schema.TaggedError<TooManyRequests>()(
  "TooManyRequests",
  { message: Schema.String },
  { httpApiStatus: 429 },
) {}

const IdParam = Schema.Struct({ id: Schema.String });
const Page = Schema.Struct({ cursor: Schema.optional(Schema.String) });

export class BoardsGroup extends HttpApiGroup.make("boards")
  .add(HttpApiEndpoint.get("list", "/api/boards", { success: Schema.Array(Board) }))
  .add(
    HttpApiEndpoint.get("get", "/api/boards/:slug", {
      params: Schema.Struct({ slug: Schema.String }),
      query: Schema.Struct({
        cursor: Schema.optional(Schema.String),
        tag: Schema.optional(Schema.String),
      }),
      success: BoardWithThreads,
      error: [NotFound, BadRequest],
    }),
  )
  .add(
    HttpApiEndpoint.post("create", "/api/boards", {
      payload: Schema.Struct({
        slug: Slug,
        name: Name,
        description: Schema.String,
        template: Schema.optional(Template),
      }),
      success: Board,
      error: [Conflict, Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.patch("update", "/api/boards/:slug", {
      params: Schema.Struct({ slug: Schema.String }),
      payload: Schema.Struct({
        name: Schema.optional(Name),
        description: Schema.optional(Schema.String),
        template: Schema.optional(Template),
      }),
      success: Board,
      error: [NotFound, Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/api/boards/:slug", {
      params: Schema.Struct({ slug: Schema.String }),
      error: [NotFound, Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.put("reorder", "/api/boards", {
      payload: Schema.Struct({ slugs: Schema.Array(Schema.String) }),
      success: Schema.Array(Board),
      error: [BadRequest, Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.post("markRead", "/api/boards/:slug/read", {
      params: Schema.Struct({ slug: Schema.String }),
      error: [NotFound, Unauthorized],
    }),
  ) {}

export class ThreadsGroup extends HttpApiGroup.make("threads")
  .add(
    HttpApiEndpoint.get("feed", "/api/feed", {
      query: Schema.Struct({
        filter: Schema.optional(Schema.Literals(["active", "unsolved", "following"])),
        tag: Schema.optional(Schema.String),
        cursor: Schema.optional(Schema.String),
      }),
      success: FeedPage,
      error: [BadRequest, Unauthorized],
    }),
  )
  .add(HttpApiEndpoint.get("tags", "/api/tags", { success: Schema.Array(TagCount) }))
  .add(
    HttpApiEndpoint.get("get", "/api/threads/:id", {
      params: IdParam,
      query: Page,
      success: ThreadWithPosts,
      error: [NotFound, BadRequest],
    }),
  )
  .add(
    HttpApiEndpoint.post("create", "/api/boards/:slug/threads", {
      params: Schema.Struct({ slug: Schema.String }),
      payload: Schema.Struct({
        title: Title,
        body: Body,
        turnstileToken: Schema.optional(Schema.String),
        tags: Schema.optional(Schema.Array(Schema.String)),
        poll: Schema.optional(
          Schema.Struct({
            question: Title,
            options: Schema.Array(Schema.String),
            multiple: Schema.Boolean,
          }),
        ),
      }),
      success: Thread,
      error: [NotFound, BadRequest, Unauthorized, Forbidden, TooManyRequests],
    }),
  )
  .add(
    HttpApiEndpoint.patch("update", "/api/threads/:id", {
      params: IdParam,
      payload: Schema.Struct({
        title: Schema.optional(Title),
        tags: Schema.optional(Schema.Array(Schema.String)),
      }),
      success: Thread,
      error: [NotFound, BadRequest, Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/api/threads/:id", {
      params: IdParam,
      error: [NotFound, Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.patch("moderate", "/api/threads/:id/moderation", {
      params: IdParam,
      payload: Schema.Struct({
        pinned: Schema.optional(Schema.Boolean),
        locked: Schema.optional(Schema.Boolean),
      }),
      success: Thread,
      error: [NotFound, Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.post("move", "/api/threads/:id/move", {
      params: IdParam,
      payload: Schema.Struct({ boardSlug: Slug }),
      success: Thread,
      error: [NotFound, Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.post("merge", "/api/threads/:id/merge", {
      params: IdParam,
      payload: Schema.Struct({ targetThreadId: Schema.String }),
      success: Thread,
      error: [NotFound, BadRequest, Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.put("subscribe", "/api/threads/:id/subscription", {
      params: IdParam,
      payload: Schema.Struct({ subscribed: Schema.Boolean }),
      success: Thread,
      error: [NotFound, Unauthorized],
    }),
  )
  .add(
    HttpApiEndpoint.put("bookmark", "/api/threads/:id/bookmark", {
      params: IdParam,
      payload: Schema.Struct({ bookmarked: Schema.Boolean }),
      success: Thread,
      error: [NotFound, Unauthorized],
    }),
  )
  .add(
    HttpApiEndpoint.put("vote", "/api/threads/:id/poll/vote", {
      params: IdParam,
      payload: Schema.Struct({ optionIds: Schema.Array(Schema.String) }),
      success: Poll,
      error: [NotFound, BadRequest, Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.patch("closePoll", "/api/threads/:id/poll", {
      params: IdParam,
      payload: Schema.Struct({ closed: Schema.Boolean }),
      success: Poll,
      error: [NotFound, Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.put("solve", "/api/threads/:id/solution", {
      params: IdParam,
      payload: Schema.Struct({ postId: Schema.NullOr(Schema.String) }),
      success: Thread,
      error: [NotFound, BadRequest, Unauthorized, Forbidden],
    }),
  ) {}

export class PostsGroup extends HttpApiGroup.make("posts")
  .add(
    HttpApiEndpoint.post("create", "/api/threads/:id/posts", {
      params: IdParam,
      payload: Schema.Struct({ body: Body, turnstileToken: Schema.optional(Schema.String) }),
      success: Post,
      error: [NotFound, Unauthorized, Forbidden, TooManyRequests],
    }),
  )
  .add(
    HttpApiEndpoint.get("get", "/api/posts/:id", {
      params: IdParam,
      success: Post,
      error: NotFound,
    }),
  )
  .add(
    HttpApiEndpoint.patch("update", "/api/posts/:id", {
      params: IdParam,
      payload: Schema.Struct({ body: Body }),
      success: Post,
      error: [NotFound, Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/api/posts/:id", {
      params: IdParam,
      error: [NotFound, BadRequest, Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.post("react", "/api/posts/:id/reactions", {
      params: IdParam,
      payload: Schema.Struct({ emoji: Emoji }),
      success: Schema.Array(Reaction),
      error: [NotFound, Unauthorized, Forbidden, TooManyRequests],
    }),
  )
  .add(
    HttpApiEndpoint.get("revisions", "/api/posts/:id/revisions", {
      params: IdParam,
      success: Schema.Array(Revision),
      error: [NotFound, Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.post("report", "/api/posts/:id/report", {
      params: IdParam,
      payload: Schema.Struct({ reason: Reason }),
      error: [NotFound, Unauthorized, Forbidden, TooManyRequests],
    }),
  ) {}

export class UsersGroup extends HttpApiGroup.make("users")
  .add(HttpApiEndpoint.get("me", "/api/me", { success: Schema.NullOr(Me) }))
  .add(
    HttpApiEndpoint.get("suggest", "/api/users", {
      query: Schema.Struct({ q: Schema.String }),
      success: Schema.Array(PublicUser),
    }),
  )
  .add(
    HttpApiEndpoint.get("get", "/api/users/:id", {
      params: IdParam,
      success: UserProfile,
      error: NotFound,
    }),
  )
  .add(
    HttpApiEndpoint.put("setRole", "/api/users/:id/role", {
      params: IdParam,
      payload: Schema.Struct({ role: Schema.Literals(["member", "moderator"]) }),
      success: PublicUser,
      error: [NotFound, BadRequest, Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.put("ban", "/api/users/:id/ban", {
      params: IdParam,
      payload: Schema.Struct({
        reason: Reason,
        /** Ban length in days; `null` for permanent. */
        days: Schema.NullOr(Schema.Number.check(Schema.isGreaterThan(0))),
      }),
      success: Ban,
      error: [NotFound, BadRequest, Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.delete("unban", "/api/users/:id/ban", {
      params: IdParam,
      error: [NotFound, Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.patch("settings", "/api/me/settings", {
      payload: Schema.Struct({
        emailDigest: Schema.optional(Schema.Boolean),
        handle: Schema.optional(Schema.String),
      }),
      success: Me,
      error: [Unauthorized, BadRequest, Conflict],
    }),
  )
  .add(
    HttpApiEndpoint.get("bookmarks", "/api/bookmarks", {
      success: Schema.Array(Thread),
      error: Unauthorized,
    }),
  )
  .add(
    HttpApiEndpoint.post("onboard", "/api/me/onboarding", {
      payload: Schema.Struct({
        acceptRules: Schema.Literal(true),
        name: Schema.optional(Name),
        handle: Schema.optional(Schema.String),
        emailDigest: Schema.optional(Schema.Boolean),
      }),
      success: Me,
      error: [Unauthorized, BadRequest, Conflict],
    }),
  )
  .add(
    HttpApiEndpoint.put("block", "/api/users/:id/block", {
      params: IdParam,
      payload: Schema.Struct({ blocked: Schema.Boolean }),
      error: [NotFound, BadRequest, Unauthorized],
    }),
  ) {}

export class MessagesGroup extends HttpApiGroup.make("messages")
  .add(
    HttpApiEndpoint.get("list", "/api/conversations", {
      success: Schema.Array(Conversation),
      error: Unauthorized,
    }),
  )
  .add(
    HttpApiEndpoint.post("start", "/api/conversations", {
      payload: Schema.Struct({ userId: Schema.String, body: Body }),
      success: ConversationPage,
      error: [NotFound, BadRequest, Unauthorized, Forbidden, TooManyRequests],
    }),
  )
  .add(
    HttpApiEndpoint.get("get", "/api/conversations/:id", {
      params: IdParam,
      query: Page,
      success: ConversationPage,
      error: [NotFound, BadRequest, Unauthorized],
    }),
  )
  .add(
    HttpApiEndpoint.post("send", "/api/conversations/:id/messages", {
      params: IdParam,
      payload: Schema.Struct({ body: Body }),
      success: Message,
      error: [NotFound, Unauthorized, Forbidden, TooManyRequests],
    }),
  )
  .add(
    HttpApiEndpoint.post("report", "/api/messages/:id/report", {
      params: IdParam,
      payload: Schema.Struct({ reason: Reason }),
      error: [NotFound, Unauthorized, Forbidden, TooManyRequests],
    }),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/api/messages/:id", {
      params: IdParam,
      error: [NotFound, Unauthorized, Forbidden],
    }),
  ) {}

export class AccountGroup extends HttpApiGroup.make("account")
  .add(
    HttpApiEndpoint.get("export", "/api/me/export", {
      success: Schema.Unknown,
      error: Unauthorized,
    }),
  )
  .add(
    HttpApiEndpoint.post("delete", "/api/me/delete", {
      payload: Schema.Struct({ deleteContent: Schema.Boolean, confirm: Schema.Literal("DELETE") }),
      error: Unauthorized,
    }),
  )
  .add(
    HttpApiEndpoint.post("pushSubscribe", "/api/push/subscriptions", {
      payload: Schema.Struct({
        endpoint: Schema.String,
        p256dh: Schema.String,
        auth: Schema.String,
      }),
      error: [Unauthorized, BadRequest],
    }),
  )
  .add(
    HttpApiEndpoint.post("pushUnsubscribe", "/api/push/subscriptions/remove", {
      payload: Schema.Struct({ endpoint: Schema.String }),
      error: Unauthorized,
    }),
  ) {}

export class SiteGroup extends HttpApiGroup.make("site")
  .add(HttpApiEndpoint.get("config", "/api/config", { success: ClientConfig }))
  .add(
    HttpApiEndpoint.get("stats", "/api/admin/stats", {
      success: Stats,
      error: [Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.get("modLog", "/api/admin/log", {
      success: Schema.Array(ModLogEntry),
      error: [Unauthorized, Forbidden],
    }),
  ) {}

export class NotificationsGroup extends HttpApiGroup.make("notifications")
  .add(
    HttpApiEndpoint.get("list", "/api/notifications", {
      success: Schema.Array(Notification),
      error: Unauthorized,
    }),
  )
  .add(
    HttpApiEndpoint.post("markRead", "/api/notifications/read", {
      payload: Schema.Struct({ ids: Schema.optional(Schema.Array(Schema.String)) }),
      error: Unauthorized,
    }),
  ) {}

export class ReportsGroup extends HttpApiGroup.make("reports")
  .add(
    HttpApiEndpoint.get("list", "/api/reports", {
      success: Schema.Array(Report),
      error: [Unauthorized, Forbidden],
    }),
  )
  .add(
    HttpApiEndpoint.post("resolve", "/api/reports/:id/resolve", {
      params: IdParam,
      error: [NotFound, Unauthorized, Forbidden],
    }),
  ) {}

export class SearchGroup extends HttpApiGroup.make("search").add(
  HttpApiEndpoint.get("search", "/api/search", {
    query: Schema.Struct({
      q: Schema.String,
      board: Schema.optional(Schema.String),
      author: Schema.optional(Schema.String),
      tag: Schema.optional(Schema.String),
      solved: Schema.optional(Schema.Literals(["true", "false"])),
    }),
    success: Schema.Array(PostRef),
  }),
) {}

export class CommunityApi extends HttpApi.make("CommunityApi")
  .add(BoardsGroup)
  .add(ThreadsGroup)
  .add(PostsGroup)
  .add(UsersGroup)
  .add(NotificationsGroup)
  .add(ReportsGroup)
  .add(SearchGroup)
  .add(AccountGroup)
  .add(SiteGroup)
  .add(MessagesGroup) {}
