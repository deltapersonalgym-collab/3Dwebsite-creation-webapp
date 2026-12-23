import { describe, expect, it } from 'vitest';
import { buildTestGlb } from '../../../test/glb';
import { PNG_1x1 } from '../../../test/factories';
import { validateSubmission } from '../forms/definition';
import type { PublishedForm } from '../db/schema';
import { inspectGlb } from '@/lib/files/glb';
import { detectMedia, isPlainSvg, isUnsafeSvg } from '@/lib/files/media';
import { FileRefused } from '@/lib/files/refused';

const svg = (inner: string, attrs = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"${attrs}>${inner}</svg>`;
const kindOf = (text: string) => detectMedia(Buffer.from(text))?.contentType ?? null;

describe('type of an uploaded file', () => {
  it.each([
    ['PNG', PNG_1x1.subarray(0, 12)],
    ['PNG', PNG_1x1.subarray(0, 23)],
    ['GIF', Buffer.from('GIF89a')],
    ['GIF', Buffer.from('GIF8')],
  ])('a %s that ends inside its header is no image (and no server error)', (_, bytes) => {
    expect(detectMedia(bytes)).toBeNull();
  });

  it('reads the start of an SVG in linear time', () => {
    const t = performance.now();
    // 204 bytes of this kept the server busy for 23 seconds before
    expect(kindOf(`${'<!---->'.repeat(29)}x`)).toBeNull();
    expect(kindOf(`${'<!-- a -->\n'.repeat(180)}x`)).toBeNull();
    expect(kindOf(`<?xml ${'>'.repeat(2000)}`)).toBeNull();
    expect(performance.now() - t).toBeLessThan(200);
  });

  it('accepts the usual ways an SVG starts', () => {
    for (const start of [
      '',
      '\uFEFF',
      '<?xml version="1.0" encoding="UTF-8"?>\n',
      '<?xml version="1.0"?>\n<!-- Generator: Adobe Illustrator -->\n<!-- b -->\n',
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n',
    ])
      expect(kindOf(start + svg('<circle r="1"/>')), start).toBe('image/svg+xml');
    for (const start of ['<html>', '<!-- never closed ', 'text ', '<!DOCTYPE html>'])
      expect(kindOf(start + svg('')), start).toBeNull();
  });
});

describe('SVG with active content', () => {
  it.each([
    '<script>alert(1)</script>',
    '<x:script xmlns:x="http://www.w3.org/2000/svg">alert(1)</x:script>',
    '<SCRIPT href="https://evil.example/a.js"/>',
    '<g onclick="alert(1)"/>',
    '<g id="a"onclick="alert(1)"/>',
    '<g/onclick="alert(1)"/>',
    '<set attributeName="onmouseover" to="alert(1)"/>',
    '<animate attributeName=xlink:href values="https://evil.example"/>',
    '<a href="javascript:alert(1)">x</a>',
    '<a href="java&#115;cript:alert(1)">x</a>',
    '<a href="java&#x73;cript&#58;alert(1)">x</a>',
    '<a href="java&#10;script:alert(1)">x</a>',
    '<a href="java\nscript:alert(1)">x</a>',
    '<use href="data:image/svg+xml;base64,PHN2Zz4="/>',
    '<a href="data:text/html,x">x</a>',
    '<foreignObject><p>x</p></foreignObject>',
    '<scr\u001b(Bipt>alert(1)</scr\u001b(Bipt>',
  ])('%s is refused', (inner) => {
    expect(isUnsafeSvg(svg(inner))).toBe(true);
    expect(kindOf(svg(inner))).toBeNull();
  });

  it('is looked for in linear time', () => {
    const t = performance.now();
    // One upload of a megabyte would have kept the server busy for a quarter of an hour
    for (const start of ['attributeName=', 'href=', 'xlink:href="', 'on', '<x:', 'x="&#'])
      expect(isUnsafeSvg(svg(`<g ${start}${' '.repeat(200_000)}x/>`)), start).toBe(false);
    expect(performance.now() - t).toBeLessThan(1_000);
  });

  it('refuses entities and external style sheets', () => {
    expect(kindOf(`<?xml-stylesheet type="text/xsl" href="a.xsl"?>${svg('')}`)).toBeNull();
    expect(kindOf(`<!DOCTYPE svg [<!ENTITY a "b">]>${svg('&a;')}`)).toBeNull();
  });

  it('keeps ordinary drawings, also with words that look similar', () => {
    for (const inner of [
      '<text>on = 1, javascript と onclick の説明</text>',
      '<title>description of a transcript</title>',
      '<image href="data:image/png;base64,iVBORw0KGgo="/>',
      '<a href="https://www.example.com/on">x</a>',
      '<g data-on="1" fill="url(#g)"/>',
      '<animate attributeName="opacity" values="0;1"/>',
      '<text>&#12354;&#x3042;</text>',
    ])
      expect(kindOf(svg(inner)), inner).toBe('image/svg+xml');
  });
});

describe('SVG that is drawn on the server', () => {
  it.each([
    '<path fill="url(#g)" d="M0 0h8v8z"/>',
    `<path fill="url('#g')" style="stroke: url( &quot;#h&quot; )" d="M0 0h8v8z"/>`,
    '<linearGradient id="h" xlink:href="#g"/><use href = " #a"/>',
    '<a href="https://www.example.com/"><path d="M0 0h8v8z"/></a>',
    '<a\n  xlink:href="https://www.example.com/"\n><path d="M0 0h8v8z"/></a>',
    '<title>The text of an image</title><metadata resource="http://purl.org/dc/"/>',
    '<style>@font-face { src: url("data:font/woff2;base64,d09GMg==") }</style>',
  ])('%s has all it needs', (inner) => {
    expect(isPlainSvg(svg(inner))).toBe(true);
  });

  it.each([
    '<text x="1">A</text>',
    '<svg:text\n  x="1">A</svg:text>',
    '<image href="data:image/png;base64,iVBORw0KGgo="/>',
    '<filter><feImage href="#a"/></filter>',
    '<use href="shapes.svg#a"/>',
    '<use\n  xlink:href = "https://www.example.com/shapes.svg#a"/>',
    '<path fill="url(shapes.svg#g)"/>',
    '<path style=\'fill: url( "//www.example.com/a.svg#g")\'/>',
    '<style>@import "https://www.example.com/a.css";</style>',
  ])('%s takes something from elsewhere', (inner) => {
    expect(isPlainSvg(svg(inner))).toBe(false);
  });

  it('is looked at in linear time', () => {
    const t = performance.now();
    for (const part of ['href=', 'url(', '<a ', '<x:', 'url(&quot;', 'href='.repeat(9)])
      for (const more of [' '.repeat(200_000), part.repeat(20_000)])
        isPlainSvg(svg(`<g ${part}${more}#a/>`));
    expect(performance.now() - t).toBeLessThan(1_000);
  });
});

describe('GLB with broken metadata', () => {
  /** A GLB whose JSON part is replaced */
  const glb = (json: unknown) => {
    const text = JSON.stringify(json);
    const body = Buffer.from(text.padEnd(Math.ceil(text.length / 4) * 4));
    const head = Buffer.alloc(20);
    head.writeUInt32LE(0x46546c67, 0);
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(20 + body.length, 8);
    head.writeUInt32LE(body.length, 12);
    head.writeUInt32LE(0x4e4f534a, 16);
    return Buffer.concat([head, body]);
  };
  const asset = { version: '2.0' };

  it.each([
    null,
    1,
    [],
    { asset: { version: 2 } },
    { asset, buffers: 1 },
    { asset, buffers: [null] },
    { asset, images: [{ uri: 5 }] },
    { asset, meshes: {} },
    { asset, extensionsRequired: 'KHR_draco_mesh_compression' },
    { asset, animations: 3 },
  ])('%j gives a message for the user, not a server error', (json) => {
    let err: unknown;
    try {
      inspectGlb(glb(json));
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(FileRefused);
    expect(err).toMatchObject({ status: 400 });
  });

  it('limits the names that are saved and only takes text', () => {
    const info = inspectGlb(
      glb({
        asset,
        animations: [{ name: { a: 1 } }, { name: 'x'.repeat(5_000) }, ...Array(1_000).fill({})],
        extensionsUsed: ['KHR_materials_unlit', 7, null, ...Array(1_000).fill('E')],
      }),
    );
    expect(info.animations).toHaveLength(200);
    expect(info.animations[0]).toBe('アニメーション1');
    expect(info.animations[1]).toHaveLength(200);
    expect(info.extensionsUsed.length).toBeLessThanOrEqual(200);
    expect(info.extensionsUsed.every((e) => typeof e === 'string')).toBe(true);
    expect(inspectGlb(buildTestGlb({ animation: true })).animations).toEqual(['spin']);
  });
});

describe('form values', () => {
  const form: PublishedForm = {
    pageSlug: 'contact',
    heading: 'お問い合わせ',
    purpose: 'inquiry',
    successMessage: '',
    fields: [{ name: 'email', label: 'メール', type: 'email', required: true }],
  };
  const check = (v: string) => validateSubmission(form, () => v);

  it('a very long address is refused at once', () => {
    const t = performance.now();
    // 2 seconds of computing for one request before
    expect(check(`a@${'.'.repeat(64_000)}@`).ok).toBe(false);
    expect(check(`a@${'a.'.repeat(149)}@`).ok).toBe(false);
    expect(performance.now() - t).toBeLessThan(100);
  });

  it('accepts and refuses the same addresses as before', () => {
    for (const v of ['a@b.co', 'first.last+tag@mail.example.co.jp', '日本@例え.jp'])
      expect(check(v).ok, v).toBe(true);
    for (const v of ['a', 'a@b', '@b.co', 'a@b.', 'a b@c.co', 'a@b@c.co', '<a@b.co>'])
      expect(check(v).ok, v).toBe(false);
  });
});
