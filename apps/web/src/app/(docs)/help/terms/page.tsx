import type { Metadata } from 'next';
import { requirePageUser } from '@/lib/session';
import { DocWindow } from '@/components/doc-window';
import { TermsDocument } from '@/server/content/legal/terms';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '使用条款 · LexiNote' };

export default async function HelpTermsPage() {
  await requirePageUser();

  return (
    <DocWindow title="使用条款">
      <div className="docwin__doc">
        <TermsDocument titleAs="h1" />
      </div>
    </DocWindow>
  );
}