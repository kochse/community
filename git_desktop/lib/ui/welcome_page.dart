import 'dart:io';

import 'package:file_selector/file_selector.dart';
import 'package:material_ui/material_ui.dart';

import '../git/git_service.dart';
import 'dialogs.dart';

class WelcomePage extends StatefulWidget {
  const WelcomePage({super.key, required this.recent, required this.onOpen, required this.onForget});

  final List<String> recent;
  final ValueChanged<String> onOpen;
  final ValueChanged<String> onForget;

  @override
  State<WelcomePage> createState() => _WelcomePageState();
}

class _WelcomePageState extends State<WelcomePage> {
  String? _gitVersion;
  bool _checked = false;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    GitService.version().then(
      (v) => setState(() {
        _gitVersion = v;
        _checked = true;
      }),
    );
  }

  Future<String?> _pickFolder(String title) => getDirectoryPath(confirmButtonText: title);

  Future<void> _open([String? path]) async {
    path ??= await _pickFolder('Öffnen');
    if (path == null || !mounted) return;
    final root = await GitService.findRepoRoot(path);
    if (!mounted) return;
    if (root != null) {
      widget.onOpen(root);
      return;
    }
    if (!Directory(path).existsSync()) {
      showError(context, 'Ordner existiert nicht mehr: $path');
      widget.onForget(path);
      return;
    }
    final init = await confirm(
      context,
      title: 'Kein Git-Repository',
      message: '„$path“ ist kein Git-Repository. Soll dort eines angelegt werden (git init)?',
      confirmLabel: 'Initialisieren',
    );
    if (!init || !mounted) return;
    final target = path;
    await _guard(() async {
      await GitService.init(target);
      widget.onOpen(target);
    });
  }

  Future<void> _init() async {
    final path = await _pickFolder('Hier initialisieren');
    if (path == null || !mounted) return;
    await _guard(() async {
      await GitService.init(path);
      widget.onOpen(path);
    });
  }

  Future<void> _clone() async {
    final url = await prompt(
      context,
      title: 'Repository klonen',
      label: 'URL',
      hint: 'https://github.com/user/repo.git',
      confirmLabel: 'Weiter',
    );
    if (url == null || !mounted) return;
    final parent = await _pickFolder('Hierhin klonen');
    if (parent == null || !mounted) return;
    var name = url.split(RegExp(r'[/:]')).where((s) => s.isNotEmpty).last;
    if (name.endsWith('.git')) name = name.substring(0, name.length - 4);
    await _guard(() async {
      await GitService.clone(url, parent);
      widget.onOpen('$parent${Platform.pathSeparator}$name');
    });
  }

  Future<void> _guard(Future<void> Function() action) async {
    setState(() => _busy = true);
    try {
      await action();
    } on Object catch (e) {
      if (mounted) showError(context, e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return Scaffold(
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 640),
          child: ListView(
            shrinkWrap: true,
            padding: const EdgeInsets.all(32),
            children: [
              Row(
                children: [
                  Icon(Icons.account_tree, size: 40, color: scheme.primary),
                  const SizedBox(width: 12),
                  Text('Git Desktop', style: theme.textTheme.headlineMedium?.copyWith(fontWeight: FontWeight.w600)),
                ],
              ),
              const SizedBox(height: 4),
              if (_checked)
                Text(
                  _gitVersion ?? 'git wurde nicht gefunden – bitte installieren und in den PATH aufnehmen.',
                  style: TextStyle(color: _gitVersion == null ? scheme.error : scheme.onSurfaceVariant),
                ),
              const SizedBox(height: 24),
              if (_busy) const LinearProgressIndicator(),
              const SizedBox(height: 8),
              Wrap(
                spacing: 12,
                runSpacing: 12,
                children: [
                  FilledButton.icon(
                    onPressed: _busy || _gitVersion == null ? null : _open,
                    icon: const Icon(Icons.folder_open),
                    label: const Text('Repository öffnen'),
                  ),
                  OutlinedButton.icon(
                    onPressed: _busy || _gitVersion == null ? null : _clone,
                    icon: const Icon(Icons.cloud_download_outlined),
                    label: const Text('Klonen'),
                  ),
                  OutlinedButton.icon(
                    onPressed: _busy || _gitVersion == null ? null : _init,
                    icon: const Icon(Icons.create_new_folder_outlined),
                    label: const Text('Neues Repository'),
                  ),
                ],
              ),
              const SizedBox(height: 32),
              Text('Zuletzt geöffnet', style: theme.textTheme.titleSmall),
              const SizedBox(height: 8),
              if (widget.recent.isEmpty)
                Text('Noch keine Repositories', style: TextStyle(color: scheme.onSurfaceVariant))
              else
                Card(
                  margin: EdgeInsets.zero,
                  child: Column(
                    children: [
                      for (final path in widget.recent)
                        ListTile(
                          leading: const Icon(Icons.folder_outlined),
                          title: Text(path.split(RegExp(r'[/\\]')).where((s) => s.isNotEmpty).last),
                          subtitle: Text(path, maxLines: 1, overflow: TextOverflow.ellipsis),
                          trailing: IconButton(
                            tooltip: 'Aus Liste entfernen',
                            icon: const Icon(Icons.close, size: 18),
                            onPressed: () => widget.onForget(path),
                          ),
                          onTap: _busy ? null : () => _open(path),
                        ),
                    ],
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
