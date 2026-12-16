// Upload caps other features and the docs need. 10 MB is the working cap
// until Rafael answers the size card (plan 0002, Deviations); api.md's
// 20 MB returns only after unit 3 measures a deployed Worker.
export const MAX_PDF_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_PAGES = 30;
// A returned scan at intake (unit 5p, Intake sequence step 1): at most
// 20 MB in all and 50 pages or photos.
export const MAX_SCAN_BYTES = 20 * 1024 * 1024;
export const MAX_SCAN_PAGES = 50;
