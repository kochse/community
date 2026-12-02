import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../git/graph.dart';
import '../git/models.dart';
import '../state/repo_controller.dart';
import 'diff_view.dart';
import 'dialogs.dart';

const _rowHeight = 28.0;
const _laneWidth = 14.0;

const graphPalette = [
  Color(0xFF1E88E5),
  Color(0xFF43A047),
  Color(0xFFE53935),
  Color(0xFF8E24AA),
  Color(0xFFFB8C00),
  Color(0xFF00ACC1),
  Color(0xFFD81B60),
  Color(0xFF6D4C41),
  Color(0xFF7CB342),
  Color(0xFF3949AB),
];

class HistoryView extends StatefulWidget {
  const HistoryView({super.key, required this.repo});

  final RepoController repo;

  @override
  State<HistoryView> createState() => _HistoryViewState();
}

class _HistoryViewState extends State<HistoryView> {
  final _search = TextEditingController();
  String _query = '';

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final repo = widget.repo;
    final scheme = Theme.of(context).colorScheme;
    return ListenableBuilder(
      listenable: repo,
      builder: (context, _) {
        final q = _query.toLowerCase();
        final indices = <int>[
          for (var i = 0; i < repo.commits.length; i++)
            if (q.isEmpty || _matches(repo.commits[i], q)) i,
        ];
        final graphWidth = repo.graph.fold<int>(1, (m, r) => math.max(m, r.width));
        final paintedWidth = math.min(graphWidth, 12) * _laneWidth + 8;

        return Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(
              flex: 3,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
                    child: Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: _search,
                            onChanged: (v) => setState(() => _query = v),
                            decoration: const InputDecoration(
                              isDense: true,
                              prefixIcon: Icon(Icons.search, size: 18),
                              hintText: 'Commits filtern (Nachricht, Autor, Hash)',
                              border: OutlineInputBorder(),
                            ),
                          ),
                        ),
                        const SizedBox(width: 12),
                        FilterChip(
                          label: const Text('Alle Branches'),
                          selected: repo.showAllBranches,
                          onSelected: repo.setShowAllBranches,
                        ),
                      ],
                    ),
                  ),
                  Divider(height: 1, color: scheme.outlineVariant),
                  Expanded(
                    child: repo.commits.isEmpty
                        ? const Center(child: Text('Noch keine Commits'))
                        : ListView.builder(
                            itemExtent: _rowHeight,
                            itemCount: indices.length + (q.isEmpty && repo.commits.length >= repo.logLimit ? 1 : 0),
                            itemBuilder: (context, i) {
                              if (i == indices.length) {
                                return TextButton(onPressed: repo.loadMoreHistory, child: const Text('Mehr laden…'));
                              }
                              final idx = indices[i];
                              return _CommitRow(
                                repo: repo,
                                commit: repo.commits[idx],
                                // The graph only makes sense unfiltered.
                                graph: q.isEmpty ? repo.graph[idx] : null,
                                graphWidth: paintedWidth,
                                selected: repo.selectedCommit?.hash == repo.commits[idx].hash,
                              );
                            },
                          ),
                  ),
                ],
              ),
            ),
            VerticalDivider(width: 1, color: scheme.outlineVariant),
            Expanded(
              flex: 2,
              child: repo.selectedCommit == null
                  ? Center(
                      child: Text('Commit auswählen', style: TextStyle(color: scheme.onSurfaceVariant)),
                    )
                  : repo.selectedCommitDetails == null
                  ? const Center(child: CircularProgressIndicator())
                  : CommitDetailsView(details: repo.selectedCommitDetails!),
            ),
          ],
        );
      },
    );
  }

  bool _matches(Commit c, String q) =>
      c.subject.toLowerCase().contains(q) ||
      c.authorName.toLowerCase().contains(q) ||
      c.authorEmail.toLowerCase().contains(q) ||
      c.hash.startsWith(q) ||
      c.refs.any((r) => r.name.toLowerCase().contains(q));
}

class _CommitRow extends StatelessWidget {
  const _CommitRow({
    required this.repo,
    required this.commit,
    required this.graph,
    required this.graphWidth,
    required this.selected,
  });

