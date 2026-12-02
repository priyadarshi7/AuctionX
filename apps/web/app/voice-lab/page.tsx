import { notFound } from 'next/navigation';
import { VoiceLab } from './VoiceLab';

// A workbench for testing the microphone against the host's own voice
// (ADR-0054). Not part of the product: it does not exist in a production build.
export default function VoiceLabPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <VoiceLab />;
}
