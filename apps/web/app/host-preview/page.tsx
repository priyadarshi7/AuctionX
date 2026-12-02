import { notFound } from 'next/navigation';
import { HostPreview } from './HostPreview';

// A workbench for approving the host's look and voice (ADR-0049). Not part of
// the product: it does not exist in a production build.
export default function HostPreviewPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <HostPreview />;
}
