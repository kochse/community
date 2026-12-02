import 'package:file_selector/file_selector.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'git/git_service.dart';
import 'state/repo_controller.dart';
import 'ui/dialogs.dart';
import 'ui/repo_page.dart';
import 'ui/welcome_page.dart';

/// `git_desktop [path]` opens the repository containing `path` right away.
void main(List<String> args) {
  runApp(GitDesktopApp(initialPath: args.isEmpty ? null : args.first));
}

class GitDesktopApp extends StatelessWidget {
  const GitDesktopApp({super.key, this.initialPath});

  final String? initialPath;

  @override
  Widget build(BuildContext context) {
    ThemeData theme(Brightness b) => ThemeData(
      colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFFF05033), brightness: b),
      visualDensity: VisualDensity.compact,
    );
    return MaterialApp(
      title: 'Git Desktop',
      debugShowCheckedModeBanner: false,
      theme: theme(Brightness.light),
      darkTheme: theme(Brightness.dark),
      home: AppShell(initialPath: initialPath),
    );
  }
}

/// Switches between the welcome screen and an open repository and keeps the
/// list of recently opened repositories.
class AppShell extends StatefulWidget {
  const AppShell({super.key, this.initialPath});

  final String? initialPath;

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> {
  static const _recentKey = 'recentRepos';

  RepoController? _repo;
  List<String> _recent = [];
  SharedPreferences? _prefs;

  @override
  void initState() {
    super.initState();
    SharedPreferences.getInstance().then((p) {
      setState(() {
        _prefs = p;
        _recent = p.getStringList(_recentKey) ?? [];
      });
      final initial = widget.initialPath;
      if (initial != null) {
        GitService.findRepoRoot(initial).then((root) {
          if (root != null && mounted) _open(root);
        });
      }
    });
  }

  void _saveRecent() => _prefs?.setStringList(_recentKey, _recent);

  void _open(String path) {
    _repo?.dispose();
    setState(() {
      _repo = RepoController(path);
      _recent = [path, ..._recent.where((p) => p != path)].take(12).toList();
    });
    _saveRecent();
  }

  void _forget(String path) {
    setState(() => _recent = _recent.where((p) => p != path).toList());
    _saveRecent();
  }

  void _close() {
    _repo?.dispose();
    setState(() => _repo = null);
  }

  Future<void> _openOther() async {
    final path = await getDirectoryPath(confirmButtonText: 'Öffnen');
    if (path == null || !mounted) return;
    final root = await GitService.findRepoRoot(path);
    if (!mounted) return;
    if (root == null) {
      showError(context, '„$path“ ist kein Git-Repository.');
      return;
    }
    _open(root);
  }

  @override
  Widget build(BuildContext context) {
    final repo = _repo;
    if (repo == null) {
      return WelcomePage(recent: _recent, onOpen: _open, onForget: _forget);
    }
    return RepoPage(key: ValueKey(repo), repo: repo, onClose: _close, onOpenOther: _openOther);
  }
}
