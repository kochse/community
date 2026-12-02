import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../git/models.dart';
import '../state/repo_controller.dart';
import 'diff_view.dart';
import 'dialogs.dart';

/// Working tree: staged/unstaged file lists, commit box and the diff of the
/// selected file.
class ChangesView extends StatelessWidget {
  const ChangesView({super.key, required this.repo});

  final RepoController repo;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SizedBox(
          width: 380,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(
                child: ListenableBuilder(
                  listenable: repo,
                  builder: (context, _) => _FileLists(repo: repo),
                ),
              ),
              Divider(height: 1, color: scheme.outlineVariant),
              CommitBox(repo: repo),
            ],
          ),
        ),
        VerticalDivider(width: 1, color: scheme.outlineVariant),
        Expanded(
          child: ListenableBuilder(
            listenable: repo,
            builder: (context, _) {
              final file = repo.selectedFile;
              final diff = repo.selectedFileDiff;
              if (file == null) {
                return _EmptyHint(
                  icon: repo.status.isClean ? Icons.check_circle_outline : Icons.touch_app_outlined,
                  text: repo.status.isClean ? 'Arbeitsverzeichnis ist sauber' : 'Datei auswählen, um den Diff zu sehen',
                );
              }
              if (diff == null) {
                return const Center(child: CircularProgressIndicator());
              }
              return DiffView(diff: diff);
            },
          ),
        ),
      ],
    );
  }
}

class _EmptyHint extends StatelessWidget {
  const _EmptyHint({required this.icon, required this.text});

  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) {
    final color = Theme.of(context).colorScheme.onSurfaceVariant;
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 48, color: color.withValues(alpha: 0.5)),
          const SizedBox(height: 12),
          Text(text, style: TextStyle(color: color)),
        ],
      ),
    );
  }
}

class _FileLists extends StatelessWidget {
  const _FileLists({required this.repo});

  final RepoController repo;

  @override
  Widget build(BuildContext context) {
    final status = repo.status;
    return CustomScrollView(
      slivers: [
        _sectionHeader(
          context,
          title: 'Gestaged',
          count: status.staged.length,
          actionIcon: Icons.remove_circle_outline,
          actionTooltip: 'Alle unstagen',
          onAction: status.staged.isEmpty
              ? null
              : () async {
                  final err = await repo.unstageAll();
                  if (context.mounted) showError(context, err);
                },
        ),
        _fileList(context, status.staged),
        _sectionHeader(
          context,
          title: 'Änderungen',
          count: status.unstaged.length,
          actionIcon: Icons.add_circle_outline,
          actionTooltip: 'Alle stagen',
          onAction: status.unstaged.isEmpty
              ? null
              : () async {
                  final err = await repo.stageAll();
                  if (context.mounted) showError(context, err);
                },
          extra: status.unstaged.isEmpty
              ? null
              : IconButton(
                  tooltip: 'Alle Änderungen verwerfen',
                  icon: const Icon(Icons.undo, size: 18),
                  onPressed: () async {
                    final ok = await confirm(
                      context,
                      title: 'Alle Änderungen verwerfen?',
                      message:
                          'Alle ${status.unstaged.length} nicht gestagten Änderungen gehen verloren, neue Dateien werden gelöscht.',
                      confirmLabel: 'Verwerfen',
                      destructive: true,
                    );
                    if (ok && context.mounted) {
                      final err = await repo.discard(status.unstaged);
                      if (context.mounted) showError(context, err);
                    }
                  },
                ),
        ),
        _fileList(context, status.unstaged),
        const SliverToBoxAdapter(child: SizedBox(height: 8)),
      ],
    );
  }

  Widget _sectionHeader(
    BuildContext context, {
    required String title,
    required int count,
    required IconData actionIcon,
    required String actionTooltip,
    VoidCallback? onAction,
    Widget? extra,
  }) {
    final theme = Theme.of(context);
    return SliverToBoxAdapter(
      child: Container(
        color: theme.colorScheme.surfaceContainer,
        padding: const EdgeInsets.only(left: 12, right: 4),
        height: 36,
        child: Row(
          children: [
            Text(title, style: theme.textTheme.labelLarge),
            const SizedBox(width: 6),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
              decoration: BoxDecoration(
                color: theme.colorScheme.secondaryContainer,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Text('$count', style: theme.textTheme.labelSmall),
            ),
            const Spacer(),
            ?extra,
            IconButton(tooltip: actionTooltip, icon: Icon(actionIcon, size: 18), onPressed: onAction),
          ],
        ),
      ),
    );
  }

  Widget _fileList(BuildContext context, List<FileChange> files) {
    if (files.isEmpty) {
      return SliverToBoxAdapter(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          child: Text('Keine Dateien', style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
        ),
      );
    }
    return SliverList.builder(
      itemCount: files.length,
      itemBuilder: (context, i) => _FileTile(repo: repo, file: files[i]),
    );
  }
}

class _FileTile extends StatefulWidget {
  const _FileTile({required this.repo, required this.file});

  final RepoController repo;
  final FileChange file;

  @override
  State<_FileTile> createState() => _FileTileState();
}

class _FileTileState extends State<_FileTile> {
  bool _hover = false;

