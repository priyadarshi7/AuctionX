const currencyFormatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

// Every price crossing the API is integer cents (ADR-0007) — this is the
// one place that conversion to a human-readable amount happens, so it
// never gets done inconsistently in multiple components.
export function formatCents(cents: number): string {
  return currencyFormatter.format(cents / 100);
}

export function formatCategory(category: string): string {
  return category
    .split('_')
    .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
    .join(' ');
}

// "$340" is said and read better than "$340.00". For the host's sentences.
export const formatSpokenCents = (cents: number) => formatCents(cents).replace(/\.00$/, '');
