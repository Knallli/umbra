#!/usr/bin/env bun
// Drives Umbra on Simon's real iPhone through WebDriverAgent (XCUITest) over Wi-Fi. Agent-facing: plain text out.
//   bun scripts/iphone.ts start | status | launch | screenshot [file] | tree [text] | tap <testID|label|x,y> | type <testID> <text> | swipe <up|down|left|right> | home
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UDID = process.env.IPHONE_UDID ?? '00008150-000E4CA83A87801C';
const BUNDLE = 'de.rahns.umbra';
const TOOLS = join(import.meta.dir, '..', '.tools');
const LOG = join(TOOLS, 'wda.log');
const URL_FILE = join(TOOLS, 'wda-url');
const SESSION_FILE = join(TOOLS, 'wda-session');

const die = (msg: string): never => {
  console.error(msg);
  process.exit(1);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const base = () =>
  process.env.WDA_URL ??
  (existsSync(URL_FILE)
    ? readFileSync(URL_FILE, 'utf8').trim()
    : die('WDA not started: run `bun scripts/iphone.ts start`'));

async function wda(method: string, path: string, body?: unknown) {
  const res = await fetch(base() + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok || json?.value?.error)
    throw new Error(`${method} ${path}: ${json?.value?.message ?? res.status}`);
  return json;
}

async function session(): Promise<string> {
  if (existsSync(SESSION_FILE)) {
    const id = readFileSync(SESSION_FILE, 'utf8').trim();
    if (
      await wda('GET', `/session/${id}`).then(
        () => true,
        () => false,
      )
    )
      return id;
  }
  const { sessionId, value } = await wda('POST', '/session', {
    capabilities: { alwaysMatch: { bundleId: BUNDLE, shouldWaitForQuiescence: false } },
  });
  const id = sessionId ?? value.sessionId;
  writeFileSync(SESSION_FILE, id);
  return id;
}

async function start() {
  const known = existsSync(URL_FILE) ? readFileSync(URL_FILE, 'utf8').trim() : '';
  if (
    known &&
    (await fetch(`${known}status`, { signal: AbortSignal.timeout(3000) }).then(
      (r) => r.ok,
      () => false,
    ))
  ) {
    return console.log(`WDA already running at ${known}`);
  }
  const products = join(TOOLS, 'wda-build/Build/Products');
  const xctestrun =
    existsSync(products) && readdirSync(products).find((f) => f.endsWith('.xctestrun'));
  if (!xctestrun) die('WDA not built; see CLAUDE.md "Driving the iPhone"');
  const running = Bun.spawnSync(['pgrep', '-f', 'xcodebuild test-without-building']).exitCode === 0;
  if (!running) {
    writeFileSync(LOG, '');
    const child = spawn(
      'xcodebuild',
      [
        'test-without-building',
        '-xctestrun',
        join(products, xctestrun as string),
        '-destination',
        `id=${UDID}`,
      ],
      {
        detached: true,
        stdio: ['ignore', openSync(LOG, 'a'), openSync(LOG, 'a')],
      },
    );
    child.unref();
  }
  for (let i = 0; i < 180; i++) {
    const log = readFileSync(LOG, 'utf8');
    const url = /ServerURLHere->(\S+?)<-ServerURLHere/.exec(log)?.[1];
    if (url) {
      writeFileSync(URL_FILE, url);
      return console.log(`WDA running at ${url}`);
    }
    if (/device is locked|Unlock .* to Continue/.test(log) && i % 10 === 0)
      console.log('waiting: unlock the iPhone');
    if (/\*\* TEST EXECUTE FAILED \*\*|Testing failed/.test(log))
      die(`WDA failed to start, see ${LOG}`);
    await sleep(1000);
  }
  die(`timed out waiting for WDA, see ${LOG}`);
}

type Node = {
  type: string;
  name?: string;
  label?: string;
  value?: string;
  rect: { x: number; y: number; width: number; height: number };
  isVisible?: string | boolean;
  children?: Node[];
};

async function tree(filter?: string) {
  const { value } = await wda('GET', '/source?format=json');
  const lines: string[] = [];
  const walk = (n: Node, depth: number) => {
    const visible = n.isVisible === undefined || n.isVisible === true || n.isVisible === '1';
    const text = [n.name, n.label, n.value]
      .filter((s, i, a) => s && a.indexOf(s) === i)
      .join(' | ');
    if (visible && text) {
      const { x, y, width, height } = n.rect;
      lines.push(
        `${'  '.repeat(Math.min(depth, 8))}${n.type.replace('XCUIElementType', '')} "${text}" @${Math.round(x + width / 2)},${Math.round(y + height / 2)}`,
      );
    }
    n.children?.forEach((c) => walk(c, depth + 1));
  };
  walk(value, 0);
  const unique = lines.filter((l, i) => l.trim() !== lines[i - 1]?.trim());
  const out = filter ? unique.filter((l) => l.toLowerCase().includes(filter.toLowerCase())) : unique;
  console.log(out.join("\n") || "(nothing visible)");
}

async function find(sid: string, target: string): Promise<string> {
  for (const [using, value] of [
    // visible only: native tab bars keep hidden duplicates of their labels in the tree
    ['predicate string', `name == ${JSON.stringify(target)} AND visible == 1`],
    ['predicate string', `label == ${JSON.stringify(target)} AND visible == 1`],
  ]) {
    const res = await wda('POST', `/session/${sid}/elements`, { using, value });
    const el = res.value?.[0];
    if (el) return el.ELEMENT ?? el['element-6066-11e4-a52e-4f735466cecf'];
  }
  return die(`no element "${target}" (try: bun scripts/iphone.ts tree)`);
}

async function tapPoint(sid: string, x: number, y: number) {
  await wda('POST', `/session/${sid}/actions`, {
    actions: [
      {
        type: 'pointer',
        id: 'finger',
        parameters: { pointerType: 'touch' },
        actions: [
          { type: 'pointerMove', duration: 0, x, y },
          { type: 'pointerDown' },
          { type: 'pause', duration: 120 }, // RN Pressables ignore zero-length taps
          { type: 'pointerUp' },
        ],
      },
    ],
  });
}

const [cmd, ...args] = process.argv.slice(2);
switch (cmd) {
  case 'start':
    await start();
    break;
  case 'status':
    console.log(JSON.stringify((await wda('GET', '/status')).value?.state ?? 'ok'));
    break;
  case 'launch':
    await wda('POST', `/session/${await session()}/wda/apps/launch`, {
      bundleId: args[0] ?? BUNDLE,
    });
    console.log('launched');
    break;
  case 'screenshot': {
    const file = args[0] ?? join(TOOLS, 'screens', `${Date.now()}.png`);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, Buffer.from((await wda('GET', '/screenshot')).value, 'base64'));
    console.log(file); // pixels are 3x points; tap coordinates are points (see `tree`)
    break;
  }
  case 'tree':
    await tree(args[0]);
    break;
  case 'tap': {
    const sid = await session();
    if (!args[0]) die('usage: tap <testID|label|x,y>');
    const xy = /^(\d+),(\d+)$/.exec(args[0]);
    if (xy) await tapPoint(sid, Number(xy[1]), Number(xy[2]));
    else {
      const { value } = await wda(
        'GET',
        `/session/${sid}/element/${await find(sid, args[0])}/rect`,
      );
      await tapPoint(
        sid,
        Math.round(value.x + value.width / 2),
        Math.round(value.y + value.height / 2),
      );
    }
    console.log('tapped');
    break;
  }
  case 'type': {
    const sid = await session();
    const el = await find(sid, args[0] ?? die('usage: type <testID> <text>'));
    await wda('POST', `/session/${sid}/element/${el}/value`, { text: args.slice(1).join(' ') });
    console.log('typed');
    break;
  }
  case 'swipe': {
    const sid = await session();
    const paths = {
      up: [200, 650, 200, 250],
      down: [200, 250, 200, 650],
      left: [350, 450, 50, 450],
      right: [30, 450, 350, 450],
    } as const;
    const [fromX, fromY, toX, toY] =
      paths[(args[0] ?? 'up') as keyof typeof paths] ?? die('usage: swipe <up|down|left|right>');
    await wda('POST', `/session/${sid}/wda/dragfromtoforduration`, {
      fromX,
      fromY,
      toX,
      toY,
      duration: 0.3,
    });
    console.log('swiped');
    break;
  }
  case 'home':
    await wda('POST', '/wda/homescreen');
    console.log('home');
    break;
  default:
    console.log(
      'usage: bun scripts/iphone.ts start | status | launch [bundleId] | screenshot [file] | tree [text] | tap <testID|label|x,y> | type <testID> <text> | swipe <up|down|left|right> | home',
    );
}