  @override
  Widget build(BuildContext context) {
    final repo = widget.repo;
    final file = widget.file;
    final theme = Theme.of(context);
    final selected = repo.selectedFile == file;

    Future<void> toggleStage() async {
      final err = file.staged ? await repo.unstage([file]) : await repo.stage([file]);
      if (context.mounted) showError(context, err);
    }

    Future<void> discard() async {
      final ok = await confirm(
        context,
        title: 'Änderungen verwerfen?',
        message: file.state == FileState.untracked
            ? '„${file.path}“ ist nicht versioniert und wird gelöscht.'
            : 'Die Änderungen an „${file.path}“ gehen verloren.',
        confirmLabel: 'Verwerfen',
        destructive: true,
      );
      if (ok && context.mounted) {
        final err = await repo.discard([file]);
        if (context.mounted) showError(context, err);
      }
    }

    return MouseRegion(
      onEnter: (_) => setState(() => _hover = true),
      onExit: (_) => setState(() => _hover = false),
      child: GestureDetector(
        onSecondaryTapDown: (d) => _showMenu(context, d.globalPosition, toggleStage, discard),
        onDoubleTap: toggleStage,
        child: Material(
          color: selected ? theme.colorScheme.secondaryContainer : Colors.transparent,
          child: InkWell(
            onTap: () => repo.selectFile(file),
            child: Padding(
              padding: const EdgeInsets.only(left: 12, right: 4),
              child: SizedBox(
                height: 30,
                child: Row(
                  children: [
                    FileStateBadge(state: file.state),
                    const SizedBox(width: 8),
                    Flexible(
                      child: Text(file.fileName, overflow: TextOverflow.ellipsis, style: theme.textTheme.bodyMedium),
                    ),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        file.directory,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
                      ),
                    ),
                    if (_hover && !file.staged)
                      IconButton(
                        visualDensity: VisualDensity.compact,
                        tooltip: 'Verwerfen',
                        icon: const Icon(Icons.undo, size: 16),
                        onPressed: discard,
                      ),
                    if (_hover)
                      IconButton(
                        visualDensity: VisualDensity.compact,
                        tooltip: file.staged ? 'Unstagen' : 'Stagen',
                        icon: Icon(file.staged ? Icons.remove : Icons.add, size: 16),
                        onPressed: toggleStage,
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  void _showMenu(BuildContext context, Offset pos, VoidCallback toggle, VoidCallback discard) {
    final file = widget.file;
    showMenu<void>(
      context: context,
      position: RelativeRect.fromLTRB(pos.dx, pos.dy, pos.dx, pos.dy),
      items: [
        PopupMenuItem(onTap: toggle, child: Text(file.staged ? 'Unstagen' : 'Stagen')),
        if (!file.staged) PopupMenuItem(onTap: discard, child: const Text('Änderungen verwerfen…')),
        PopupMenuItem(
          onTap: () => Clipboard.setData(ClipboardData(text: file.path)),
          child: const Text('Pfad kopieren'),
        ),
      ],
    );
  }
}

class CommitBox extends StatefulWidget {
  const CommitBox({super.key, required this.repo});

  final RepoController repo;

  @override
  State<CommitBox> createState() => _CommitBoxState();
}

class _CommitBoxState extends State<CommitBox> {
  final _controller = TextEditingController();
  bool _amend = false;

  @override
  void initState() {
    super.initState();
    _controller.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Future<void> _toggleAmend(bool value) async {
    setState(() => _amend = value);
    if (value && _controller.text.trim().isEmpty) {
      try {
        _controller.text = (await widget.repo.git.lastCommitMessage()).trim();
      } on Object {
        // No previous commit.
      }
    }
  }

  Future<void> _commit() async {
    final message = _controller.text.trim();
    if (message.isEmpty) return;
    final repo = widget.repo;
    if (!_amend && repo.status.staged.isEmpty) {
      if (repo.status.unstaged.isEmpty) return;
      final ok = await confirm(
        context,
        title: 'Nichts gestaged',
        message: 'Sollen alle Änderungen gestaged und committet werden?',
        confirmLabel: 'Alle committen',
      );
      if (!ok || !mounted) return;
      final err = await repo.stageAll();
      if (err != null) {
        if (mounted) showError(context, err);
        return;
      }
    }
    final error = await repo.commit(message, amend: _amend);
    if (!mounted) return;
    if (error == null) {
      _controller.clear();
      setState(() => _amend = false);
      showInfo(context, 'Commit erstellt');
    } else {
      showError(context, error);
    }
  }

  @override
  Widget build(BuildContext context) {
    final repo = widget.repo;
    return ListenableBuilder(
      listenable: repo,
      builder: (context, _) {
        final canCommit =
            _controller.text.trim().isNotEmpty &&
            !repo.busy &&
            (_amend || !repo.status.isClean) &&
            !repo.status.hasConflicts;
        final label = _amend
            ? 'Amend'
            : repo.status.staged.isEmpty
            ? 'Commit'
            : 'Commit (${repo.status.staged.length})';
        return Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              CallbackShortcuts(
                bindings: {
                  const SingleActivator(LogicalKeyboardKey.enter, control: true): _commit,
                  const SingleActivator(LogicalKeyboardKey.enter, meta: true): _commit,
                },
                child: TextField(
                  controller: _controller,
                  minLines: 3,
                  maxLines: 8,
                  decoration: const InputDecoration(
                    hintText: 'Commit-Nachricht (Strg+Enter zum Committen)',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
              ),
              const SizedBox(height: 8),
              Row(
                children: [
                  Checkbox(value: _amend, onChanged: repo.hasHead ? (v) => _toggleAmend(v ?? false) : null),
                  const Text('Letzten Commit ändern'),
                  const Spacer(),
                  FilledButton.icon(
                    onPressed: canCommit ? _commit : null,
                    icon: const Icon(Icons.check, size: 18),
                    label: Text(label),
                  ),
                ],
              ),
            ],
          ),
        );
      },
    );
  }
}
