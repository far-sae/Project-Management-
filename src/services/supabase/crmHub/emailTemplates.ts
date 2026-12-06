// The CRM's email templates (crm_email_templates, migration 239): one list per
// workspace, apart from the Email area's campaign templates.
import { supabase } from '../config';
import type { EmailTemplateKind } from '@/lib/crmEmailTemplates';

export interface CrmEmailTemplate {
  id: string;
  organizationId: string;
  workspaceId: string;
  kind: EmailTemplateKind;
  name: string;
  subject: string;
  body: string;
  updatedAt: Date;
}

interface TemplateRow {
  id: string;
  organization_id: string;
  workspace_id: string;
  kind: EmailTemplateKind;
  name: string;
  subject: string | null;
  body: string | null;
  updated_at: string;
}

const mapTemplate = (r: TemplateRow): CrmEmailTemplate => ({
  id: r.id,
  organizationId: r.organization_id,
  workspaceId: r.workspace_id,
  kind: r.kind,
  name: r.name,
  subject: r.subject ?? '',
  body: r.body ?? '',
  updatedAt: new Date(r.updated_at),
});

/** The workspace's templates, by name; only one kind when given. */
export async function listEmailTemplates(workspaceId: string, kind?: EmailTemplateKind): Promise<CrmEmailTemplate[]> {
  let q = supabase.from('crm_email_templates').select('*').eq('workspace_id', workspaceId);
  if (kind) q = q.eq('kind', kind);
  const { data, error } = await q.order('name', { ascending: true });
  if (error) throw error;
  return ((data ?? []) as TemplateRow[]).map(mapTemplate);
}

export interface TemplateInput {
  name: string;
  subject: string;
  body: string;
}

/** A new template in the workspace, written by the signed-in person. The organisation is the workspace's own. */
export async function createEmailTemplate(
  scope: { workspaceId: string; kind: EmailTemplateKind },
  input: TemplateInput,
): Promise<CrmEmailTemplate> {
  const [{ data: auth }, ws] = await Promise.all([
    supabase.auth.getUser(),
    supabase.from('workspaces').select('organization_id').eq('workspace_id', scope.workspaceId).maybeSingle(),
  ]);
  if (ws.error) throw ws.error;
  const organizationId = (ws.data as { organization_id?: string } | null)?.organization_id;
  const userId = auth.user?.id;
  if (!organizationId || !userId) throw new Error('The template could not be saved. Please try again.');
  const { data, error } = await supabase
    .from('crm_email_templates')
    .insert({
      organization_id: organizationId,
      workspace_id: scope.workspaceId,
      kind: scope.kind,
      created_by: userId,
      name: input.name.trim().slice(0, 120),
      subject: input.subject.slice(0, 200),
      body: input.body.slice(0, 20000),
    })
    .select('*')
    .single();
  if (error) throw error;
  return mapTemplate(data as TemplateRow);
}

export async function updateEmailTemplate(id: string, input: TemplateInput): Promise<CrmEmailTemplate> {
  const { data, error } = await supabase
    .from('crm_email_templates')
    .update({
      name: input.name.trim().slice(0, 120),
      subject: input.subject.slice(0, 200),
      body: input.body.slice(0, 20000),
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;
  return mapTemplate(data as TemplateRow);
}

export async function deleteEmailTemplate(id: string): Promise<void> {
  const { error } = await supabase.from('crm_email_templates').delete().eq('id', id);
  if (error) throw error;
}
