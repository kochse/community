/// Lays out the commit graph: assigns each commit a column ("lane") and
/// records which lines run through each row so a painter can draw them.
library;

import 'models.dart';

/// A line segment inside one row, in lane coordinates. `fromTop` lines start
/// at the top edge of the row, otherwise at the commit dot. `toBottom` lines
/// end at the bottom edge, otherwise at the commit dot.
class GraphEdge {
  const GraphEdge(this.from, this.to, {required this.fromTop, required this.toBottom, required this.color});

  final int from;
  final int to;
  final bool fromTop;
  final bool toBottom;

  /// Index into a palette; stable along a lane.
  final int color;
}

class GraphRow {
  const GraphRow({required this.lane, required this.edges, required this.width, required this.color});

  final int lane;
  final List<GraphEdge> edges;

  /// Number of lanes in use in this row (for sizing the graph column).
  final int width;
  final int color;
}

/// Commits must be in an order where children come before parents
/// (`git log` default / `--date-order` / `--topo-order`).
List<GraphRow> layoutGraph(List<Commit> commits) {
  // Each slot holds the hash the lane is waiting for, plus its colour.
  final lanes = <String?>[];
  final colors = <int>[];
  var nextColor = 0;
  final rows = <GraphRow>[];

  int freeSlot() {
    final i = lanes.indexOf(null);
    if (i >= 0) return i;
    lanes.add(null);
    colors.add(0);
    return lanes.length - 1;
  }

  for (final c in commits) {
    // Lines entering this row from above (copied before a branch tip gets a
    // new lane, so tips don't get a line sticking out at the top).
    final before = List<String?>.of(lanes);
    final beforeColors = List<int>.of(colors);
    var lane = lanes.indexOf(c.hash);
    if (lane < 0) {
      lane = freeSlot();
      lanes[lane] = c.hash;
      colors[lane] = nextColor++;
    }
    final color = colors[lane];

    // Every lane that was waiting for this commit ends here.
    for (var i = 0; i < lanes.length; i++) {
      if (lanes[i] == c.hash) lanes[i] = null;
    }

    // Parents: the first one continues this lane, the others go to an
    // existing lane already waiting for them or to a fresh one.
    final parentLanes = <int>[];
    for (var p = 0; p < c.parents.length; p++) {
      final parent = c.parents[p];
      final existing = lanes.indexOf(parent);
      if (existing >= 0) {
        parentLanes.add(existing);
        continue;
      }
      if (p == 0) {
        lanes[lane] = parent;
        colors[lane] = color;
        parentLanes.add(lane);
      } else {
        final slot = freeSlot();
        lanes[slot] = parent;
        colors[slot] = nextColor++;
        parentLanes.add(slot);
      }
    }

    while (lanes.isNotEmpty && lanes.last == null) {
      lanes.removeLast();
      colors.removeLast();
    }

    final edges = <GraphEdge>[];
    for (var i = 0; i < before.length; i++) {
      final h = before[i];
      if (h == null) continue;
      if (h == c.hash) {
        edges.add(GraphEdge(i, lane, fromTop: true, toBottom: false, color: beforeColors[i]));
      } else {
        // Pass-through lane: lanes never move, so it stays at column i.
        edges.add(GraphEdge(i, i, fromTop: true, toBottom: true, color: beforeColors[i]));
      }
    }
    for (final pl in parentLanes) {
      edges.add(GraphEdge(lane, pl, fromTop: false, toBottom: true, color: colors[pl]));
    }

    var width = lanes.length;
    if (before.length > width) width = before.length;
    if (lane + 1 > width) width = lane + 1;
    rows.add(GraphRow(lane: lane, edges: edges, width: width, color: color));
  }
  return rows;
}
