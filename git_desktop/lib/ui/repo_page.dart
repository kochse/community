import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../state/repo_controller.dart';
import 'changes_view.dart';
import 'dialogs.dart';
import 'diff_view.dart';
import 'history_view.dart';
import 'sidebar.dart';

class RepoPage extends StatefulWidget {
  const RepoPage({super.key, required this.repo, required this.onClose, required this.onOpenOther});

  final RepoController repo;
  final VoidCallback onClose;
  final VoidCallback onOpenOther;

  @override
  State<RepoPage> createState() => _RepoPageState();
}

class _RepoPageState extends State<RepoPage> {
  int _tab = 0;
  bool _showLog = false;
  late final AppLifecycleListener _lifecycle;

  RepoController get repo => widget.repo;

  @override
  void initState() {
    super.initState();
    repo.refresh();
    // Pick up changes made in an editor/terminal when the window regains focus.
    _lifecycle = AppLifecycleListener(onResume: repo.refreshStatus);
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    super.dispose();
  }

  Future<void> _do(Future<String?> Function() action, [String? success]) async {
    final err = await action();
    if (!mounted) return;
    if (err != null) {
      showError(context, err);
    } else if (success != null) {
      showInfo(context, success);
    }
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.f5): repo.refresh,
        const SingleActivator(LogicalKeyboardKey.keyR, control: true): repo.refresh,
        const SingleActivator(LogicalKeyboardKey.digit1, control: true): () => setState(() => _tab = 0),
        const SingleActivator(LogicalKeyboardKey.digit2, control: true): () => setState(() => _tab = 1),
      },
      child: Focus(
        autofocus: true,
        child: Scaffold(
          body: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              ListenableBuilder(listenable: repo, builder: (context, _) => _toolbar(context)),
              ListenableBuilder(
                listenable: repo,
                builder: (context, _) => SizedBox(
                  height: 2,
                  child: repo.busy || repo.loading ? const LinearProgressIndicator(minHeight: 2) : null,
                ),
              ),
              Expanded(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Container(
                      width: 260,
                      color: scheme.surfaceContainerLow,
                      child: Sidebar(repo: repo),
                    ),
                    VerticalDivider(width: 1, color: scheme.outlineVariant),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          ListenableBuilder(listenable: repo, builder: (context, _) => _banner(context)),
                          Expanded(
                            child: IndexedStack(
                              index: _tab,
                              children: [
                                ChangesView(repo: repo),
                                HistoryView(repo: repo),
                              ],
                            ),
                          ),
                          if (_showLog) ...[
                            Divider(height: 1, color: scheme.outlineVariant),
                            SizedBox(height: 200, child: _CommandLog(repo: repo)),
                          ],
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              _statusBar(context),
            ],
          ),
        ),
      ),
    );
  }

  Widget _toolbar(BuildContext context) {
    final theme = Theme.of(context);
    final status = repo.status;
    final branchLabel = status.detached ? 'detached HEAD' : (status.branch ?? '…');
    final busy = repo.busy;
    final hasRemote = repo.remotes.isNotEmpty;

    return Container(
      height: 56,
      padding: const EdgeInsets.symmetric(horizontal: 8),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainer,
        border: Border(bottom: BorderSide(color: theme.colorScheme.outlineVariant)),
      ),
      child: Row(
        children: [
          IconButton(tooltip: 'Repository schließen', icon: const Icon(Icons.arrow_back), onPressed: widget.onClose),
          const SizedBox(width: 4),
          Icon(Icons.folder_outlined, size: 20, color: theme.colorScheme.primary),
          const SizedBox(width: 8),
          Tooltip(
            message: repo.path,
            child: Text(repo.name, style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600)),
          ),
          const SizedBox(width: 16),
          _BranchButton(repo: repo, label: branchLabel),
          if (status.ahead > 0 || status.behind > 0) ...[
            const SizedBox(width: 8),
            Text('↑${status.ahead} ↓${status.behind}', style: theme.textTheme.labelMedium),
          ],
          const SizedBox(width: 24),
          SegmentedButton<int>(
            showSelectedIcon: false,
            segments: [
              ButtonSegment(
                value: 0,
                icon: const Icon(Icons.edit_note, size: 18),
                label: Text(
                  status.isClean ? 'Änderungen' : 'Änderungen (${status.staged.length + status.unstaged.length})',
                ),
              ),
              const ButtonSegment(value: 1, icon: Icon(Icons.history, size: 18), label: Text('Verlauf')),
            ],
            selected: {_tab},
            onSelectionChanged: (s) => setState(() => _tab = s.first),
          ),
          const Spacer(),
          _ToolButton(
            icon: Icons.sync,
            label: 'Fetch',
            onPressed: busy || !hasRemote ? null : () => _do(repo.fetch, 'Fetch abgeschlossen'),
          ),
          _ToolButton(
            icon: Icons.download,
            label: status.behind > 0 ? 'Pull (${status.behind})' : 'Pull',
            onPressed: busy || !hasRemote ? null : () => _do(repo.pull, 'Pull abgeschlossen'),
            menu: [
              PopupMenuItem(
                onTap: () => _do(() => repo.pull(rebase: true), 'Pull abgeschlossen'),
                child: const Text('Pull mit Rebase'),
              ),
            ],
          ),
          _ToolButton(
            icon: Icons.upload,
            label: status.ahead > 0 ? 'Push (${status.ahead})' : 'Push',
            onPressed: busy || !hasRemote || status.detached ? null : () => _do(repo.push, 'Push abgeschlossen'),
            menu: [
              PopupMenuItem(onTap: _forcePush, child: const Text('Force Push (with lease)…')),
              PopupMenuItem(
                onTap: () => _do(() => repo.run('Push Tags…', repo.git.pushTags), 'Tags gepusht'),
                child: const Text('Tags pushen'),
              ),
            ],
          ),
          _ToolButton(
            icon: Icons.inventory_2_outlined,
            label: 'Stash',
            onPressed: busy || status.isClean ? null : () => stashChanges(context, repo),
          ),
          const SizedBox(width: 8),
          IconButton(
            tooltip: 'Aktualisieren (F5)',
            icon: const Icon(Icons.refresh),
            onPressed: busy ? null : repo.refresh,
          ),
          IconButton(
            tooltip: 'Befehlsprotokoll',
            isSelected: _showLog,
            icon: const Icon(Icons.terminal),
            onPressed: () => setState(() => _showLog = !_showLog),
          ),
          IconButton(
            tooltip: 'Anderes Repository öffnen',
            icon: const Icon(Icons.folder_open),
            onPressed: widget.onOpenOther,
          ),
        ],
      ),
    );
  }

  Future<void> _forcePush() async {
    final ok = await confirm(
      context,
      title: 'Force Push?',
      message: 'Überschreibt den Remote-Branch, sofern niemand anderes seit dem letzten Fetch gepusht hat.',
      confirmLabel: 'Force Push',
      destructive: true,
    );
    if (ok) await _do(() => repo.push(force: true), 'Push abgeschlossen');
  }

  Widget _banner(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    if (!repo.status.hasConflicts) return const SizedBox.shrink();
    return MaterialBanner(
      backgroundColor: scheme.errorContainer,
      leading: Icon(Icons.warning_amber, color: scheme.onErrorContainer),
      content: Text(
        'Merge-Konflikte: Dateien im Editor lösen, dann stagen und committen.',
        style: TextStyle(color: scheme.onErrorContainer),
      ),
      actions: [
        TextButton(
          onPressed: () async {
            final ok = await confirm(
              context,
              title: 'Merge abbrechen?',
              message: 'Setzt das Arbeitsverzeichnis auf den Zustand vor dem Merge zurück.',
              confirmLabel: 'Abbrechen',
              destructive: true,
            );
            if (ok) await _do(() => repo.run('Merge abbrechen…', repo.git.abortMerge));
          },
          child: const Text('Merge abbrechen'),
        ),
      ],
    );
  }

  Widget _statusBar(BuildContext context) {
    final theme = Theme.of(context);
    return ListenableBuilder(
      listenable: repo,
      builder: (context, _) {
        final s = repo.status;
        final text =
            repo.busyMessage ??
            [
              if (s.upstream != null) 'Upstream: ${s.upstream}' else if (s.branch != null) 'Kein Upstream',
              '${repo.commits.length} Commits geladen',
              '${repo.localBranches.length} Branches',
              if (repo.stashes.isNotEmpty) '${repo.stashes.length} Stashes',
            ].join('  ·  ');
        return Container(
          height: 24,
          padding: const EdgeInsets.symmetric(horizontal: 12),
          alignment: Alignment.centerLeft,
          color: theme.colorScheme.surfaceContainerHighest,
          child: Text(text, style: theme.textTheme.labelSmall),
        );
      },
    );
  }
}

