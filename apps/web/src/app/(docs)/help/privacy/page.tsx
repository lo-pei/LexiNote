import type { Metadata } from 'next';
import { requirePageUser } from '@/lib/session';
import { DocWindow } from '@/components/doc-window';
import { PrivacyDocument } from '@/server/content/legal/privacy';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '隐私政策 · LexiNote' };

export default async function HelpPrivacyPage() {
  await requirePageUser();

  return (
    <DocWindow title="隐私政策">
      <div className="docwin__doc">
        <PrivacyDocument titleAs="h1" />
      </div>
    </DocWindow>
  );
}