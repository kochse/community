import 'dart:convert';
import 'dart:io';

import 'models.dart';
import 'parsers.dart';

class GitException implements Exception {
  GitException(this.args, this.exitCode, this.stderr);

  final List<String> args;
  final int exitCode;
  final String stderr;

  @override
  String toString() => stderr.trim().isEmpty ? 'git ${args.join(' ')} failed ($exitCode)' : stderr.trim();
}

/// One executed git command, kept for the command log in the UI.
class GitCommandRecord {
  GitCommandRecord(this.args, this.exitCode, this.output, this.time);

  final List<String> args;
  final int exitCode;
  final String output;
  final DateTime time;

  bool get ok => exitCode == 0;
}

/// Thin wrapper around the `git` executable for a single repository.
class GitService {
  GitService(this.repoPath, {this.gitExecutable = 'git', this.onCommand});

  final String repoPath;
  final String gitExecutable;

  /// Called for every mutating command (not for read-only queries), so the UI
  /// can show what was run.
  final void Function(GitCommandRecord record)? onCommand;

  static const _env = {
    // Never block on a credential prompt in a GUI without a terminal.
    'GIT_TERMINAL_PROMPT': '0',
    // Keep output parseable regardless of the user's locale.
    'LC_ALL': 'C',
    'GIT_OPTIONAL_LOCKS': '0',
  };

  Future<String> run(List<String> args, {bool log = false, Set<int> okExitCodes = const {0}, String? stdin}) async {
    final ProcessResult result;
    if (stdin == null) {
      result = await Process.run(
        gitExecutable,
        ['-c', 'color.ui=false', '-c', 'core.quotepath=false', ...args],
        workingDirectory: repoPath,
        environment: _env,
        stdoutEncoding: utf8,
        stderrEncoding: utf8,
      );
    } else {
      final p = await Process.start(
        gitExecutable,
        ['-c', 'color.ui=false', ...args],
        workingDirectory: repoPath,
        environment: _env,
      );
      p.stdin.write(stdin);
      await p.stdin.close();
      final out = p.stdout.transform(utf8.decoder).join();
      final err = p.stderr.transform(utf8.decoder).join();
      final code = await p.exitCode;
      result = ProcessResult(p.pid, code, await out, await err);
    }
    final out = result.stdout as String;
    final err = result.stderr as String;
    if (log) {
      onCommand?.call(
        GitCommandRecord(
          args,
          result.exitCode,
          [out, err].where((s) => s.trim().isNotEmpty).join('\n').trim(),
          DateTime.now(),
        ),
      );
    }
    if (!okExitCodes.contains(result.exitCode)) {
      throw GitException(args, result.exitCode, err.isEmpty ? out : err);
    }
    return out;
  }

  Future<String> _mutate(List<String> args) => run(args, log: true);

  // ---------------------------------------------------------------- queries

  /// Returns the top-level directory if [path] is inside a work tree.
  static Future<String?> findRepoRoot(String path, {String git = 'git'}) async {
    try {
      final r = await Process.run(git, ['rev-parse', '--show-toplevel'], workingDirectory: path);
      if (r.exitCode != 0) return null;
      return (r.stdout as String).trim();
    } on ProcessException {
      return null;
    }
  }

  static Future<String?> version({String git = 'git'}) async {
    try {
      final r = await Process.run(git, ['--version']);
      return r.exitCode == 0 ? (r.stdout as String).trim() : null;
    } on ProcessException {
      return null;
    }
  }

  static Future<void> init(String path, {String git = 'git'}) async {
    final r = await Process.run(git, ['init'], workingDirectory: path);
    if (r.exitCode != 0) throw GitException(['init'], r.exitCode, r.stderr as String);
  }

  static Future<void> clone(String url, String parentDir, {String git = 'git'}) async {
    final r = await Process.run(git, ['clone', '--', url], workingDirectory: parentDir, environment: _env);
    if (r.exitCode != 0) throw GitException(['clone', url], r.exitCode, r.stderr as String);
  }

  Future<RepoStatus> status() async =>
      parseStatus(await run(['status', '--porcelain=v1', '-b', '-z', '--untracked-files=all']));

  Future<List<Commit>> log({int limit = 500, bool all = true}) async {
    try {
      final out = await run([
        'log',
        if (all) '--all',
        '--date-order',
        '--decorate=full',
        '-n',
        '$limit',
        '--format=$logFormat',
      ]);
      return parseLog(out);
    } on GitException {
      // An empty repository has no HEAD to log from.
      return const [];
    }
  }

  Future<List<GitRef>> refs() async =>
      parseRefs(await run(['for-each-ref', '--format=$refFormat', 'refs/heads', 'refs/remotes', 'refs/tags']));

  Future<List<Stash>> stashes() async => parseStashes(await run(['stash', 'list', '--format=%gd%x1f%s']));

  Future<List<String>> remotes() async =>
      (await run(['remote'])).split('\n').where((s) => s.trim().isNotEmpty).toList();

