import 'package:material_ui/material_ui.dart';

import '../git/models.dart';
import '../state/repo_controller.dart';
import 'dialogs.dart';

/// Branches, remote branches, tags and stashes.
class Sidebar extends StatelessWidget {
  const Sidebar({super.key, required this.repo});

  final RepoController repo;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: repo,
      builder: (context, _) {
        final remotesByName = <String, List<GitRef>>{};
        for (final r in repo.remoteBranches) {
          final remote = r.name.split('/').first;
          remotesByName.putIfAbsent(remote, () => []).add(r);
        }
        return ListView(
          padding: const EdgeInsets.symmetric(vertical: 8),
          children: [
            _Section(
              title: 'Branches',
              icon: Icons.account_tree_outlined,
              trailing: IconButton(
                tooltip: 'Neuer Branch',
                icon: const Icon(Icons.add, size: 18),
                onPressed: () => _newBranch(context),
              ),
              children: [for (final b in repo.localBranches) _BranchTile(repo: repo, ref: b)],
            ),
            for (final entry in remotesByName.entries)
              _Section(
                title: entry.key,
                icon: Icons.cloud_outlined,
                initiallyExpanded: false,
                children: [for (final b in entry.value) _BranchTile(repo: repo, ref: b)],
              ),
            if (repo.remotes.isEmpty)
              _Section(
                title: 'Remotes',
                icon: Icons.cloud_outlined,
                initiallyExpanded: false,
                trailing: IconButton(
                  tooltip: 'Remote hinzufügen',
                  icon: const Icon(Icons.add, size: 18),
                  onPressed: () => _addRemote(context),
                ),
                children: const [],
              ),
            _Section(
              title: 'Tags',
              icon: Icons.sell_outlined,
              initiallyExpanded: false,
              children: [for (final t in repo.tags) _BranchTile(repo: repo, ref: t)],
            ),
            _Section(
              title: 'Stashes',
              icon: Icons.inventory_2_outlined,
              trailing: IconButton(
                tooltip: 'Änderungen stashen',
                icon: const Icon(Icons.add, size: 18),
                onPressed: repo.status.isClean ? null : () => stashChanges(context, repo),
              ),
              children: [for (final s in repo.stashes) _StashTile(repo: repo, stash: s)],
            ),
          ],
        );
      },
    );
  }

  Future<void> _newBranch(BuildContext context) async {
    final name = await prompt(
      context,
      title: 'Neuer Branch',
      label: 'Name',
      hint: 'feature/…',
      confirmLabel: 'Erstellen & auschecken',
      validator: (v) => validateRefName(v) ?? (repo.localBranches.any((b) => b.name == v) ? 'Existiert bereits' : null),
    );
    if (name == null || !context.mounted) return;
    {
      final err = await repo.run('Branch erstellen…', () => repo.git.createBranch(name));
      if (context.mounted) showError(context, err);
    }
  }

  Future<void> _addRemote(BuildContext context) async {
    final url = await prompt(
      context,
      title: 'Remote „origin“ hinzufügen',
      label: 'URL',
      hint: 'git@github.com:user/repo.git',
    );
    if (url == null || !context.mounted) return;
    {
      final err = await repo.run('Remote hinzufügen…', () => repo.git.addRemote('origin', url));
      if (context.mounted) showError(context, err);
    }
  }
}

Future<void> stashChanges(BuildContext context, RepoController repo) async {
  final message = await showDialog<String>(
    context: context,
    builder: (context) {
      final c = TextEditingController();
      return AlertDialog(
        title: const Text('Änderungen stashen'),
        content: SizedBox(
          width: 400,
          child: TextField(
            controller: c,
            autofocus: true,
            decoration: const InputDecoration(labelText: 'Nachricht (optional)'),
            onSubmitted: (_) => Navigator.pop(context, c.text),
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Abbrechen')),
          FilledButton(onPressed: () => Navigator.pop(context, c.text), child: const Text('Stashen')),
        ],
      );
    },
  );
  if (message == null || !context.mounted) return;
  {
    final err = await repo.run('Stash…', () => repo.git.stashPush(message: message.trim()));
    if (context.mounted) showError(context, err);
  }
}

class _Section extends StatelessWidget {
  const _Section({
    required this.title,
    required this.icon,
    required this.children,
    this.trailing,
    this.initiallyExpanded = true,
  });

  final String title;
  final IconData icon;
  final List<Widget> children;
  final Widget? trailing;
  final bool initiallyExpanded;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Theme(
      data: theme.copyWith(dividerColor: Colors.transparent),
      child: ExpansionTile(
        key: PageStorageKey(title),
        initiallyExpanded: initiallyExpanded,
        dense: true,
        visualDensity: VisualDensity.compact,
        tilePadding: const EdgeInsets.only(left: 12, right: 4),
        childrenPadding: EdgeInsets.zero,
        leading: Icon(icon, size: 18),
        title: Text('$title (${children.length})', style: theme.textTheme.labelLarge),
        trailing: Row(mainAxisSize: MainAxisSize.min, children: [?trailing]),
        children: children.isEmpty
            ? [
                Padding(
                  padding: const EdgeInsets.only(left: 44, bottom: 8),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: Text('keine', style: theme.textTheme.bodySmall),
                  ),
                ),
              ]
            : children,
      ),
    );
  }
}