  final RepoController repo;
  final Commit commit;
  final GraphRow? graph;
  final double graphWidth;
  final bool selected;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final muted = theme.textTheme.bodySmall?.copyWith(color: scheme.onSurfaceVariant);
    return GestureDetector(
      onSecondaryTapDown: (d) => showCommitMenu(context, repo, commit, d.globalPosition),
      child: Material(
        color: selected ? scheme.secondaryContainer : Colors.transparent,
        child: InkWell(
          onTap: () => repo.selectCommit(commit),
          child: Row(
            children: [
              SizedBox(
                width: graphWidth,
                height: _rowHeight,
                child: graph == null
                    ? null
                    : ClipRect(
                        child: CustomPaint(
                          painter: _GraphPainter(graph!, isMerge: commit.isMerge, background: scheme.surface),
                        ),
                      ),
              ),
              Expanded(
                child: Row(
                  children: [
                    for (final ref in commit.refs) _RefChip(ref: ref),
                    Expanded(child: Text(commit.subject, maxLines: 1, overflow: TextOverflow.ellipsis)),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              SizedBox(
                width: 140,
                child: Text(commit.authorName, maxLines: 1, overflow: TextOverflow.ellipsis, style: muted),
              ),
              SizedBox(width: 110, child: Text(formatDate(commit.date), style: muted)),
              SizedBox(
                width: 70,
                child: Text(commit.shortHash, style: monoStyle.copyWith(fontSize: 12, color: scheme.onSurfaceVariant)),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _RefChip extends StatelessWidget {
  const _RefChip({required this.ref});

  final RefLabel ref;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final (Color bg, Color fg, IconData? icon) = switch (ref.kind) {
      _ when ref.isHead => (scheme.primary, scheme.onPrimary, Icons.check),
      RefLabelKind.head => (scheme.primary, scheme.onPrimary, null),
      RefLabelKind.local => (scheme.primaryContainer, scheme.onPrimaryContainer, null),
      RefLabelKind.remote => (scheme.tertiaryContainer, scheme.onTertiaryContainer, Icons.cloud_outlined),
      RefLabelKind.tag => (Colors.amber.withValues(alpha: 0.3), scheme.onSurface, Icons.sell_outlined),
    };
    return Container(
      margin: const EdgeInsets.only(right: 4),
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(4)),
      constraints: const BoxConstraints(maxWidth: 200),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[Icon(icon, size: 11, color: fg), const SizedBox(width: 3)],
          Flexible(
            child: Text(
              ref.name,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 11, color: fg, fontWeight: FontWeight.w600),
            ),
          ),
        ],
      ),
    );
  }
}

class _GraphPainter extends CustomPainter {
  _GraphPainter(this.row, {required this.isMerge, required this.background});

  final GraphRow row;
  final bool isMerge;
  final Color background;

  double _x(int lane) => lane * _laneWidth + _laneWidth / 2 + 4;

  @override
  void paint(Canvas canvas, Size size) {
    final mid = size.height / 2;
    for (final e in row.edges) {
      final paint = Paint()
        ..color = graphPalette[e.color % graphPalette.length]
        ..strokeWidth = 2
        ..style = PaintingStyle.stroke;
      final x1 = _x(e.from);
      final x2 = _x(e.to);
      final y1 = e.fromTop ? 0.0 : mid;
      final y2 = e.toBottom ? size.height : mid;
      if (x1 == x2) {
        canvas.drawLine(Offset(x1, y1), Offset(x2, y2), paint);
      } else {
        final path = Path()
          ..moveTo(x1, y1)
          ..cubicTo(x1, (y1 + y2) / 2, x2, (y1 + y2) / 2, x2, y2);
        canvas.drawPath(path, paint);
      }
    }
    final c = Offset(_x(row.lane), mid);
    final color = graphPalette[row.color % graphPalette.length];
    if (isMerge) {
      canvas.drawCircle(c, 4.5, Paint()..color = background);
      canvas.drawCircle(
        c,
        4.5,
        Paint()
          ..color = color
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2,
      );
    } else {
      canvas.drawCircle(c, 4.5, Paint()..color = color);
    }
  }

  @override
  bool shouldRepaint(_GraphPainter old) => old.row != row || old.background != background;
}

class CommitDetailsView extends StatelessWidget {
  const CommitDetailsView({super.key, required this.details});

  final CommitDetails details;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final c = details.commit;
    return SelectionArea(
      child: ListView(
        padding: const EdgeInsets.only(bottom: 24),
        children: [
          Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(c.subject, style: theme.textTheme.titleMedium),
                if (details.body.isNotEmpty) ...[const SizedBox(height: 8), Text(details.body)],
                const SizedBox(height: 12),
                _kv(context, 'Autor', '${c.authorName} <${c.authorEmail}>'),
                _kv(context, 'Datum', formatDate(c.date, long: true)),
                _kv(context, 'Commit', c.hash),
                if (c.parents.isNotEmpty) _kv(context, 'Eltern', c.parents.map((p) => p.substring(0, 7)).join(', ')),
                const SizedBox(height: 8),
                Text(
                  '${details.files.length} Datei(en) · +${details.files.fold<int>(0, (s, f) => s + f.additions)} '
                  '−${details.files.fold<int>(0, (s, f) => s + f.deletions)}'
                  '${c.isMerge ? ' (gegen ersten Elternteil)' : ''}',
                  style: theme.textTheme.bodySmall,
                ),
              ],
            ),
          ),
          for (final f in details.files)
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
              child: Card(
                clipBehavior: Clip.antiAlias,
                margin: EdgeInsets.zero,
                child: _CollapsibleDiff(diff: f, initiallyOpen: details.files.length <= 15 && f.lines.length < 600),
              ),
            ),
        ],
      ),
    );
  }

