import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:git_desktop/git/git_service.dart';
import 'package:git_desktop/git/models.dart';

/// Runs the real `git` binary against throwaway repositories.
void main() {
  late Directory dir;
  late GitService git;

  Future<void> sh(List<String> args) async {
    final r = await Process.run('git', args, workingDirectory: dir.path);
    if (r.exitCode != 0) fail('git ${args.join(' ')}: ${r.stderr}');
  }

  void write(String name, String content) => File('${dir.path}/$name').writeAsStringSync(content);

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('git_desktop_test');
    await sh(['init', '-q', '-b', 'main']);
    await sh(['config', 'user.name', 'Test']);
    await sh(['config', 'user.email', 'test@example.com']);
    await sh(['config', 'commit.gpgsign', 'false']);
    git = GitService(dir.path);
  });

  tearDown(() => dir.delete(recursive: true));

  test('stage, commit, log in an empty repository', () async {
    write('a.txt', 'one\n');
    var status = await git.status();
    expect(status.noCommits, isTrue);
    expect(status.unstaged.single.state, FileState.untracked);

    final diff = await git.diffFile(status.unstaged.single);
    expect(diff!.additions, 1);

    await git.stage(['a.txt']);
    status = await git.status();
    expect(status.staged.single.state, FileState.added);

    // Unstage without HEAD must not fail.
    await git.unstage(['a.txt'], hasHead: false);
    expect((await git.status()).staged, isEmpty);

    await git.stageAll();
    await git.commit('First\n\nBody text');
    status = await git.status();
    expect(status.isClean, isTrue);
    expect(status.noCommits, isFalse);

    final log = await git.log();
    expect(log.single.subject, 'First');
    final details = await git.commitDetails(log.single);
    expect(details.body, 'Body text');
    expect(details.files.single.path, 'a.txt');
  });

  test('diff, discard, branches, merge and stash', () async {
    write('a.txt', 'one\ntwo\n');
    await git.stageAll();
    await git.commit('base');

    write('a.txt', 'one\nTWO\n');
    write('new.txt', 'x');
    var status = await git.status();
    final modified = status.unstaged.firstWhere((f) => f.path == 'a.txt');
    final diff = (await git.diffFile(modified))!;
    expect((diff.additions, diff.deletions), (1, 1));

    await git.discard(status.unstaged);
    expect((await git.status()).isClean, isTrue);
    expect(File('${dir.path}/new.txt').existsSync(), isFalse);

    await git.createBranch('feature');
    write('b.txt', 'b');
    await git.stageAll();
    await git.commit('on feature');
    await git.checkout('main');
    await git.merge('feature');
    final refs = await git.refs();
    expect(refs.where((r) => r.kind == RefKind.local).map((r) => r.name), containsAll(['main', 'feature']));
    expect(refs.firstWhere((r) => r.isHead).name, 'main');

    write('a.txt', 'stashed\n');
    await git.stashPush(message: 'wip');
    expect((await git.status()).isClean, isTrue);
    final stashes = await git.stashes();
    expect(stashes.single.message, contains('wip'));
    await git.stashPop(stashes.single.ref);
    expect((await git.status()).unstaged.single.path, 'a.txt');
  });

  test('errors carry git stderr', () async {
    await expectLater(
      git.checkout('does-not-exist'),
      throwsA(isA<GitException>().having((e) => e.toString(), 'message', contains('does-not-exist'))),
    );
  });

  test('push to a local bare remote sets upstream', () async {
    final remote = await Directory.systemTemp.createTemp('git_desktop_remote');
    addTearDown(() => remote.delete(recursive: true));
    await Process.run('git', ['init', '-q', '--bare', remote.path]);
    write('a.txt', 'a');
    await git.stageAll();
    await git.commit('c1');
    await git.addRemote('origin', remote.path);
    await git.push(branch: 'main', setUpstream: true);
    final status = await git.status();
    expect(status.upstream, 'origin/main');
    await git.fetch();
    expect((await git.refs()).any((r) => r.name == 'origin/main'), isTrue);
  });
}
