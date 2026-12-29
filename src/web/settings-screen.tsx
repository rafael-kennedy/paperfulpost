// Settings: the business profile (with the support contact), the legal
// documents, the mode's embed origins, two-step sign-in and closing the
// account. All but the embed origins are the same in both modes.
import { readCopy } from '@/copy/copy-shared';
import { PageTitle } from '@/web/app-shell';
import { CloseSection } from '@/web/close-section';
import { EmbedOriginsSection } from '@/web/embed-origins-section';
import { LegalSection } from '@/web/legal-section';
import { MFASection } from '@/web/mfa-section';
import { PageSection } from '@/web/page-section';
import { ProfileSection } from '@/web/profile-section';
import { useMode } from '@/web/use-mode';

export function SettingsScreen() {
  const mode = useMode();
  return (
    <>
      <PageTitle>{readCopy('COPY_DASH_NAV_SETTINGS')}</PageTitle>
      <div className="flex flex-col gap-10">
        <PageSection title="COPY_DASH_PROFILE_TITLE"><ProfileSection /></PageSection>
        <PageSection title="COPY_DASH_LEGAL_TITLE"><LegalSection /></PageSection>
        <PageSection title="COPY_DASH_EMBED_TITLE"><EmbedOriginsSection mode={mode} /></PageSection>
        <PageSection title="COPY_DASH_MFA_TITLE"><MFASection /></PageSection>
        <PageSection title="COPY_DASH_CLOSE_TITLE"><CloseSection /></PageSection>
      </div>
    </>
  );
}