class _BranchButton extends StatelessWidget {
  const _BranchButton({required this.repo, required this.label});

  final RepoController repo;
  final String label;

  @override
  Widget build(BuildContext context) {
    final branches = repo.localBranches;
    return PopupMenuButton<String>(
      tooltip: 'Branch wechseln',
      enabled: !repo.busy,
      onSelected: (name) async {
        if (name == '__new__') {
          final n = await prompt(context, title: 'Neuer Branch', label: 'Name', validator: validateRefName);
          if (n == null || !context.mounted) return;
          {
            final err = await repo.run('Branch erstellen…', () => repo.git.createBranch(n));
            if (context.mounted) showError(context, err);
          }
          return;
        }
        final ref = branches.firstWhere((b) => b.name == name);
        final err = await repo.checkout(ref);
        if (context.mounted) showError(context, err);
      },
      itemBuilder: (_) => [
        for (final b in branches)
          PopupMenuItem(
            value: b.name,
            enabled: !b.isHead,
            child: Row(
              children: [
                Icon(b.isHead ? Icons.check : Icons.call_split, size: 16),
                const SizedBox(width: 8),
                Text(b.name),
              ],
            ),
          ),
        const PopupMenuDivider(),
        const PopupMenuItem(value: '__new__', child: Text('Neuer Branch…')),
      ],
      child: Chip(
        avatar: const Icon(Icons.call_split, size: 16),
        label: Row(
          mainAxisSize: MainAxisSize.min,
          children: [Text(label), const Icon(Icons.arrow_drop_down, size: 18)],
        ),
      ),
    );
  }
}

