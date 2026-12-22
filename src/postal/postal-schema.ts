import { pgSequence } from 'drizzle-orm/pg-core';

// Serial numbers for Intelligent Mail barcodes. USPS asks that one not
// repeat within 45 days.
export const imbSerialSequence = pgSequence('imb_serial');
