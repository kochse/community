import 'package:flutter_test/flutter_test.dart';
import 'package:git_desktop/git/graph.dart';
import 'package:git_desktop/git/models.dart';
import 'package:git_desktop/git/parsers.dart';

void main() {
  group('parseStatus', () {
    test('branch with upstream, ahead/behind and mixed changes', () {
      final out = [
        '## main...origin/main [ahead 2, behind 1]',
        'M  staged.txt',
        ' M unstaged.txt',
        'MM both.txt',
        'R  new name.txt',
        'old name.txt',
        '?? new.txt',
        'UU conflict.txt',
        '',
      ].join('\x00');
      final s = parseStatus(out);
      expect(s.branch, 'main');
      expect(s.upstream, 'origin/main');
      expect(s.ahead, 2);
      expect(s.behind, 1);
      expect(s.staged.map((f) => f.path), ['staged.txt', 'both.txt', 'new name.txt']);
      expect(s.staged[2].state, FileState.renamed);
      expect(s.staged[2].originalPath, 'old name.txt');
      expect(s.unstaged.map((f) => (f.path, f.state)), [
        ('unstaged.txt', FileState.modified),
        ('both.txt', FileState.modified),
        ('new.txt', FileState.untracked),
        ('conflict.txt', FileState.conflicted),
      ]);
      expect(s.hasConflicts, isTrue);
    });

    test('fresh repository', () {
      final s = parseStatus('## No commits yet on main\x00A  a.txt\x00');
      expect(s.noCommits, isTrue);
      expect(s.branch, 'main');
      expect(s.staged.single.state, FileState.added);
    });

    test('detached HEAD', () {
      final s = parseStatus('## HEAD (no branch)\x00');
      expect(s.detached, isTrue);
      expect(s.branch, isNull);
      expect(s.isClean, isTrue);
    });
  });

  test('parseLog', () {
    final out = [
      'aaa1${fieldSep}aaa${fieldSep}bbb1 ccc1${fieldSep}Ann${fieldSep}ann@x${fieldSep}1700000000${fieldSep}HEAD -> refs/heads/main, tag: refs/tags/v1, refs/remotes/origin/HEAD, refs/remotes/origin/feat/x, refs/heads/fix/y${fieldSep}Merge things$recordSep',
      '\nbbb1${fieldSep}bbb$fieldSep${fieldSep}Bob${fieldSep}bob@x${fieldSep}1600000000$fieldSep${fieldSep}Initial$recordSep',
    ].join();
    final commits = parseLog(out);
    expect(commits, hasLength(2));
    expect(commits[0].isMerge, isTrue);
    expect(commits[0].refs, const [
      RefLabel('main', RefLabelKind.local, isHead: true),
      RefLabel('v1', RefLabelKind.tag),
      RefLabel('origin/feat/x', RefLabelKind.remote),
      RefLabel('fix/y', RefLabelKind.local),
    ]);
    expect(commits[1].parents, isEmpty);
    expect(commits[1].subject, 'Initial');
  });

  test('parseRefs skips origin/HEAD', () {
    final out = [
      ['refs/heads/main', 'main', 'abc', 'origin/main', '[ahead 1]', '*'].join(fieldSep),
      ['refs/remotes/origin/HEAD', 'origin', 'abc', '', '', ' '].join(fieldSep),
      ['refs/remotes/origin/feat/x', 'origin/feat/x', 'def', '', '', ' '].join(fieldSep),
      ['refs/tags/v1', 'v1', 'abc', '', '', ' '].join(fieldSep),
    ].join('\n');
    final refs = parseRefs(out);
    expect(refs.map((r) => r.name), ['main', 'origin/feat/x', 'v1']);
    expect(refs[0].isHead, isTrue);
    expect(refs[1].remoteBranch, 'feat/x');
    expect(refs[2].kind, RefKind.tag);
  });

  test('parseDiff with line numbers, new file and rename', () {
    const out = '''diff --git a/a.txt b/a.txt
index 1..2 100644
--- a/a.txt
+++ b/a.txt
@@ -1,3 +1,3 @@
 one
-two
+TWO
 three
diff --git a/b.txt b/b.txt
new file mode 100644
--- /dev/null
+++ b/b.txt
@@ -0,0 +1 @@
+hello
\\ No newline at end of file
diff --git a/old.txt b/new.txt
similarity index 100%
rename from old.txt
rename to new.txt
''';
    final files = parseDiff(out);
    expect(files, hasLength(3));
    final a = files[0];
    expect(a.additions, 1);
    expect(a.deletions, 1);
    final removed = a.lines.firstWhere((l) => l.kind == DiffLineKind.removed);
    expect(removed.oldLine, 2);
    final added = a.lines.firstWhere((l) => l.kind == DiffLineKind.added);
    expect(added.newLine, 2);
    expect(a.lines.last.newLine, 3);

    expect(files[1].status, FileState.added);
    expect(files[1].path, 'b.txt');
    expect(files[1].lines.last.kind, DiffLineKind.meta);

    expect(files[2].status, FileState.renamed);
    expect(files[2].oldPath, 'old.txt');
    expect(files[2].newPath, 'new.txt');
  });

  group('layoutGraph', () {
    Commit c(String h, List<String> parents) => Commit(
      hash: h,
      shortHash: h,
      parents: parents,
      authorName: '',
      authorEmail: '',
      date: DateTime(2020),
      refs: const [],
      subject: h,
    );

    test('linear history stays in lane 0', () {
      final rows = layoutGraph([
        c('c', ['b']),
        c('b', ['a']),
        c('a', []),
      ]);
      expect(rows.map((r) => r.lane), [0, 0, 0]);
      expect(rows.map((r) => r.width), [1, 1, 1]);
      // The tip has no line coming in from above.
      expect(rows.first.edges.where((e) => e.fromTop), isEmpty);
    });

    test('branch and merge', () {
      //   m      merge of x into y
      //   |\
      //   x |    on lane 0
      //   | y    on lane 1
      //   |/     (bends back in y's row)
      //   a
      final rows = layoutGraph([
        c('m', ['x', 'y']),
        c('x', ['a']),
        c('y', ['a']),
        c('a', []),
      ]);
      expect(rows.map((r) => r.lane), [0, 0, 1, 0]);
      // The merge opens a second lane...
      expect(rows[0].edges.where((e) => !e.fromTop).map((e) => e.to), [0, 1]);
      // ...and y's lane bends back into lane 0 (which waits for a).
      expect(rows[2].edges.where((e) => !e.fromTop).map((e) => (e.from, e.to)), [(1, 0)]);
      expect(rows[3].width, 1);
    });
  });
}
