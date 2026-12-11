/**
 * The reply-label store in memory, for tests. It keeps the rules of the
 * database (migration 276): one label for a reply, the AI's label never
 * replaces one that is there, a person's label always does.
 */
import type { NewReplyLabel, ReplyLabelStore, ReplyToLabel, StoredReplyLabel } from "../../../../api/_automation/replyLabels";
import type { ReplySource } from "../../../../api/_automation/shared/replyLabels";

export type FakeReplyLabelStore = ReplyLabelStore & {
  /** False: as a database where migration 276 has not been run. */
  setReady(value: boolean): void;
  seedReply(reply: Partial<ReplyToLabel> & { id: string }): ReplyToLabel;
  labels(): StoredReplyLabel[];
  /** Every address put on a do-not-email list, with its organisation. */
  suppressed: Array<{ organizationId: string; address: string }>;
  /** Makes the next write to the do-not-email list fail. */
  failSuppress(value: boolean): void;
};

const key = (source: ReplySource, id: string): string => `${source}:${id}`;

export function fakeReplyLabelStore(defaults: { organizationId: string; workspaceId: string }): FakeReplyLabelStore {
  let ready = true;
  let suppressFails = false;
  const replies = new Map<string, ReplyToLabel>();
  const labels = new Map<string, StoredReplyLabel>();
  const settings = new Map<string, { organizationId: string; enabled: boolean; enabledAt: string | null }>();
  const suppressed: Array<{ organizationId: string; address: string }> = [];

  const stored = (l: NewReplyLabel, kept?: StoredReplyLabel): StoredReplyLabel => ({
    source: l.reply.source,
    replyId: l.reply.id,
    label: l.label,
    setBy: l.setBy,
    quote: l.quote,
    suppressedAt: kept?.suppressedAt ?? null,
    labelledAt: l.at,
    replyAt: l.reply.at,
    contactId: l.reply.contactId,
    organizationId: l.reply.organizationId,
    workspaceId: l.reply.workspaceId,
    address: l.reply.address,
  });

  return {
    suppressed,
    setReady(value) { ready = value; },
    failSuppress(value) { suppressFails = value; },
    seedReply(r) {
      const reply: ReplyToLabel = {
        source: "campaign", organizationId: defaults.organizationId, workspaceId: defaults.workspaceId, contactId: null,
        address: "elena@harbour.example", subject: "Re: Your website", body: "Thanks.", at: "2026-11-18T09:00:00.000Z", ...r,
      };
      replies.set(key(reply.source, reply.id), reply);
      return reply;
    },
    labels: () => [...labels.values()],

    async ready() { return ready; },
    async settings(workspaceId) {
      const s = settings.get(workspaceId);
      return { enabled: s?.enabled ?? false, enabledAt: s?.enabledAt ?? null };
    },
    async saveSettings(s) {
      const before = settings.get(s.workspaceId);
      settings.set(s.workspaceId, { organizationId: s.organizationId, enabled: s.enabled, enabledAt: s.enabled ? (before?.enabled ? before.enabledAt : s.at) : null });
    },
    async switchedOn() {
      return [...settings.entries()].filter(([, s]) => s.enabled && s.enabledAt).map(([workspaceId, s]) => ({ workspaceId, organizationId: s.organizationId, enabledAt: s.enabledAt as string }));
    },
    async waiting(workspaceId, since, limit) {
      return [...replies.values()]
        .filter((r) => r.workspaceId === workspaceId && r.at >= since && r.body.trim() !== "" && !labels.has(key(r.source, r.id)))
        .sort((a, b) => a.at.localeCompare(b.at))
        .slice(0, limit);
    },
    async reply(source, id) { return replies.get(key(source, id)) ?? null; },
    async label(source, id) { return labels.get(key(source, id)) ?? null; },
    async addLabel(l) {
      const k = key(l.reply.source, l.reply.id);
      const had = labels.get(k);
      if (had) return had;
      const row = stored(l);
      labels.set(k, row);
      return row;
    },
    async setLabel(l) {
      const k = key(l.reply.source, l.reply.id);
      const row = stored(l, labels.get(k));
      labels.set(k, row);
      return row;
    },
    async suppress(organizationId, address) {
      if (suppressFails) throw new Error("the list could not be written");
      if (!suppressed.some((s) => s.organizationId === organizationId && s.address === address)) suppressed.push({ organizationId, address });
      return true;
    },
    async markSuppressed(source, id, at) {
      const row = labels.get(key(source, id));
      if (row) labels.set(key(source, id), { ...row, suppressedAt: at });
    },
  };
}
