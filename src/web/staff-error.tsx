// A failed staff call, named by its error code; nothing when there is none.
import { readCopy } from '@/copy/copy-shared';
import { Notice } from '@/ui/notice';

export function StaffError({ code }: { readonly code: string | null }) {
  return code === null ? null : <Notice tone="danger">{readCopy('COPY_INTAKE_ERROR', { code })}</Notice>;
}
