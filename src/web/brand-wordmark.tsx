// The logo's wordmark: navy script and green pill on screen, black only in
// print.
import { readCopy } from '@/copy/copy-shared';
import wordmarkURL from '@/web/wordmark.png';
import blackWordmarkURL from '@/web/wordmark-black.png';

export function BrandWordmark() {
  return (
    <>
      <img src={wordmarkURL} alt={readCopy('COPY_DASH_BRAND_NAME')} width={720} height={177} className="h-auto w-48 print:hidden" />
      <img src={blackWordmarkURL} alt={readCopy('COPY_DASH_BRAND_NAME')} width={720} height={177} className="hidden h-auto w-48 print:block" />
    </>
  );
}
