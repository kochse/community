import 'package:flutter/foundation.dart';

import '../git/git_service.dart';
import '../git/graph.dart';
import '../git/models.dart';

/// Holds everything the UI shows about one open repository and runs git
/// operations against it. Every mutation refreshes the state afterwards.
class RepoController extends ChangeNotifier {
  RepoController(this.path, {GitService? git}) {
    this.git = git ?? GitService(path, onCommand: _record);
  }

  final String path;
  late final GitService git;

  String get name => path.split(RegExp(r'[/\\]')).where((s) => s.isNotEmpty).last;

  RepoStatus status = RepoStatus.empty;
  List<Commit> commits = const [];
  List<GraphRow> graph = const [];
  List<GitRef> refs = const [];
  List<Stash> stashes = const [];
  List<String> remotes = const [];

  bool loading = false;
  String? busyMessage;
  String? lastError;
  final List<GitCommandRecord> commandLog = [];

  /// File currently shown in the changes diff panel.
  FileChange? selectedFile;
  FileDiff? selectedFileDiff;

  /// Commit currently shown in the history details panel.
  Commit? selectedCommit;
  CommitDetails? selectedCommitDetails;

  bool showAllBranches = true;
  int logLimit = 500;

  List<GitRef> get localBranches => refs.where((r) => r.kind == RefKind.local).toList();
  List<GitRef> get remoteBranches => refs.where((r) => r.kind == RefKind.remote).toList();
  List<GitRef> get tags => refs.where((r) => r.kind == RefKind.tag).toList();
  bool get hasHead => !status.noCommits;
  bool get busy => busyMessage != null;

  bool _disposed = false;

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  /// Async git calls can finish after the repository was closed.
  @override
  void notifyListeners() {
    if (!_disposed) super.notifyListeners();
  }

  void _record(GitCommandRecord r) {
    commandLog.add(r);
    if (commandLog.length > 300) commandLog.removeAt(0);
  }

  Future<void> refresh() async {
    loading = true;
    notifyListeners();
    try {
      final results = await Future.wait([
        git.status(),
        git.log(limit: logLimit, all: showAllBranches),
        git.refs(),
        git.stashes(),
        git.remotes(),
      ]);
      status = results[0] as RepoStatus;
      commits = results[1] as List<Commit>;
      graph = layoutGraph(commits);
      refs = results[2] as List<GitRef>;
      stashes = results[3] as List<Stash>;
      remotes = results[4] as List<String>;
      lastError = null;
      await _reloadSelection();
    } on Object catch (e) {
      lastError = e.toString();
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  /// Re-reads only `git status` (cheap); used when the window regains focus.
  Future<void> refreshStatus() async {
    try {
      status = await git.status();
      await _reloadSelection();
      notifyListeners();
    } on Object {
      // Ignore; a full refresh will report errors.
    }
  }

  Future<void> _reloadSelection() async {
    final sel = selectedFile;
    if (sel != null) {
      final list = sel.staged ? status.staged : status.unstaged;
      final still = list.where((f) => f.path == sel.path).firstOrNull;
      if (still == null) {
        selectedFile = null;
        selectedFileDiff = null;
      } else {
        selectedFile = still;
        selectedFileDiff = await git.diffFile(still);
      }
    }
    final c = selectedCommit;
    if (c != null && !commits.any((x) => x.hash == c.hash)) {
      selectedCommit = null;
      selectedCommitDetails = null;
    }
  }

  Future<void> selectFile(FileChange? file) async {
    selectedFile = file;
    selectedFileDiff = null;
    notifyListeners();
    if (file == null) return;
    try {
      final diff = await git.diffFile(file);
      if (selectedFile == file) {
        selectedFileDiff = diff;
        notifyListeners();
      }
    } on Object catch (e) {
      lastError = e.toString();
      notifyListeners();
    }
  }

  Future<void> selectCommit(Commit? commit) async {
    selectedCommit = commit;
    selectedCommitDetails = null;
    notifyListeners();
    if (commit == null) return;
    try {
      final details = await git.commitDetails(commit);
      if (selectedCommit == commit) {
        selectedCommitDetails = details;
        notifyListeners();
      }
    } on Object catch (e) {
      lastError = e.toString();
      notifyListeners();
    }
  }

  void setShowAllBranches(bool value) {
    showAllBranches = value;
    refresh();
  }

  void loadMoreHistory() {
    logLimit += 500;
    refresh();
  }

  /// Runs [action] with a busy indicator, then refreshes. Returns the error
  /// message if it failed (also stored in [lastError]).
  Future<String?> run(String message, Future<void> Function() action) async {
    busyMessage = message;
    lastError = null;
    notifyListeners();
    String? error;
    try {
      await action();
    } on Object catch (e) {
      error = e.toString();
    }
    busyMessage = null;
    await refresh();
    lastError = error;
    notifyListeners();
    return error;
  }

  void clearError() {
    lastError = null;
    notifyListeners();
  }

  // ---------------------------------------------------------- convenience

  List<String> _paths(List<FileChange> files) => {
    for (final f in files) ...[f.path, ?f.originalPath],
  }.toList();

  Future<String?> stage(List<FileChange> files) => run('Stage…', () => git.stage(_paths(files)));
  Future<String?> stageAll() => run('Stage alle…', git.stageAll);
  Future<String?> unstage(List<FileChange> files) =>
      run('Unstage…', () => git.unstage(_paths(files), hasHead: hasHead));
  Future<String?> unstageAll() => run('Unstage alle…', () => git.unstageAll(hasHead: hasHead));
  Future<String?> discard(List<FileChange> files) => run('Verwerfe Änderungen…', () => git.discard(files));
  Future<String?> commit(String message, {bool amend = false}) =>
      run('Commit…', () => git.commit(message, amend: amend));

  Future<String?> fetch() => run('Fetch…', git.fetch);
  Future<String?> pull({bool rebase = false}) => run('Pull…', () => git.pull(rebase: rebase));

  Future<String?> push({bool force = false}) {
    final branch = status.branch;
    final needsUpstream = status.upstream == null && branch != null;
    return run(
      'Push…',
      () => git.push(
        branch: branch,
        remote: remotes.contains('origin') || remotes.isEmpty ? 'origin' : remotes.first,
        setUpstream: needsUpstream,
        force: force,
      ),
    );
  }

  Future<String?> checkout(GitRef ref) => run('Checkout ${ref.name}…', () async {
    if (ref.kind == RefKind.remote) {
      final local = localBranches.where((b) => b.name == ref.remoteBranch).firstOrNull;
      if (local != null) {
        await git.checkout(local.name);
      } else {
        await git.checkoutRemote(ref);
      }
    } else if (ref.kind == RefKind.tag) {
      await git.checkoutDetached(ref.name);
    } else {
      await git.checkout(ref.name);
    }
  });
}
