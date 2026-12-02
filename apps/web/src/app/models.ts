export type Role = "member" | "moderator" | "admin";

export interface Board {
  id: string;
  slug: string;
  name: string;
  description: string;
  template: string;
  createdAt: string;
  threadCount: number;
}

export interface Thread {
  id: string;
  boardId: string;
  title: string;
  authorId: string | null;
  author: string;
  authorImage: string | null;
  createdAt: string;
  lastPostAt: string;
  postCount: number;
  pinned: boolean;
  locked: boolean;
  solvedPostId: string | null;
  /** When the signed-in viewer last read the thread; `null` if never (or signed out). */
  lastReadAt: string | null;
  /** Whether the signed-in viewer gets notified about new posts. */
  subscribed: boolean;
  tags: string[];
  hasPoll: boolean;
  bookmarked: boolean;
}

export type FeedFilter = "active" | "unsolved" | "following";

export interface FeedThread {
  thread: Thread;
  boardSlug: string;
  boardName: string;
}

export interface FeedPage {
  items: FeedThread[];
  nextCursor: string | null;
}

export interface GitHubPreview {
  kind: "repo" | "issue" | "pull";
  url: string;
  owner: string;
  repo: string;
  title: string;
  description: string;
  language: string | null;
  stars: number | null;
  state: string | null;
  number: number | null;
}

export interface TagCount {
  tag: string;
  count: number;
}

export interface PollOption {
  id: string;
  label: string;
  votes: number;
}

export interface Poll {
  question: string;
  multiple: boolean;
  closed: boolean;
  options: PollOption[];
  myVotes: string[];
  voters: number;
}

export interface Revision {
  body: string;
  replacedAt: string;
  editorName: string | null;
}

export interface ModLogEntry {
  id: string;
  actorId: string | null;
  actorName: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  createdAt: string;
}

export interface Message {
  id: string;
  conversationId: string;
  authorId: string | null;
  author: string;
  authorImage: string | null;
  body: string;
  createdAt: string;
}

export interface Conversation {
  id: string;
  other: PublicUser | null;
  lastMessage: string;
  lastMessageAt: string;
  unread: boolean;
}

export interface ConversationPage {
  conversation: Conversation;
  messages: Message[];
  nextCursor: string | null;
}

export interface Reaction {
  emoji: string;
  count: number;
  mine: boolean;
}

export interface Post {
  id: string;
  threadId: string;
  authorId: string | null;
  author: string;
  authorImage: string | null;
  body: string;
  createdAt: string;
  editedAt: string | null;
  reactions: Reaction[];
  authorReputation: number | null;
}

export interface BoardWithThreads {
  board: Board;
  pinned: Thread[];
  threads: Thread[];
  nextCursor: string | null;
  tags: TagCount[];
}

export interface ThreadWithPosts {
  board: Board;
  thread: Thread;
  posts: Post[];
  nextCursor: string | null;
  poll: Poll | null;
}

export interface PostRef {
  postId: string;
  threadId: string;
  threadTitle: string;
  boardSlug: string;
  boardName: string;
  authorId: string | null;
  author: string;
  authorImage: string | null;
  /** Plain text; in search results matches are wrapped in \u0002 … \u0003. */
  excerpt: string;
  createdAt: string;
}

export interface Ban {
  reason: string;
  /** `null` means permanent. */
  until: string | null;
}

export interface ClientConfig {
  turnstileSiteKey: string | null;
  vapidPublicKey: string | null;
  emailEnabled: boolean;
  githubAuth: boolean;
  magicLinkAuth: boolean;
}

export interface Stats {
  users: number;
  threads: number;
  posts: number;
  activeUsers7d: number;
  newUsers7d: number;
  openReports: number;
  postsPerDay: { day: string; posts: number }[];
}

export interface Me {
  id: string;
  name: string;
  email: string;
  image: string | null;
  role: Role;
  unreadNotifications: number;
  postCount: number;
  ban: Ban | null;
  emailDigest: boolean;
  handle: string;
  unreadMessages: number;
  onboarded: boolean;
}

export interface PublicUser {
  id: string;
  name: string;
  handle: string;
  image: string | null;
  role: Role;
  createdAt: string;
}

export interface UserProfile {
  user: PublicUser;
  /** Only shown to moderators. */
  ban: Ban | null;
  /** Whether the signed-in viewer blocked this user. */
  blocked: boolean;
  threadCount: number;
  postCount: number;
  acceptedAnswers: number;
  reactionsReceived: number;
  reputation: number;
  badges: string[];
  threads: Thread[];
  posts: PostRef[];
}

export interface Notification {
  id: string;
  kind: "mention" | "reply";
  actorId: string | null;
  actorName: string | null;
  actorImage: string | null;
  threadId: string;
  threadTitle: string;
  postId: string | null;
  createdAt: string;
  readAt: string | null;
}

export interface ReportedMessage {
  messageId: string;
  authorId: string | null;
  author: string;
  body: string;
  createdAt: string;
}

export interface Report {
  id: string;
  kind: "post" | "message";
  reason: string;
  createdAt: string;
  reporterId: string;
  reporterName: string;
  post: PostRef | null;
  message: ReportedMessage | null;
}

export interface PresenceMember {
  id: string;
  name: string;
  image: string | null;
}

export interface TypingMember {
  id: string;
  name: string;
}

export interface PresenceEvent {
  type: "presence";
  viewers: number;
  members: PresenceMember[];
  typing: TypingMember[];
}

/** Live events for a thread or conversation, sent over its WebSocket. */
export type LiveEvent =
  | { type: "post"; postId: string }
  | { type: "post-deleted"; postId: string }
  | { type: "thread" }
  | { type: "thread-deleted" }
  | { type: "message"; messageId: string }
  | PresenceEvent;

export const REACTION_EMOJI = ["👍", "❤️", "🎉", "😄", "🤔", "👀"] as const;
