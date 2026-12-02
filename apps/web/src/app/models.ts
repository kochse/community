export type Role = "member" | "moderator" | "admin";

export interface Board {
  id: string;
  slug: string;
  name: string;
  description: string;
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
}

export interface BoardWithThreads {
  board: Board;
  pinned: Thread[];
  threads: Thread[];
  nextCursor: string | null;
}

export interface ThreadWithPosts {
  board: Board;
  thread: Thread;
  posts: Post[];
  nextCursor: string | null;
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

export interface Me {
  id: string;
  name: string;
  email: string;
  image: string | null;
  role: Role;
  unreadNotifications: number;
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
  threadCount: number;
  postCount: number;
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

export interface Report {
  id: string;
  reason: string;
  createdAt: string;
  reporterId: string;
  reporterName: string;
  post: PostRef;
}

/** Live events for a thread, sent over its WebSocket. */
export type LiveEvent =
  | { type: "post"; postId: string }
  | { type: "post-deleted"; postId: string }
  | { type: "thread" }
  | { type: "thread-deleted" };

export const REACTION_EMOJI = ["👍", "❤️", "🎉", "😄", "🤔", "👀"] as const;