class _BranchTile extends StatelessWidget {
  const _BranchTile({required this.repo, required this.ref});

  final RepoController repo;
  final GitRef ref;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final label = ref.kind == RefKind.remote ? ref.remoteBranch : ref.name;
    return GestureDetector(
      onSecondaryTapDown: (d) => _menu(context, d.globalPosition),
      child: ListTile(
        dense: true,
        visualDensity: const VisualDensity(vertical: -4),
        contentPadding: const EdgeInsets.only(left: 36, right: 8),
        selected: ref.isHead,
        leading: Icon(
          ref.isHead
              ? Icons.check_circle
              : ref.kind == RefKind.tag
              ? Icons.sell_outlined
              : Icons.call_split,
          size: 16,
        ),
        minLeadingWidth: 16,
        title: Text(
          label,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(fontWeight: ref.isHead ? FontWeight.w600 : null),
        ),
        trailing: ref.track.isEmpty ? null : Text(_trackLabel(ref.track), style: theme.textTheme.labelSmall),
        onTap: () => _menu(context, null),
        onLongPress: () => _menu(context, null),
      ),
    );
  }

  /// `[ahead 2, behind 1]` -> `↑2 ↓1`
  String _trackLabel(String track) {
    if (track == '[gone]') return 'gone';
    return track
        .replaceAll('[', '')
        .replaceAll(']', '')
        .replaceAll('ahead ', '↑')
        .replaceAll('behind ', '↓')
        .replaceAll(',', '');
  }

  Future<void> _menu(BuildContext context, Offset? pos) async {
    final box = context.findRenderObject() as RenderBox;
    final position = pos ?? box.localToGlobal(Offset(box.size.width - 40, box.size.height));
    final current = repo.status.branch;
    final isLocal = ref.kind == RefKind.local;
    final isRemote = ref.kind == RefKind.remote;
    final isTag = ref.kind == RefKind.tag;
    final action = await showMenu<String>(
      context: context,
      position: RelativeRect.fromLTRB(position.dx, position.dy, position.dx, position.dy),
      items: [
        if (!ref.isHead) const PopupMenuItem(value: 'checkout', child: Text('Auschecken')),
        if (!ref.isHead && current != null) PopupMenuItem(value: 'merge', child: Text('In „$current“ mergen')),
        if (!ref.isHead && current != null && !isTag)
          PopupMenuItem(value: 'rebase', child: Text('„$current“ darauf rebasen')),
        const PopupMenuItem(value: 'branch', child: Text('Neuer Branch von hier…')),
        if (isLocal) const PopupMenuItem(value: 'rename', child: Text('Umbenennen…')),
        if (isLocal && !ref.isHead) const PopupMenuItem(value: 'delete', child: Text('Löschen…')),
        if (isRemote) const PopupMenuItem(value: 'delete-remote', child: Text('Auf Remote löschen…')),
        if (isTag) const PopupMenuItem(value: 'delete-tag', child: Text('Tag löschen…')),
      ],
    );
    if (action == null || !context.mounted) return;
    String? err;
    switch (action) {
      case 'checkout':
        if (!repo.status.isClean) {
          final ok = await confirm(
            context,
            title: 'Uncommittete Änderungen',
            message:
                'Git versucht, die Änderungen mitzunehmen. Bei Konflikten schlägt der Checkout fehl – '
                'dann vorher committen oder stashen.',
            confirmLabel: 'Trotzdem auschecken',
          );
          if (!ok || !context.mounted) return;
        }
        err = await repo.checkout(ref);
      case 'merge':
        err = await repo.run('Merge…', () => repo.git.merge(ref.name));
      case 'rebase':
        final ok = await confirm(
          context,
          title: 'Rebase',
          message: '„$current“ wird auf „${ref.name}“ rebased. Die Commits bekommen neue Hashes.',
          confirmLabel: 'Rebase',
        );
        if (!ok) return;
        err = await repo.run('Rebase…', () => repo.git.rebase(ref.name));
      case 'branch':
        final name = await prompt(
          context,
          title: 'Neuer Branch von ${ref.name}',
          label: 'Name',
          initial: isRemote ? ref.remoteBranch : '',
          confirmLabel: 'Erstellen & auschecken',
          validator: validateRefName,
        );
        if (name == null) return;
        err = await repo.run('Branch erstellen…', () => repo.git.createBranch(name, startPoint: ref.name));
      case 'rename':
        final name = await prompt(
          context,
          title: 'Branch umbenennen',
          label: 'Neuer Name',
          initial: ref.name,
          validator: validateRefName,
        );
        if (name == null || name == ref.name) return;
        err = await repo.run('Umbenennen…', () => repo.git.renameBranch(ref.name, name));
      case 'delete':
        final ok = await confirm(
          context,
          title: 'Branch „${ref.name}“ löschen?',
          message: 'Nicht gemergte Branches werden nur mit „Erzwingen“ gelöscht.',
          confirmLabel: 'Löschen',
          destructive: true,
        );
        if (!ok) return;
        err = await repo.run('Löschen…', () => repo.git.deleteBranch(ref.name));
        if (err != null && err.contains('not fully merged') && context.mounted) {
          final force = await confirm(
            context,
            title: 'Branch ist nicht gemergt',
            message: '„${ref.name}“ enthält Commits, die sonst nirgends sind. Trotzdem löschen?',
            confirmLabel: 'Erzwingen',
            destructive: true,
          );
          if (!force) return;
          err = await repo.run('Löschen…', () => repo.git.deleteBranch(ref.name, force: true));
        }
      case 'delete-remote':
        final ok = await confirm(
          context,
          title: 'Remote-Branch löschen?',
          message: '„${ref.name}“ wird auf dem Server gelöscht.',
          confirmLabel: 'Löschen',
          destructive: true,
        );
        if (!ok) return;
        err = await repo.run('Remote-Branch löschen…', () => repo.git.deleteRemoteBranch(ref));
      case 'delete-tag':
        final ok = await confirm(
          context,
          title: 'Tag „${ref.name}“ löschen?',
          message: 'Der Tag wird nur lokal gelöscht.',
          confirmLabel: 'Löschen',
          destructive: true,
        );
        if (!ok) return;
        err = await repo.run('Tag löschen…', () => repo.git.deleteTag(ref.name));
    }
    if (context.mounted) showError(context, err);
  }
}