class _ToolButton extends StatelessWidget {
  const _ToolButton({required this.icon, required this.label, required this.onPressed, this.menu});

  final IconData icon;
  final String label;
  final VoidCallback? onPressed;
  final List<PopupMenuEntry<void>>? menu;

  @override
  Widget build(BuildContext context) {
    final button = TextButton.icon(onPressed: onPressed, icon: Icon(icon, size: 18), label: Text(label));
    if (menu == null) return button;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        button,
        PopupMenuButton<void>(
          enabled: onPressed != null,
          tooltip: 'Weitere Optionen',
          padding: EdgeInsets.zero,
          icon: const Icon(Icons.arrow_drop_down, size: 18),
          itemBuilder: (_) => menu!,
        ),
      ],
    );
  }
}

class _CommandLog extends StatelessWidget {
  const _CommandLog({required this.repo});

  final RepoController repo;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return ListenableBuilder(
      listenable: repo,
      builder: (context, _) {
        final log = repo.commandLog.reversed.toList();
        if (log.isEmpty) {
          return Center(
            child: Text('Noch keine Befehle ausgeführt', style: TextStyle(color: scheme.onSurfaceVariant)),
          );
        }
        return Container(
          color: scheme.surfaceContainerLowest,
          child: SelectionArea(
            child: ListView.builder(
              padding: const EdgeInsets.all(8),
              itemCount: log.length,
              itemBuilder: (context, i) {
                final r = log[i];
                return Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${r.ok ? '✓' : '✗'} git ${r.args.join(' ')}',
                        style: monoStyle.copyWith(
                          color: r.ok ? scheme.primary : scheme.error,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      if (r.output.isNotEmpty)
                        Padding(
                          padding: const EdgeInsets.only(left: 16),
                          child: Text(r.output, style: monoStyle.copyWith(color: scheme.onSurfaceVariant)),
                        ),
                    ],
                  ),
                );
              },
            ),
          ),
        );
      },
    );
  }
}
