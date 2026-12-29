// The Intelligent Mail barcode on a live cover sheet (whether we can print
// one and which digits and bars it gets) and IV-MTR, USPS's record of
// where a piece carrying it was seen. Only barcode digits are sent to USPS.
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';
import { encodeImb } from '@/postal/encode-imb';

const imbSettingsSchema = z.object({
  mailerID: z.string().regex(/^(?:\d{6}|\d{9})$/u),
  // The USPS Service Type Identifier for our mail class and services.
  serviceTypeID: z.string().regex(/^\d{3}$/u),
  // The return address's ZIP, ZIP+4 or delivery point; empty leaves it out.
  routingCode: z.string().regex(/^(?:\d{5}(?:\d{4}(?:\d{2})?)?)?$/u),
});
export type ImbSettings = z.infer<typeof imbSettingsSchema>;

type RawImbSettings = { readonly mailerID: unknown; readonly serviceTypeID: unknown; readonly routingCode: unknown };

// Null until USPS has given us a Mailer ID; a value that is set but wrong
// fails closed, since it would print barcodes that never scan.
export function readImbSettings(raw: RawImbSettings): ImbSettings | null {
  if (raw.mailerID === undefined || raw.mailerID === '') return null;
  const parsed = imbSettingsSchema.safeParse({ ...raw, routingCode: raw.routingCode ?? '' });
  if (!parsed.success) throw createAppError('ERR_CONFIG_INVALID', parsed.error);
  return parsed.data;
}

// The default barcode ID: no presort information.
const BARCODE_ID = '00';
const TRACKING_DIGITS = 20;

export type ReturnBarcode = {
  // The tracking code and routing code, as IV-MTR names the piece.
  readonly digits: string;
  readonly bars: string;
};

export function buildReturnBarcode(settings: ImbSettings, serial: number): ReturnBarcode {
  const head = `${BARCODE_ID}${settings.serviceTypeID}${settings.mailerID}`;
  const serialDigits = TRACKING_DIGITS - head.length;
  const trackingCode = `${head}${String(serial % 10 ** serialDigits).padStart(serialDigits, '0')}`;
  const { routingCode } = settings;
  return { digits: `${trackingCode}${routingCode}`, bars: encodeImb({ trackingCode, routingCode }) };
}

const serialSchema = z.object({ serial: z.coerce.number().int().min(1) });

export async function takeImbSerial(tx: AppTransaction): Promise<number> {
  const [row] = await queryRows(tx, sql`select imb_serial_take() as serial`);
  return serialSchema.parse(row).serial;
}

const credentialsSchema = z.object({ username: z.string().min(1), password: z.string().min(1) });
export type IVMTRCredentials = z.infer<typeof credentialsSchema>;

// IV_MTR_CREDENTIALS, the USPS business gateway login as JSON. Null when
// unset.
export function readIVMTRCredentials(raw: unknown): IVMTRCredentials | null {
  if (raw === undefined || raw === '') return null;
  try {
    return credentialsSchema.parse(JSON.parse(z.string().parse(raw)));
  } catch {
    // No cause: a parse error quotes the text, which holds the password.
    throw createAppError('ERR_CONFIG_INVALID');
  }
}

export type PostalScan = {
  readonly occurredAt: Date;
  readonly facilityZIP: string | null;
  readonly operation: string;
  readonly kind: 'physical' | 'logical';
};

export type IVMTRClient = { readonly readScans: (digits: string) => Promise<PostalScan[]> };

// URLs, client ID and field names: IV-MTR API Developer Toolkit.
const AUTHENTICATE_URL = 'https://services.usps.com/oauth/authenticate';
const PIECE_URL = 'https://iv.usps.com/ivws_api/informedvisapi/api/mt/get/piece/imb/';
const CLIENT_ID = '687b8a36-db61-42f7-83f7-11c79bf7785e';

const tokenSchema = z.object({ access_token: z.string().min(1) });
const scanSchema = z.object({
  scan_date_time: z.string().regex(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/u),
  scan_event_code: z.coerce.string().min(1).max(16),
  scan_facility_zip: z.coerce.string().max(16).nullish(),
  handling_event_type: z.string().nullish(),
});
const pieceSchema = z.object({ data: z.object({ scans: z.array(scanSchema).max(1000).nullish() }).nullish() });

// "Assumed" and "Logical" events are not reads of the piece.
const PHYSICAL_EVENT_TYPES: ReadonlySet<string> = new Set(['A', 'Actual']);

function toPostalScan(scan: z.infer<typeof scanSchema>): PostalScan {
  const facilityZIP = scan.scan_facility_zip ?? '';
  return {
    occurredAt: new Date(`${scan.scan_date_time.replace(' ', 'T')}Z`),
    facilityZIP: facilityZIP === '' ? null : facilityZIP,
    operation: scan.scan_event_code,
    kind: PHYSICAL_EVENT_TYPES.has(scan.handling_event_type ?? '') ? 'physical' : 'logical',
  };
}

type Fetcher = (request: Request) => Promise<Response>;

async function readAnswer<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  if (!response.ok) throw createAppError('ERR_INTERNAL');
  return schema.parse(await response.json());
}

// Signs in once, on first use. A refused sign-in is kept too, so one pull
// never tries a bad password twice and locks the USPS account.
export function createIVMTRClient(credentials: IVMTRCredentials, fetcher: Fetcher): IVMTRClient {
  let token: Promise<string> | null = null;
  const signIn = async (): Promise<string> => {
    const body = { ...credentials, grant_type: 'authorization', response_type: 'token', scope: 'user.info.ereg,iv1.apis', client_id: CLIENT_ID };
    const response = await fetcher(new Request(AUTHENTICATE_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    return (await readAnswer(response, tokenSchema)).access_token;
  };
  return {
    readScans: async (digits) => {
      token ??= signIn();
      const response = await fetcher(new Request(`${PIECE_URL}${encodeURIComponent(digits)}`, { headers: { authorization: `Bearer ${await token}` } }));
      // A piece USPS has not seen yet.
      if (response.status === 404) return [];
      return ((await readAnswer(response, pieceSchema)).data?.scans ?? []).map(toPostalScan);
    },
  };
}