class _StashTile extends StatelessWidget {
  const _StashTile({required this.repo, required this.stash});

  final RepoController repo;
  final Stash stash;

  @override
  Widget build(BuildContext context) {
    return ListTile(
      dense: true,
      visualDensity: const VisualDensity(vertical: -4),
      contentPadding: const EdgeInsets.only(left: 36, right: 0),
      title: Text(stash.message, maxLines: 1, overflow: TextOverflow.ellipsis),
      subtitle: Text(stash.ref, style: Theme.of(context).textTheme.labelSmall),
      trailing: PopupMenuButton<String>(
        iconSize: 18,
        tooltip: 'Aktionen',
        onSelected: (a) async {
          String? err;
          switch (a) {
            case 'pop':
              err = await repo.run('Stash pop…', () => repo.git.stashPop(stash.ref));
            case 'apply':
              err = await repo.run('Stash apply…', () => repo.git.stashApply(stash.ref));
            case 'drop':
              final ok = await confirm(
                context,
                title: 'Stash verwerfen?',
                message: '„${stash.message}“ wird endgültig gelöscht.',
                confirmLabel: 'Verwerfen',
                destructive: true,
              );
              if (!ok) return;
              err = await repo.run('Stash drop…', () => repo.git.stashDrop(stash.ref));
          }
          if (context.mounted) showError(context, err);
        },
        itemBuilder: (_) => const [
          PopupMenuItem(value: 'pop', child: Text('Pop (anwenden & entfernen)')),
          PopupMenuItem(value: 'apply', child: Text('Anwenden')),
          PopupMenuItem(value: 'drop', child: Text('Verwerfen…')),
        ],
      ),
    );
  }
}
