/// Parsers for git's machine-readable output. Kept free of `dart:io` so
/// they can be unit-tested with plain strings.
library;

import 'models.dart';

/// Field separator in `--format` strings (`%x1f`).
const fieldSep = '\x1f';

/// Record separator in `--format` strings (`%x1e`).
const recordSep = '\x1e';

FileState _stateFor(String c) => switch (c) {
  'M' => FileState.modified,
  'A' => FileState.added,
  'D' => FileState.deleted,
  'R' => FileState.renamed,
  'C' => FileState.copied,
  'T' => FileState.typeChanged,
  'U' => FileState.conflicted,
  '?' => FileState.untracked,
  _ => FileState.modified,
};

bool _isConflict(String x, String y) => x == 'U' || y == 'U' || (x == 'A' && y == 'A') || (x == 'D' && y == 'D');

/// Parses `git status --porcelain=v1 -b -z`.
RepoStatus parseStatus(String out) {
  final tokens = out.split('\x00');
  String? branch;
  String? upstream;
  var ahead = 0;
  var behind = 0;
  var detached = false;
  var noCommits = false;
  final staged = <FileChange>[];
  final unstaged = <FileChange>[];

  for (var i = 0; i < tokens.length; i++) {
    final t = tokens[i];
    if (t.isEmpty) continue;
    if (t.startsWith('## ')) {
      var head = t.substring(3);
      if (head.startsWith('No commits yet on ')) {
        noCommits = true;
        branch = head.substring('No commits yet on '.length);
        continue;
      }
      if (head.startsWith('HEAD (no branch)')) {
        detached = true;
        continue;
      }
      final bracket = RegExp(r' \[(.*)\]$').firstMatch(head);
      if (bracket != null) {
        for (final part in bracket.group(1)!.split(', ')) {
          if (part.startsWith('ahead ')) ahead = int.tryParse(part.substring(6)) ?? 0;
          if (part.startsWith('behind ')) behind = int.tryParse(part.substring(7)) ?? 0;
        }
        head = head.substring(0, bracket.start);
      }
      final dots = head.indexOf('...');
      if (dots >= 0) {
        branch = head.substring(0, dots);
        upstream = head.substring(dots + 3);
      } else {
        branch = head;
      }
      continue;
    }
    if (t.length < 4) continue;
    final x = t[0];
    final y = t[1];
    final path = t.substring(3);
    String? orig;
    if (x == 'R' || x == 'C') {
      // Rename/copy: the next NUL-separated token is the source path.
      orig = i + 1 < tokens.length ? tokens[++i] : null;
    }

    if (x == '?' && y == '?') {
      unstaged.add(FileChange(path: path, state: FileState.untracked, staged: false));
      continue;
    }
    if (x == '!') continue; // ignored files
    if (_isConflict(x, y)) {
      unstaged.add(FileChange(path: path, state: FileState.conflicted, staged: false));
      continue;
    }
    if (x != ' ') {
      staged.add(FileChange(path: path, state: _stateFor(x), staged: true, originalPath: orig));
    }
    if (y != ' ') {
      unstaged.add(FileChange(path: path, state: _stateFor(y), staged: false));
    }
  }

  return RepoStatus(
    branch: branch,
    upstream: upstream,
    ahead: ahead,
    behind: behind,
    staged: staged,
    unstaged: unstaged,
    detached: detached,
    noCommits: noCommits,
  );
}

/// The `--format` string matching [parseLog] (use with `--decorate=full`).
const logFormat = '%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s%x1e';

List<Commit> parseLog(String out) {
  final commits = <Commit>[];
  for (var record in out.split(recordSep)) {
    record = record.trimLeft(); // git puts a newline between records
    if (record.isEmpty) continue;
    final f = record.split(fieldSep);
    if (f.length < 8) continue;
    commits.add(
      Commit(
        hash: f[0],
        shortHash: f[1],
        parents: f[2].isEmpty ? const [] : f[2].split(' '),
        authorName: f[3],
        authorEmail: f[4],
        date: DateTime.fromMillisecondsSinceEpoch((int.tryParse(f[5]) ?? 0) * 1000),
        refs: f[6].isEmpty
            ? const []
            : [
                for (final d in f[6].split(', '))
                  if (!d.endsWith('/HEAD')) RefLabel.parse(d),
              ],
        subject: f.sublist(7).join(fieldSep).trimRight(),
      ),
    );
  }
  return commits;
}

