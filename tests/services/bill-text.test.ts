/**
 * @fileoverview Document retrieval policy at the HTTP boundary.
 * @module tests/services/bill-text.test
 */
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readBillText } from '@/services/openstates/bill-text.js';

const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const link = { url: 'https://8.8.8.8/act' };

beforeEach(() => {
  vi.stubGlobal('fetch', request.mockReset());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('refuses unlisted schemes, private addresses and embedded credentials without fetching', async () => {
  const links = [
    'file:///etc/hosts',
    'https://localhost/act',
    'http://[::1]/doc',
    'http://169.254.169.254/',
    'https://10.0.0.2/',
    'https://user:password@8.8.8.8/page',
    'https://8.8.8.8/?api_key=secret',
  ].map((url) => ({ url }));
  const result = await readBillText(links, 0, 50, createMockContext());
  expect(result).toMatchObject({ reason: 'document_unavailable' });
  expect(JSON.stringify(result)).not.toContain('secret');
  expect(request).not.toHaveBeenCalled();
});

it('rechecks each redirect and stops before a private hop', async () => {
  request.mockResolvedValueOnce(Response.redirect('https://1.1.1.1/act', 307));
  request.mockResolvedValueOnce(Response.redirect('http://127.0.0.1/act', 302));
  const result = await readBillText([link], 0, 50, createMockContext());
  expect(result).toMatchObject({ reason: 'document_unavailable' });
  expect(request).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(result)).not.toContain('127.0.0.1');
});

it('bounds redirects across origins', async () => {
  request.mockImplementation(async () => Response.redirect('https://1.1.1.1/act', 302));
  const result = await readBillText([link], 0, 50, createMockContext());
  expect(result).toMatchObject({ reason: 'document_unavailable' });
  expect(request).toHaveBeenCalledTimes(21);
});

it('bounds streamed bytes without relying on Content-Length', async () => {
  const chunk = new Uint8Array(1024 * 1024);
  const cancel = vi.fn();
  request.mockResolvedValueOnce(
    new Response(
      new ReadableStream({
        pull(controller) {
          controller.enqueue(chunk);
        },
        cancel,
      }),
    ),
  );
  const result = await readBillText([link], 0, 50, createMockContext());
  expect(result).toMatchObject({ reason: 'document_too_large' });
  expect(cancel).toHaveBeenCalled();
});

/** Markup from bills on azleg.gov, legislature.mi.gov and lawfilesext.leg.wa.gov, which strike with CSS. */
it.each([
  [
    'an unquoted class with a rule in the page',
    '<style>\nspan.O\r\n\t{mso-style-name:O;\r\n\tcolor:red;\r\n\ttext-decoration:line-through;}\nspan.UP\r\n\t{color:blue;\r\n\ttext-transform:uppercase;}</style><p>the value of the vehicle is <span class=O>sixty</span><span class=UP> forty</span> percent</p>',
    'the value of the vehicle is ~~sixty~~ forty percent',
  ],
  [
    'nested formatting inside a struck class',
    '<style><!-- span.FormattedStrike {font-family:"Courier New"; text-decoration:line-through;} --></style><p>which fee <span class=FormattedStrike><span style="color:black">shall </span></span><span class=FormattedNew>must </span>be paid</p>',
    'which fee ~~shall ~~must be paid',
  ],
  [
    'an inline style',
    '<p>transfer ((<span style="text-decoration:line-through;">those</span>))<span style="text-decoration:underline;">an equal amount</span></p>',
    'transfer ((~~those~~))an equal amount',
  ],
  [
    'text-decoration-line, a selector list and mixed case',
    '<style>.gone, td.old { TEXT-DECORATION-LINE: Underline Line-Through }</style><p>a <b class="x gone">b</b> <span style="Text-Decoration : LINE-THROUGH red">c</span></p>',
    'a ~~b~~ ~~c~~',
  ],
  [
    'one marker pair when a strike tag also has a struck class',
    '<style>.Remove{text-decoration:line-through}</style><p>at <s class="Remove">least</s> <s><span class="Remove">most</span></s></p>',
    'at ~~least~~ ~~most~~',
  ],
  [
    'no marker for other classes, other elements or a rule in a comment',
    '<style>/* .plain{text-decoration:line-through} */ td.O{text-decoration:line-through} .plain{text-decoration:none}</style><p><span class="plain O">kept</span></p>',
    'kept',
  ],
])('marks deletions made by %s', async (_name, body, expected) => {
  request.mockResolvedValueOnce(
    new Response(`<html><head></head><body>${body}</body></html>`, {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    }),
  );
  const result = await readBillText([link], 0, 500, createMockContext());
  expect(result).toMatchObject({ format: 'html', text: expected });
});

it('propagates cancellation without trying the next document link', async () => {
  const controller = new AbortController();
  request.mockImplementationOnce(async () => {
    controller.abort();
    return new Response(null, { status: 403 });
  });
  await expect(
    readBillText([link, link], 0, 50, createMockContext({ signal: controller.signal })),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(request).toHaveBeenCalledTimes(1);
});
