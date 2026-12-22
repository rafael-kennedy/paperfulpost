// The sandboxed renderer as the console sees it: a frame, and a promise per
// file posted to it. Only messages from that frame's window, whose origin
// is opaque, are read.
import { useEffect, useRef, type RefObject } from 'react';
import {
  drawnMessageSchema, RENDERER_MESSAGES, renderedMessageSchema, sniffScanKind, type Crop, type DrawnMessage, type DrawnPage, type PageDrawing,
  type RenderedMessage,
} from '@/intake/intake-shared';

export type Renderer = {
  readonly frame: RefObject<HTMLIFrameElement | null>;
  readonly findCrops: (files: readonly Uint8Array[]) => Promise<Crop[]>;
  // The named pages of one PDF as images; null when it cannot be drawn.
  readonly drawPages: (bytes: ArrayBuffer, pages: readonly PageDrawing[]) => Promise<DrawnPage[] | null>;
};

type RenderCall = { readonly index: number; readonly kind: string; readonly bytes: ArrayBuffer };

// Resolved once the renderer says it is listening.
function createReady(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function isReadyMessage(message: unknown): boolean {
  return typeof message === 'object' && message !== null && 'type' in message && message.type === RENDERER_MESSAGES.ready;
}

export function useRenderer(): Renderer {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const waiting = useRef(new Map<number, (message: RenderedMessage) => void>());
  const drawing = useRef(new Map<number, (message: DrawnMessage) => void>());
  const drawings = useRef(0);
  const ready = useRef(createReady());
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== 'null') return;
      if (isReadyMessage(event.data)) ready.current.resolve();
      const drawn = drawnMessageSchema.safeParse(event.data);
      if (drawn.success) {
        drawing.current.get(drawn.data.id)?.(drawn.data);
        drawing.current.delete(drawn.data.id);
        return;
      }
      const parsed = renderedMessageSchema.safeParse(event.data);
      if (!parsed.success) return;
      waiting.current.get(parsed.data.index)?.(parsed.data);
      waiting.current.delete(parsed.data.index);
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, []);
  const render = async ({ index, kind, bytes }: RenderCall) => {
    await ready.current.promise;
    return new Promise<RenderedMessage>((resolve) => {
      waiting.current.set(index, resolve);
      // The frame's origin is opaque, so it cannot be named as the target.
      frame.current?.contentWindow?.postMessage({ type: RENDERER_MESSAGES.render, index, kind, bytes }, '*', [bytes]);
    });
  };
  // Renders every file in turn and names each crop by its file and its
  // page there; the server numbers scan pages from its own page counts.
  const findCrops = async (files: readonly Uint8Array[]) => {
    const crops: Crop[] = [];
    for (const [index, bytes] of files.entries()) {
      const rendered = await render({ index, kind: sniffScanKind(bytes) ?? 'pdf', bytes: bytes.slice().buffer });
      crops.push(...rendered.crops.map((crop) => ({ ...crop, source: index })));
    }
    return crops;
  };
  const drawPages = async (bytes: ArrayBuffer, pages: readonly PageDrawing[]) => {
    await ready.current.promise;
    const id = drawings.current;
    drawings.current += 1;
    const message = await new Promise<DrawnMessage>((resolve) => {
      drawing.current.set(id, resolve);
      frame.current?.contentWindow?.postMessage({ type: RENDERER_MESSAGES.draw, id, bytes, pages }, '*', [bytes]);
    });
    return message.failed ? null : message.pages;
  };
  return { frame, findCrops, drawPages };
}
