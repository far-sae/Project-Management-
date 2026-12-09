import React from 'react';
import {
  Facebook, Github, Globe, Instagram, Linkedin, Mail, MessageCircle, Music2, Phone, Send, Twitter, Youtube,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { readSmartValue, type SmartKind } from '@/lib/smartField';

export const SMART_ICON: Record<SmartKind, LucideIcon> = {
  linkedin: Linkedin, instagram: Instagram, facebook: Facebook, x: Twitter, tiktok: Music2, youtube: Youtube,
  github: Github, telegram: Send, whatsapp: MessageCircle, website: Globe, email: Mail, phone: Phone,
};

/**
 * The value of a custom field on a page. A link, a social media page, an
 * email address or a phone number is shown as something to press, with its
 * sign in front; anything else is shown as it was written.
 *
 * A page that can write an email or ring from the app itself hands in
 * `onEmail` / `onPhone`: the address or number is then given to the page
 * instead of to the device's own mail or phone program.
 */
export const SmartFieldValue: React.FC<{
  name: string;
  value: string;
  className?: string;
  onEmail?: (address: string) => void;
  onPhone?: (number: string) => void;
}> = ({ name, value, className, onEmail, onPhone }) => {
  const read = readSmartValue(value, name);
  if (!read) return <span className={cn('min-w-0 break-words', className)}>{value}</span>;
  const Icon = SMART_ICON[read.kind];
  const look = cn('inline-flex min-w-0 max-w-full items-center gap-1.5 text-primary hover:underline', className);
  const inside = (
    <>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 truncate">{read.text}</span>
    </>
  );
  const inApp = read.kind === 'email' ? onEmail : read.kind === 'phone' ? onPhone : undefined;
  if (inApp) {
    return (
      <button
        type="button"
        onClick={() => inApp(read.text)}
        aria-label={`${read.label}: ${read.text}`}
        title={read.kind === 'email' ? 'Write an email to this address' : 'Ring this number'}
        className={cn(look, 'rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}
      >
        {inside}
      </button>
    );
  }
  const web = /^https?:/.test(read.href);
  return (
    <a
      href={read.href}
      {...(web ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      aria-label={`${read.label}: ${read.text}`}
      title={value}
      className={look}
    >
      {inside}
    </a>
  );
};

export default SmartFieldValue;