  Future<FileDiff?> diffFile(FileChange file) async {
    if (file.state == FileState.untracked) {
      // `--no-index` exits with 1 when the files differ.
      final out = await run(['diff', '--no-index', '--no-ext-diff', '--', '/dev/null', file.path], okExitCodes: {0, 1});
      final diffs = parseDiff(out);
      return diffs.isEmpty ? null : diffs.first;
    }
    final out = await run([
      'diff',
      '--no-ext-diff',
      if (file.staged) '--cached',
      if (file.staged && file.originalPath != null) '-M',
      '--',
      if (file.staged && file.originalPath != null) file.originalPath!,
      file.path,
    ]);
    final diffs = parseDiff(out);
    return diffs.isEmpty ? null : diffs.last;
  }

  Future<CommitDetails> commitDetails(Commit commit) async {
    final body = await run(['show', '-s', '--format=%b', commit.hash]);
    final patch = await run([
      'show',
      '--no-ext-diff',
      '--format=',
      '-M',
      // Merges: show the diff against the first parent, like most GUIs do.
      if (commit.isMerge) '--first-parent',
      if (commit.isMerge) '-m',
      commit.hash,
    ]);
    return CommitDetails(commit: commit, body: body.trim(), files: parseDiff(patch));
  }

  // -------------------------------------------------------------- mutations

  Future<void> stage(List<String> paths) => _mutate(['add', '--all', '--', ...paths]);

  Future<void> stageAll() => _mutate(['add', '--all']);

  Future<void> unstage(List<String> paths, {required bool hasHead}) => hasHead
      ? _mutate(['restore', '--staged', '--', ...paths])
      : _mutate(['rm', '--cached', '-r', '-q', '--', ...paths]);

  Future<void> unstageAll({required bool hasHead}) =>
      hasHead ? _mutate(['reset', '-q']) : _mutate(['rm', '--cached', '-r', '-q', '.']);

  /// Throws away worktree changes. Untracked files are deleted.
  Future<void> discard(List<FileChange> files) async {
    final untracked = [
      for (final f in files)
        if (f.state == FileState.untracked) f.path,
    ];
    final tracked = [
      for (final f in files)
        if (f.state != FileState.untracked) f.path,
    ];
    if (tracked.isNotEmpty) await _mutate(['restore', '--', ...tracked]);
    if (untracked.isNotEmpty) await _mutate(['clean', '-f', '-q', '--', ...untracked]);
  }

  Future<void> commit(String message, {bool amend = false}) =>
      run(['commit', if (amend) '--amend', '-F', '-'], log: true, stdin: message);

  Future<String> lastCommitMessage() => run(['log', '-1', '--format=%B']);

  Future<void> checkout(String ref) => _mutate(['switch', ref]);

  Future<void> checkoutDetached(String commit) => _mutate(['switch', '--detach', commit]);

  Future<void> checkoutRemote(GitRef remote) => _mutate(['switch', '-c', remote.remoteBranch, '--track', remote.name]);

  Future<void> createBranch(String name, {String? startPoint, bool checkout = true}) =>
      checkout ? _mutate(['switch', '-c', name, ?startPoint]) : _mutate(['branch', name, ?startPoint]);

  Future<void> deleteBranch(String name, {bool force = false}) => _mutate(['branch', force ? '-D' : '-d', name]);

  Future<void> deleteRemoteBranch(GitRef remote) {
    final remoteName = remote.name.substring(0, remote.name.indexOf('/'));
    return _mutate(['push', remoteName, '--delete', remote.remoteBranch]);
  }

  Future<void> renameBranch(String oldName, String newName) => _mutate(['branch', '-m', oldName, newName]);

  Future<void> merge(String ref) => _mutate(['merge', '--no-edit', ref]);

  Future<void> rebase(String onto) => _mutate(['rebase', onto]);

  Future<void> abortMerge() => _mutate(['merge', '--abort']);

  Future<void> cherryPick(String hash) => _mutate(['cherry-pick', hash]);

  Future<void> revert(String hash, {bool isMerge = false}) => _mutate([
    'revert',
    '--no-edit',
    if (isMerge) ...['-m', '1'],
    hash,
  ]);

  Future<void> reset(String hash, String mode) => _mutate(['reset', '--$mode', hash]);

  Future<void> createTag(String name, String hash, {String? message}) => message == null || message.isEmpty
      ? _mutate(['tag', name, hash])
      : _mutate(['tag', '-a', name, '-m', message, hash]);

  Future<void> deleteTag(String name) => _mutate(['tag', '-d', name]);

  Future<void> fetch() => _mutate(['fetch', '--all', '--prune']);

  Future<void> pull({bool rebase = false}) => _mutate(['pull', if (rebase) '--rebase' else '--no-rebase']);

  Future<void> push({String? branch, String remote = 'origin', bool setUpstream = false, bool force = false}) =>
      _mutate([
        'push',
        if (force) '--force-with-lease',
        if (setUpstream) ...['-u', remote, ?branch],
      ]);

  Future<void> pushTags() => _mutate(['push', '--tags']);

  Future<void> stashPush({String? message, bool includeUntracked = true}) => _mutate([
    'stash',
    'push',
    if (includeUntracked) '-u',
    if (message != null && message.isNotEmpty) ...['-m', message],
  ]);

  Future<void> stashApply(String ref) => _mutate(['stash', 'apply', ref]);

  Future<void> stashPop(String ref) => _mutate(['stash', 'pop', ref]);

  Future<void> stashDrop(String ref) => _mutate(['stash', 'drop', ref]);

  Future<void> addRemote(String name, String url) => _mutate(['remote', 'add', name, url]);
}
