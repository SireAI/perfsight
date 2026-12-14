import test from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, printHelp } from '../src/cli/args.js';

test('monitoring interval defaults to one second', () => {
  assert.equal(parseArgs(['text', 'com.example.app']).options.interval, 1);
});

test('leak rules accept one rule or a comma-separated pair in either mode', () => {
  const both = ['activity-gap', 'java-heap-watermark'];
  for (const mode of ['text', 'web']) {
    const args = [mode, 'com.example.app'];
    assert.deepEqual(parseArgs(args).options['leak-rules'], both);
    for (const rule of both) {
      assert.deepEqual(parseArgs([...args, '--leak-rules', rule]).options['leak-rules'], [rule]);
    }
    assert.deepEqual(parseArgs([...args, `--leak-rules=${both.join(',')}`]).options['leak-rules'], both);
  }
  assert.equal(parseArgs(['text', 'com.example.app', '--leak-rules', both[0]]).options['enable-leak-capture'], undefined);
});

test('leak rules reject invalid, empty, duplicate, and missing values', () => {
  const args = ['text', 'com.example.app', '--leak-rules'];
  for (const value of ['', 'unknown', 'activity-gap,', 'activity-gap,activity-gap']) {
    assert.throws(() => parseArgs([...args, value]), /--leak-rules expects/);
  }
  assert.throws(() => parseArgs(args), /missing value for --leak-rules/);
  assert.throws(() => parseArgs([...args, '--enable-leak-capture']), /missing value for --leak-rules/);
});

test('parseArgs recognizes help command and topic', () => {
  const parsed = parseArgs(['help', 'web']);
  assert.equal(parsed.command, 'help');
  assert.equal(parsed.helpTopic, 'web');
  assert.equal(parsed.options.help, true);
});

test('parseArgs recognizes text subcommand', () => {
  const parsed = parseArgs(['text', 'com.example.app', '--dump-hook', '/tmp/on-dump.sh', '--reset-output-dir', '--show-samples', '--capture', 'trace', '--duration', '15']);
  assert.equal(parsed.command, 'text');
  assert.equal(parsed.helpTopic, '');
  assert.equal(parsed.packageName, 'com.example.app');
  assert.equal(parsed.options.mode, 'text');
  assert.equal(parsed.options['dump-hook'], '/tmp/on-dump.sh');
  assert.equal(parsed.options['reset-output-dir'], true);
  assert.equal(parsed.options['show-samples'], true);
  assert.equal(parsed.options.capture, 'trace');
  assert.equal(parsed.options.duration, 15);
});

test('parseArgs recognizes web subcommand', () => {
  const parsed = parseArgs(['web', 'com.example.app', '--port', '9001']);
  assert.equal(parsed.command, 'web');
  assert.equal(parsed.packageName, 'com.example.app');
  assert.equal(parsed.options.mode, 'web');
  assert.equal(parsed.options.port, 9001);
});

test('parseArgs ignores npm argument separator before forwarded options', () => {
  const parsed = parseArgs(['text', 'com.example.app', '--enable-leak-capture', '--', '--output-dir', '/tmp/output']);
  assert.equal(parsed.command, 'text');
  assert.equal(parsed.packageName, 'com.example.app');
  assert.equal(parsed.options.mode, 'text');
  assert.equal(parsed.options['enable-leak-capture'], true);
  assert.equal(parsed.options['output-dir'], '/tmp/output');
});

test('parseArgs recognizes version subcommand', () => {
  const parsed = parseArgs(['version', '--check-update']);
  assert.equal(parsed.command, 'version');
  assert.equal(parsed.packageName, '');
  assert.equal(parsed.options['check-update'], true);
});

test('parseArgs recognizes upgrade subcommand', () => {
  const parsed = parseArgs(['upgrade', '--channel', 'snapshot', '--force']);
  assert.equal(parsed.command, 'upgrade');
  assert.equal(parsed.packageName, '');
  assert.equal(parsed.options.channel, 'snapshot');
  assert.equal(parsed.options.force, true);
});

test('parseArgs no longer accepts package name without subcommand', () => {
  const parsed = parseArgs(['com.example.app']);
  assert.equal(parsed.command, '');
  assert.equal(parsed.packageName, '');
  assert.equal(parsed.options.mode, undefined);
});

test('printHelp shows top-level help topics', () => {
  let text = '';
  printHelp({ write(chunk) { text += chunk; } }, '');
  assert.match(text, /perfsight help \[text\|web\|artifact\|leak-capture\|version\|upgrade\]/);
  assert.match(text, /Usage: perfsight text <package> \[options\]/);
  assert.match(text, /perfsight version \[options\]/);
  assert.match(text, /perfsight upgrade \[options\]/);
  assert.match(text, /artifact inspect <apk>/);
  assert.match(text, /1\. text mode/);
  assert.match(text, /2\. web mode/);
});

test('printHelp shows text topic help', () => {
  let text = '';
  printHelp({ write(chunk) { text += chunk; } }, 'text');
  assert.match(text, /Usage: perfsight text <package> \[options\]/);
  assert.match(text, /Text mode writes CSV\/session metadata/);
  assert.match(text, /--reset-output-dir/);
  assert.match(text, /--show-samples/);
  assert.match(text, /--capture <memory\|cpu\|trace>/);
  assert.match(text, /--duration <sec>/);
  assert.doesNotMatch(text, /--quiet-samples/);
  assert.match(text, /--dump-hook <command>/);
  assert.doesNotMatch(text, /--no-export-report/);
});

test('printHelp shows web topic help', () => {
  let text = '';
  printHelp({ write(chunk) { text += chunk; } }, 'web');
  assert.match(text, /Usage: perfsight web <package> \[options\]/);
  assert.match(text, /--enable-leak-capture/);
  assert.match(text, /--reset-output-dir/);
  assert.match(text, /--dump-hook <command>/);
  assert.doesNotMatch(text, /--simpleperf-duration-sec <sec>/);
  assert.doesNotMatch(text, /--simpleperf-path <path>/);
  assert.doesNotMatch(text, /--no-open-browser/);
});

test('printHelp shows leak topic help', () => {
  let text = '';
  printHelp({ write(chunk) { text += chunk; } }, 'leak-capture');
  assert.match(text, /activity-gap +Structure rule/);
  assert.match(text, /java-heap-watermark +Watermark rule/);
  assert.match(text, /--leak-rules <list>.*default: both/);
  assert.match(text, /--dump-hook <command>/);
  assert.doesNotMatch(text, /leak-warmup-sec/);
  assert.doesNotMatch(text, /leak-struct-gap-suspect/);
  assert.doesNotMatch(text, /leak-struct-gap-high/);
});

test('printHelp shows version topic help', () => {
  let text = '';
  printHelp({ write(chunk) { text += chunk; } }, 'version');
  assert.match(text, /Usage: perfsight version \[options\]/);
  assert.match(text, /--check-update/);
});

test('printHelp shows upgrade topic help', () => {
  let text = '';
  printHelp({ write(chunk) { text += chunk; } }, 'upgrade');
  assert.match(text, /Usage: perfsight upgrade \[options\]/);
  assert.match(text, /--force/);
});
