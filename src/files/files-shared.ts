// Upload caps other features and the docs need. A clean PDF streams in and is stamped incrementally up to
// MAX_PDF_BYTES; one that needs the full rewrite (scripts, actions,
// attachments, a signature or a damaged cross-reference index) is
// accepted up to MAX_REWRITE_PDF_BYTES and refused above it.
export const MAX_PDF_BYTES = 100 * 1024 * 1024;
export const MAX_REWRITE_PDF_BYTES = 15 * 1024 * 1024;
export const MAX_PDF_PAGES = 30;
// A returned scan at intake (Intake sequence step 1): at most
// 20 MB in all and 50 pages or photos.
export const MAX_SCAN_BYTES = 20 * 1024 * 1024;
export const MAX_SCAN_PAGES = 50;
