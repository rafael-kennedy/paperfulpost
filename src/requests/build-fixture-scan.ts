// The test helper's synthetic scan (plan 0002, unit 4, R1-19): a one-page
// PDF that says it is a test-mode fixture, so a completed test request's
// result names a real file_ like a live one will. Written byte by byte,
// because the API Worker loads no PDF library (the pdf Worker alone does).
import { computeSHA256Hex } from '@/crypto/crypto-contract';
import type { PreparedPDF } from '@/files/files-contract';

const CONTENT = 'BT /F1 18 Tf 72 720 Td (paperfulpost test mode: synthetic scan fixture) Tj ET';

const OBJECTS = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  `<< /Length ${String(CONTENT.length)} >>\nstream\n${CONTENT}\nendstream`,
];

export async function buildFixtureScan(): Promise<PreparedPDF> {
  let text = '%PDF-1.4\n';
  const offsets: number[] = [];
  OBJECTS.forEach((body, index) => {
    offsets.push(text.length);
    text += `${String(index + 1)} 0 obj\n${body}\nendobj\n`;
  });
  const xref = text.length;
  text += `xref\n0 ${String(OBJECTS.length + 1)}\n0000000000 65535 f \n`;
  for (const offset of offsets) text += `${String(offset).padStart(10, '0')} 00000 n \n`;
  text += `trailer\n<< /Size ${String(OBJECTS.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  const bytes = new TextEncoder().encode(text);
  return { bytes, inspected: { pageCount: 1, sha256: await computeSHA256Hex(bytes), byteSize: bytes.length } };
}
