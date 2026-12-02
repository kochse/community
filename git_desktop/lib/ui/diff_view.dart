import 'package:material_ui/material_ui.dart';

import '../git/models.dart';

const monoStyle = TextStyle(
  fontFamily: 'monospace',
  fontFamilyFallback: ['Menlo', 'Consolas', 'DejaVu Sans Mono'],
  fontSize: 12.5,
  height: 1.45,
);

/// Renders one file's unified diff with line numbers and +/- colouring.
class DiffView extends StatelessWidget {
  const DiffView({super.key, required this.diff, this.header = true, this.shrinkWrap = false});

  final FileDiff diff;
  final bool header;

  /// When true the lines are laid out inline (for embedding several diffs in
  /// one scroll view) instead of in their own lazy list.
  final bool shrinkWrap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final dark = theme.brightness == Brightness.dark;

    final addedBg = dark ? const Color(0xFF16351F) : const Color(0xFFE6FFEC);
    final removedBg = dark ? const Color(0xFF3D1A1C) : const Color(0xFFFFEBE9);
    final hunkBg = scheme.primaryContainer.withValues(alpha: 0.35);
    final gutterColor = scheme.onSurfaceVariant.withValues(alpha: 0.7);

    final maxLine = diff.lines.fold<int>(0, (m, l) {
      final n = (l.newLine ?? l.oldLine ?? 0);
      return n > m ? n : m;
    });
    final gutterWidth = (maxLine.toString().length.clamp(3, 7)) * 8.0 + 12;

    Widget lineWidget(DiffLine l) {
      final Color? bg;
      final String sign;
      switch (l.kind) {
        case DiffLineKind.added:
          bg = addedBg;
          sign = '+';
        case DiffLineKind.removed:
          bg = removedBg;
          sign = '-';
        case DiffLineKind.hunk:
          bg = hunkBg;
          sign = '';
        case DiffLineKind.meta:
          bg = null;
          sign = '';
        case DiffLineKind.context:
          bg = null;
          sign = ' ';
      }
      final isHunk = l.kind == DiffLineKind.hunk || l.kind == DiffLineKind.meta;
      return Container(
        color: bg,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              width: gutterWidth,
              child: Text(
                l.oldLine?.toString() ?? '',
                textAlign: TextAlign.right,
                style: monoStyle.copyWith(color: gutterColor),
              ),
            ),
            SizedBox(
              width: gutterWidth,
              child: Text(
                l.newLine?.toString() ?? '',
                textAlign: TextAlign.right,
                style: monoStyle.copyWith(color: gutterColor),
              ),
            ),
            const SizedBox(width: 8),
            SizedBox(
              width: 12,
              child: Text(sign, style: monoStyle.copyWith(color: gutterColor)),
            ),
            Expanded(
              child: Text(
                l.text.isEmpty ? ' ' : l.text.replaceAll('\t', '    '),
                style: monoStyle.copyWith(
                  color: isHunk ? scheme.primary : scheme.onSurface,
                  fontStyle: l.kind == DiffLineKind.meta ? FontStyle.italic : null,
                ),
              ),
            ),
          ],
        ),
      );
    }

    final Widget body;
    if (diff.binary) {
      body = const Padding(padding: EdgeInsets.all(16), child: Text('Binärdatei – keine Vorschau'));
    } else if (diff.lines.isEmpty) {
      body = const Padding(
        padding: EdgeInsets.all(16),
        child: Text('Keine inhaltlichen Änderungen (z. B. nur Dateimodus)'),
      );
    } else if (shrinkWrap) {
      body = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [for (final l in diff.lines) lineWidget(l)],
      );
    } else {
      body = SelectionArea(
        child: ListView.builder(itemCount: diff.lines.length, itemBuilder: (context, i) => lineWidget(diff.lines[i])),
      );
    }

    if (!header) return body;
    final headerWidget = FileDiffHeader(diff: diff);
    if (shrinkWrap) {
      return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [headerWidget, body]);
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        headerWidget,
        Expanded(child: body),
      ],
    );
  }
}

class FileDiffHeader extends StatelessWidget {
  const FileDiffHeader({super.key, required this.diff});

  final FileDiff diff;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final renamed = diff.status == FileState.renamed && diff.oldPath != diff.newPath;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerHigh,
        border: Border(bottom: BorderSide(color: scheme.outlineVariant)),
      ),
      child: Row(
        children: [
          FileStateBadge(state: diff.status),
          const SizedBox(width: 8),
          Expanded(
            child: SelectableText(
              renamed ? '${diff.oldPath} → ${diff.newPath}' : diff.path,
              style: monoStyle.copyWith(fontWeight: FontWeight.w600),
              maxLines: 1,
            ),
          ),
          Text(
            '+${diff.additions}',
            style: TextStyle(color: Colors.green.shade600, fontWeight: FontWeight.w600),
          ),
          const SizedBox(width: 8),
          Text(
            '−${diff.deletions}',
            style: TextStyle(color: scheme.error, fontWeight: FontWeight.w600),
          ),
        ],
      ),
    );
  }
}

class FileStateBadge extends StatelessWidget {
  const FileStateBadge({super.key, required this.state});

  final FileState state;

  @override
  Widget build(BuildContext context) {
    final (letter, color, tooltip) = switch (state) {
      FileState.modified => ('M', Colors.orange, 'Geändert'),
      FileState.added => ('A', Colors.green, 'Hinzugefügt'),
      FileState.deleted => ('D', Colors.red, 'Gelöscht'),
      FileState.renamed => ('R', Colors.blue, 'Umbenannt'),
      FileState.copied => ('C', Colors.blue, 'Kopiert'),
      FileState.untracked => ('U', Colors.teal, 'Neu (nicht verfolgt)'),
      FileState.conflicted => ('!', Colors.purple, 'Konflikt'),
      FileState.typeChanged => ('T', Colors.brown, 'Typ geändert'),
    };
    return Tooltip(
      message: tooltip,
      child: Container(
        width: 18,
        height: 18,
        alignment: Alignment.center,
        decoration: BoxDecoration(color: color.withValues(alpha: 0.18), borderRadius: BorderRadius.circular(4)),
        child: Text(
          letter,
          style: TextStyle(color: color, fontSize: 11, fontWeight: FontWeight.bold),
        ),
      ),
    );
  }
}
