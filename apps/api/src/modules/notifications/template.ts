import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export type EmailTemplateName = 'new-request' | 'low-balance' | 'topup-paid' | 'card-locked';

const cache = new Map<EmailTemplateName, string>();

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function loadTemplate(name: EmailTemplateName): string {
  const cached = cache.get(name);
  if (cached !== undefined) return cached;
  const raw = readFileSync(resolve(__dirname, 'templates', `${name}.html`), 'utf8');
  cache.set(name, raw);
  return raw;
}

/** Loads an HTML template once and replaces `{{key}}` placeholders with HTML-escaped values. */
export function renderEmailTemplate(
  name: EmailTemplateName,
  variables: Record<string, string | number>,
): string {
  const template = loadTemplate(name);
  return template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
    const raw = variables[key];
    return raw === undefined ? '' : escapeHtml(String(raw));
  });
}