  Widget _kv(BuildContext context, String k, String v) => Padding(
    padding: const EdgeInsets.only(bottom: 2),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(width: 64, child: Text(k, style: Theme.of(context).textTheme.bodySmall)),
        Expanded(child: Text(v, style: Theme.of(context).textTheme.bodySmall)),
      ],
    ),
  );
}

class _CollapsibleDiff extends StatefulWidget {
  const _CollapsibleDiff({required this.diff, required this.initiallyOpen});

  final FileDiff diff;
  final bool initiallyOpen;

  @override
  State<_CollapsibleDiff> createState() => _CollapsibleDiffState();
}

class _CollapsibleDiffState extends State<_CollapsibleDiff> {
  late bool _open = widget.initiallyOpen;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        InkWell(
          onTap: () => setState(() => _open = !_open),
          child: FileDiffHeader(diff: widget.diff),
        ),
        if (_open) DiffView(diff: widget.diff, header: false, shrinkWrap: true),
      ],
    );
  }
}

String formatDate(DateTime d, {bool long = false}) {
  String two(int n) => n.toString().padLeft(2, '0');
  final date = '${two(d.day)}.${two(d.month)}.${d.year}';
  final time = '${two(d.hour)}:${two(d.minute)}';
  if (long) return '$date $time:${two(d.second)}';
  final now = DateTime.now();
  if (d.year == now.year && d.month == now.month && d.day == now.day) return 'heute $time';
  return '$date $time';
}

Future<void> showCommitMenu(BuildContext context, RepoController repo, Commit commit, Offset pos) async {
  final short = commit.shortHash;
  final action = await showMenu<String>(
    context: context,
    position: RelativeRect.fromLTRB(pos.dx, pos.dy, pos.dx, pos.dy),
    items: const [
      PopupMenuItem(value: 'branch', child: Text('Branch hier erstellen…')),
      PopupMenuItem(value: 'tag', child: Text('Tag hier erstellen…')),
      PopupMenuItem(value: 'checkout', child: Text('Auschecken (detached HEAD)')),
      PopupMenuDivider(),
      PopupMenuItem(value: 'cherry', child: Text('Cherry-Pick')),
      PopupMenuItem(value: 'revert', child: Text('Revert')),
      PopupMenuDivider(),
      PopupMenuItem(value: 'soft', child: Text('Reset --soft hierher')),
      PopupMenuItem(value: 'mixed', child: Text('Reset --mixed hierher')),
      PopupMenuItem(value: 'hard', child: Text('Reset --hard hierher…')),
      PopupMenuDivider(),
      PopupMenuItem(value: 'copy', child: Text('Hash kopieren')),
    ],
  );
  if (action == null || !context.mounted) return;
  String? err;
  switch (action) {
    case 'branch':
      final name = await prompt(context, title: 'Neuer Branch bei $short', label: 'Name', validator: validateRefName);
      if (name == null) return;
      err = await repo.run('Branch erstellen…', () => repo.git.createBranch(name, startPoint: commit.hash));
    case 'tag':
      final name = await prompt(context, title: 'Neuer Tag bei $short', label: 'Name', validator: validateRefName);
      if (name == null) return;
      err = await repo.run('Tag erstellen…', () => repo.git.createTag(name, commit.hash));
    case 'checkout':
      err = await repo.run('Checkout…', () => repo.git.checkoutDetached(commit.hash));
    case 'cherry':
      err = await repo.run('Cherry-Pick…', () => repo.git.cherryPick(commit.hash));
    case 'revert':
      err = await repo.run('Revert…', () => repo.git.revert(commit.hash, isMerge: commit.isMerge));
    case 'soft' || 'mixed':
      err = await repo.run('Reset…', () => repo.git.reset(commit.hash, action));
    case 'hard':
      final ok = await confirm(
        context,
        title: 'Hard Reset auf $short?',
        message:
            'Der aktuelle Branch wird auf diesen Commit gesetzt. Alle nicht committeten Änderungen gehen verloren.',
        confirmLabel: 'Reset --hard',
        destructive: true,
      );
      if (!ok) return;
      err = await repo.run('Reset…', () => repo.git.reset(commit.hash, 'hard'));
    case 'copy':
      await Clipboard.setData(ClipboardData(text: commit.hash));
      if (context.mounted) showInfo(context, 'Hash kopiert');
      return;
  }
  if (context.mounted) showError(context, err);
}
