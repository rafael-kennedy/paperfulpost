// What goes to Lob and what its answers mean, over a mocked fetch. Breaks
// when a letter would print wrong (address page, perforation, return
// envelope, a link to our files), when a retry could print twice, or when
// a failure that may pass is treated as a rejection, which refunds.
import { describe, expect, it } from 'vitest';
import { createLobMailProvider, type OutboundLetter } from '@/mail/mail-contract';
import { makePlainPDF } from '@/test-utils/make-documents';

const FROM = { name: 'Synthetic Returns', line1: 'PO Box 1', city: 'Testville', state: 'KY', postal_code: '40403' } as const;

const LETTER: OutboundLetter = {
  sealing: { accountID: 'acct_synthetic', mode: 'live', subjectID: 'sr_synthetic', dataKeyWrapped: 'synthetic', keyVersion: 1 },
  bytes: makePlainPDF(2),
  to: { name: 'Test Signer With A Deliberately Long Synthetic Name', line1: '1 Synthetic Way', line2: 'Apt 2', city: 'Testville', state: 'KY', postal_code: '40403' },
  returnEnvelope: true,
};

function arrange(answer: () => Response) {
  const calls: Request[] = [];
  const provider = createLobMailProvider({
    apiKeys: { test: 'test_fake', live: 'live_fake' }, from: FROM,
    fetcher: async (request) => {
      calls.push(request);
      return answer();
    },
  });
  return { provider, calls };
}

describe('sending a letter to Lob', () => {
  it('posts the PDF as a file with the address page, the perforated cover sheet and the request ID as idempotency key', async () => {
    const { provider, calls } = arrange(() => Response.json({ id: 'ltr_synthetic' }));
    expect(await provider.sendLetter(LETTER)).toEqual({ kind: 'accepted', trackingID: 'ltr_synthetic', objectKey: null });
    const [call] = calls;
    expect([call?.method, call?.url, call?.headers.get('idempotency-key'), call?.headers.get('authorization')])
      .toEqual(['POST', 'https://api.lob.com/v1/letters', 'sr_synthetic', `Basic ${btoa('live_fake:')}`]);
    const form = (await call?.formData()) ?? new FormData();
    const file = form.get('file');
    expect(file instanceof Blob && file.size === LETTER.bytes.length).toBe(true);
    form.delete('file');
    expect(Object.fromEntries(form)).toEqual({
      'to[name]': 'Test Signer With A Deliberately Long', 'to[company]': 'Synthetic Name',
      'to[address_line1]': '1 Synthetic Way', 'to[address_line2]': 'Apt 2', 'to[address_city]': 'Testville', 'to[address_state]': 'KY', 'to[address_zip]': '40403',
      'from[name]': 'Synthetic Returns', 'from[address_line1]': 'PO Box 1', 'from[address_city]': 'Testville', 'from[address_state]': 'KY', 'from[address_zip]': '40403',
      address_placement: 'insert_blank_page', color: 'false', double_sided: 'false', mail_type: 'usps_first_class', use_type: 'operational',
      'metadata[request_id]': 'sr_synthetic', return_envelope: 'true', perforated_page: '1',
    });
  });

  it('asks for no return envelope or perforation on a plain letter', async () => {
    const { provider, calls } = arrange(() => Response.json({ id: 'ltr_synthetic' }));
    await provider.sendLetter({ ...LETTER, returnEnvelope: false });
    const form = await calls[0]?.formData();
    expect([form?.has('return_envelope'), form?.has('perforated_page')]).toEqual([false, false]);
  });

  it('separates a definitive rejection and a refused key from failures to retry', async () => {
    const answers = async (status: number) => arrange(() => Response.json({}, { status })).provider.sendLetter(LETTER);
    expect(await answers(422)).toEqual({ kind: 'rejected', httpStatus: 422 });
    expect(await answers(401)).toEqual({ kind: 'credentials_refused', httpStatus: 401 });
    for (const status of [408, 409, 429, 500, 503]) await expect(answers(status)).rejects.toThrow('ERR_INTERNAL');
    const timedOut = arrange(() => {
      throw new DOMException('timed out', 'TimeoutError');
    });
    await expect(timedOut.provider.sendLetter(LETTER)).rejects.toThrow('ERR_INTERNAL');
  });

  it('finds the letter of a request by metadata, and never reads a failed lookup as none', async () => {
    const found = arrange(() => Response.json({ data: [{ id: 'ltr_canceled', deleted: true }, { id: 'ltr_kept' }] }));
    expect(await found.provider.findLetter({ requestID: 'sr_synthetic', mode: 'live' })).toEqual({ kind: 'found', trackingID: 'ltr_kept' });
    expect(new URL(found.calls[0]?.url ?? '').searchParams.get('metadata[request_id]')).toBe('sr_synthetic');
    const none = arrange(() => Response.json({ data: [] }));
    expect(await none.provider.findLetter({ requestID: 'sr_synthetic', mode: 'live' })).toEqual({ kind: 'none' });
    const failed = arrange(() => Response.json({}, { status: 422 }));
    await expect(failed.provider.findLetter({ requestID: 'sr_synthetic', mode: 'live' })).rejects.toThrow('ERR_INTERNAL');
  });
});
