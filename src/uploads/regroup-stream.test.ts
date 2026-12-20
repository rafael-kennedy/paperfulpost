// verify-23, V23-4: the survey paid about a microsecond per chunk of the
// caller's framing, so an 8 MiB file sent a byte at a time cost 13 s. The
// upload is regrouped into 64 KB chunks before the fan-out.
import { describe, expect, it } from 'vitest';
import { MIN_UPLOAD_CHUNK_BYTES, regroupStream } from '@/uploads/regroup-stream';
import { surveyPDF } from '@/pdf-worker/survey-pdf';
import { cpuBudget, readCPUSeconds } from '@/test-utils/cpu-budget';
import { makeOneFontPDF } from '@/test-utils/make-font-pdf';

// 1-byte views, 64 to a pull, so the test's own stream costs as little
// per chunk as a stream can.
function byteByByte(bytes: Uint8Array): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull: (controller) => {
      for (let count = 0; count < 64 && at < bytes.length; count += 1, at += 1) controller.enqueue(bytes.subarray(at, at + 1));
      if (at >= bytes.length) controller.close();
    },
  }, { highWaterMark: 0 });
}

async function drain(stream: ReadableStream<Uint8Array>): Promise<void> {
  const reader = stream.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read());
}

describe('an upload on its way to the survey', () => {
  it('reaches it in chunks of at least 64 KB, so an 8 MiB file sent a byte at a time is surveyed quickly', async () => {
    const image = { dictionary: '/Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray', data: new Uint8Array(8 * 1024 * 1024) };
    const pdf = makeOneFontPDF('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', 'BT /F1 12 Tf 72 720 Td (Synthetic text) Tj ET', [image]);
    // The source alone costs a second or more in Node; what is timed is
    // the regrouped survey over that. The survey route's own work is
    // called directly, since the in-process Request regroups on its own.
    const sourceStarted = process.cpuUsage();
    await drain(byteByByte(pdf));
    const source = readCPUSeconds(sourceStarted);
    const sizes: number[] = [];
    const watched = regroupStream(byteByByte(pdf)).pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform: (chunk, controller) => {
        sizes.push(chunk.length);
        controller.enqueue(chunk);
      },
    }));
    const started = process.cpuUsage();
    const answer = new TextDecoder('latin1').decode(await surveyPDF(watched));
    const surveyed = readCPUSeconds(started);
    expect(answer).toContain('"verdict":"incremental"');
    expect([sizes.slice(0, -1).every((size) => size === MIN_UPLOAD_CHUNK_BYTES), sizes.reduce((sum, size) => sum + size, 0)]).toEqual([true, pdf.length]);
    // The chunk sizes above are the alarm; the time only catches the
    // regression's 13 s (V23-4). CPU time, against a budget scaled to
    // this machine (src/test-utils/cpu-budget.ts), since wall time on a
    // loaded runner went past a bound of 1 s once (verify-27, V27-4).
    expect(surveyed - source).toBeLessThan(cpuBudget(3));
  }, 30_000);
});
