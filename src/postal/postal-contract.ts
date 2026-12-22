// The Intelligent Mail barcode on a live cover sheet: whether we can print
// one and which digits and bars it gets.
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
