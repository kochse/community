import * as Schema from "effect/Schema";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";

const Name = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80));
const Title = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));
const Body = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(10_000));
const Slug = Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{1,39}$/)));

export class Board extends Schema.Class<Board>("Board")({
  id: Schema.String,
  slug: Schema.String,
  name: Schema.String,
  description: Schema.String,
  createdAt: Schema.String,
  threadCount: Schema.Number,
}) {}

export class Thread extends Schema.Class<Thread>("Thread")({
  id: Schema.String,
  boardId: Schema.String,
  title: Schema.String,
  author: Schema.String,
  authorImage: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  lastPostAt: Schema.String,
  postCount: Schema.Number,
}) {}

export class Post extends Schema.Class<Post>("Post")({
  id: Schema.String,
  threadId: Schema.String,
  author: Schema.String,
  authorImage: Schema.NullOr(Schema.String),
  body: Schema.String,
  createdAt: Schema.String,
}) {}

export class BoardWithThreads extends Schema.Class<BoardWithThreads>("BoardWithThreads")({
  board: Board,
  threads: Schema.Array(Thread),
}) {}

export class ThreadWithPosts extends Schema.Class<ThreadWithPosts>("ThreadWithPosts")({
  board: Board,
  thread: Thread,
  posts: Schema.Array(Post),
}) {}

export class NotFound extends Schema.TaggedError<NotFound>()(
  "NotFound",
  { message: Schema.String },
  { httpApiStatus: 404 },
) {}

export class Unauthorized extends Schema.TaggedError<Unauthorized>()(
  "Unauthorized",
  { message: Schema.String },
  { httpApiStatus: 401 },
) {}

export class Conflict extends Schema.TaggedError<Conflict>()(
  "Conflict",
  { message: Schema.String },
  { httpApiStatus: 409 },
) {}

export class BoardsGroup extends HttpApiGroup.make("boards")
  .add(HttpApiEndpoint.get("list", "/api/boards", { success: Schema.Array(Board) }))
  .add(
    HttpApiEndpoint.get("get", "/api/boards/:slug", {
      params: Schema.Struct({ slug: Schema.String }),
      success: BoardWithThreads,
      error: NotFound,
    }),
  )
  .add(
    HttpApiEndpoint.post("create", "/api/boards", {
      payload: Schema.Struct({ slug: Slug, name: Name, description: Schema.String }),
      success: Board,
      error: [Conflict, Unauthorized],
    }),
  ) {}

export class ThreadsGroup extends HttpApiGroup.make("threads")
  .add(
    HttpApiEndpoint.get("get", "/api/threads/:id", {
      params: Schema.Struct({ id: Schema.String }),
      success: ThreadWithPosts,
      error: NotFound,
    }),
  )
  .add(
    HttpApiEndpoint.post("create", "/api/boards/:slug/threads", {
      params: Schema.Struct({ slug: Schema.String }),
      payload: Schema.Struct({ title: Title, body: Body }),
      success: Thread,
      error: [NotFound, Unauthorized],
    }),
  ) {}

export class PostsGroup extends HttpApiGroup.make("posts").add(
  HttpApiEndpoint.post("create", "/api/threads/:id/posts", {
    params: Schema.Struct({ id: Schema.String }),
    payload: Schema.Struct({ body: Body }),
    success: Post,
    error: [NotFound, Unauthorized],
  }),
) {}

export class CommunityApi extends HttpApi.make("CommunityApi")
  .add(BoardsGroup)
  .add(ThreadsGroup)
  .add(PostsGroup) {}
