/// Plain data classes for what the git CLI reports.
library;

enum FileState { modified, added, deleted, renamed, copied, untracked, conflicted, typeChanged }

/// One path from `git status`. A file can show up twice: once staged
/// (index) and once unstaged (worktree).
class FileChange {
  const FileChange({required this.path, required this.state, required this.staged, this.originalPath});

  final String path;
  final String? originalPath;
  final FileState state;
  final bool staged;

  String get fileName => path.split('/').last;

  String get directory {
    final i = path.lastIndexOf('/');
    return i < 0 ? '' : path.substring(0, i);
  }

  @override
  bool operator ==(Object other) =>
      other is FileChange && other.path == path && other.staged == staged && other.state == state;

  @override
  int get hashCode => Object.hash(path, staged, state);

  @override
  String toString() => 'FileChange($path, $state, staged: $staged)';
}

class RepoStatus {
  const RepoStatus({
    required this.branch,
    required this.upstream,
    required this.ahead,
    required this.behind,
    required this.staged,
    required this.unstaged,
    this.detached = false,
    this.noCommits = false,
  });

  static const empty = RepoStatus(branch: null, upstream: null, ahead: 0, behind: 0, staged: [], unstaged: []);

  /// Current branch, or null when HEAD is detached.
  final String? branch;
  final String? upstream;
  final int ahead;
  final int behind;
  final List<FileChange> staged;
  final List<FileChange> unstaged;
  final bool detached;
  final bool noCommits;

  bool get isClean => staged.isEmpty && unstaged.isEmpty;
  bool get hasConflicts => unstaged.any((f) => f.state == FileState.conflicted);
}

class Commit {
  const Commit({
    required this.hash,
    required this.shortHash,
    required this.parents,
    required this.authorName,
    required this.authorEmail,
    required this.date,
    required this.refs,
    required this.subject,
  });

  final String hash;
  final String shortHash;
  final List<String> parents;
  final String authorName;
  final String authorEmail;
  final DateTime date;
  final List<RefLabel> refs;
  final String subject;

  bool get isMerge => parents.length > 1;
}

enum RefLabelKind { head, local, remote, tag }

/// A ref decoration shown next to a commit in the history.
class RefLabel {
  const RefLabel(this.name, this.kind, {this.isHead = false});

  /// Parses one entry of `%D` produced with `--decorate=full`.
  factory RefLabel.parse(String decoration) {
    var d = decoration;
    var isHead = false;
    if (d.startsWith('HEAD -> ')) {
      isHead = true;
      d = d.substring(8);
    }
    if (d == 'HEAD') return const RefLabel('HEAD', RefLabelKind.head, isHead: true);
    if (d.startsWith('tag: ')) d = d.substring(5);
    if (d.startsWith('refs/heads/')) return RefLabel(d.substring(11), RefLabelKind.local, isHead: isHead);
    if (d.startsWith('refs/remotes/')) return RefLabel(d.substring(13), RefLabelKind.remote);
    if (d.startsWith('refs/tags/')) return RefLabel(d.substring(10), RefLabelKind.tag);
    return RefLabel(d, RefLabelKind.local, isHead: isHead);
  }

  final String name;
  final RefLabelKind kind;

  /// The branch HEAD points to.
  final bool isHead;

  @override
  bool operator ==(Object other) =>
      other is RefLabel && other.name == name && other.kind == kind && other.isHead == isHead;

  @override
  int get hashCode => Object.hash(name, kind, isHead);

  @override
  String toString() => 'RefLabel($name, $kind${isHead ? ', head' : ''})';
}

class CommitDetails {
  const CommitDetails({required this.commit, required this.body, required this.files});

  final Commit commit;
  final String body;
  final List<FileDiff> files;
}

enum RefKind { local, remote, tag }

class GitRef {
  const GitRef({
    required this.name,
    required this.fullName,
    required this.kind,
    required this.hash,
    this.upstream,
    this.track = '',
    this.isHead = false,
  });

  /// Short name, e.g. `main`, `origin/main`, `v1.0`.
  final String name;
  final String fullName;
  final RefKind kind;
  final String hash;
  final String? upstream;

  /// e.g. `[ahead 1, behind 2]`, `[gone]` or empty.
  final String track;
  final bool isHead;

  /// For remote refs: the part after the remote name (`origin/feat/x` -> `feat/x`).
  String get remoteBranch {
    final i = name.indexOf('/');
    return i < 0 ? name : name.substring(i + 1);
  }
}

class Stash {
  const Stash({required this.ref, required this.message});

  /// e.g. `stash@{0}`
  final String ref;
  final String message;
}

enum DiffLineKind { context, added, removed, hunk, meta }

class DiffLine {
  const DiffLine(this.kind, this.text, {this.oldLine, this.newLine});

  final DiffLineKind kind;
  final String text;
  final int? oldLine;
  final int? newLine;
}

class FileDiff {
  const FileDiff({
    required this.oldPath,
    required this.newPath,
    required this.lines,
    this.binary = false,
    this.status = FileState.modified,
  });

  final String oldPath;
  final String newPath;
  final List<DiffLine> lines;
  final bool binary;
  final FileState status;

  String get path => newPath == '/dev/null' ? oldPath : newPath;

  int get additions => lines.where((l) => l.kind == DiffLineKind.added).length;
  int get deletions => lines.where((l) => l.kind == DiffLineKind.removed).length;
}