/// The `--format` string matching [parseRefs].
const refFormat =
    '%(refname)%1f%(refname:short)%1f%(objectname:short)%1f%(upstream:short)%1f%(upstream:track)%1f%(HEAD)';

List<GitRef> parseRefs(String out) {
  final refs = <GitRef>[];
  for (final line in out.split('\n')) {
    if (line.isEmpty) continue;
    final f = line.split(fieldSep);
    if (f.length < 6) continue;
    final full = f[0];
    final kind = full.startsWith('refs/heads/')
        ? RefKind.local
        : full.startsWith('refs/remotes/')
        ? RefKind.remote
        : RefKind.tag;
    // `origin/HEAD` is a symbolic pointer, not a branch worth listing.
    if (kind == RefKind.remote && full.endsWith('/HEAD')) continue;
    refs.add(
      GitRef(
        name: f[1],
        fullName: full,
        kind: kind,
        hash: f[2],
        upstream: f[3].isEmpty ? null : f[3],
        track: f[4],
        isHead: f[5] == '*',
      ),
    );
  }
  return refs;
}

List<Stash> parseStashes(String out) => [
  for (final line in out.split('\n'))
    if (line.contains(fieldSep))
      Stash(ref: line.split(fieldSep)[0], message: line.split(fieldSep).sublist(1).join(fieldSep)),
];

final _hunkHeader = RegExp(r'^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@');

/// Parses unified diff output (from `git diff`, `git show`, ...) into one
/// [FileDiff] per file. Text before the first `diff --git` (e.g. a commit
/// header) is ignored.
List<FileDiff> parseDiff(String out) {
  final files = <FileDiff>[];
  String? oldPath;
  String? newPath;
  var lines = <DiffLine>[];
  var binary = false;
  var status = FileState.modified;
  var inFile = false;
  var inHunk = false;
  var oldNo = 0;
  var newNo = 0;

  void flush() {
    if (!inFile) return;
    files.add(
      FileDiff(
        oldPath: oldPath ?? newPath ?? '',
        newPath: newPath ?? oldPath ?? '',
        lines: lines,
        binary: binary,
        status: status,
      ),
    );
  }

  for (final line in out.split('\n')) {
    if (line.startsWith('diff --git ')) {
      flush();
      inFile = true;
      inHunk = false;
      binary = false;
      status = FileState.modified;
      lines = <DiffLine>[];
      // `diff --git a/x b/x` - good enough as a fallback; the ---/+++ and
      // rename lines below give the exact paths.
      final m = RegExp(r'^diff --git a/(.*) b/(.*)$').firstMatch(line);
      oldPath = m?.group(1);
      newPath = m?.group(2);
      continue;
    }
    if (!inFile) continue;

    if (!inHunk) {
      if (line.startsWith('new file mode')) {
        status = FileState.added;
      } else if (line.startsWith('deleted file mode')) {
        status = FileState.deleted;
      } else if (line.startsWith('rename from ')) {
        status = FileState.renamed;
        oldPath = line.substring(12);
      } else if (line.startsWith('rename to ')) {
        newPath = line.substring(10);
      } else if (line.startsWith('--- ')) {
        final p = line.substring(4);
        if (p != '/dev/null') oldPath = p.startsWith('a/') ? p.substring(2) : p;
        continue;
      } else if (line.startsWith('+++ ')) {
        final p = line.substring(4);
        if (p != '/dev/null') newPath = p.startsWith('b/') ? p.substring(2) : p;
        continue;
      } else if (line.startsWith('Binary files ')) {
        binary = true;
      }
    }

    final hunk = _hunkHeader.firstMatch(line);
    if (hunk != null) {
      inHunk = true;
      oldNo = int.parse(hunk.group(1)!);
      newNo = int.parse(hunk.group(2)!);
      lines.add(DiffLine(DiffLineKind.hunk, line));
      continue;
    }
    if (!inHunk) continue;

    if (line.startsWith('+')) {
      lines.add(DiffLine(DiffLineKind.added, line.substring(1), newLine: newNo++));
    } else if (line.startsWith('-')) {
      lines.add(DiffLine(DiffLineKind.removed, line.substring(1), oldLine: oldNo++));
    } else if (line.startsWith(' ')) {
      lines.add(DiffLine(DiffLineKind.context, line.substring(1), oldLine: oldNo++, newLine: newNo++));
    } else if (line.startsWith(r'\')) {
      lines.add(DiffLine(DiffLineKind.meta, line));
    }
  }
  flush();
  return files;
}
