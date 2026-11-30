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
  author: string;
  authorImage: string | null;
  createdAt: string;
  lastPostAt: string;
  postCount: number;
}

export interface Post {
  id: string;
  threadId: string;
  author: string;
  authorImage: string | null;
  body: string;
  createdAt: string;
}

export interface BoardWithThreads {
  board: Board;
  threads: Thread[];
}

export interface ThreadWithPosts {
  board: Board;
  thread: Thread;
  posts: Post[];
}
