// Supabase Edge Function: remove a member from a project.
// Deploy: supabase functions deploy remove-member
// Gateway has verify_jwt = false in config.toml so we can handle CORS preflight
// and perform our own JWT validation + role checks (owner/admin) before removal.
// Call from browser with Authorization: Bearer <user JWT>.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const allowedOriginsRaw = Deno.env.get("ALLOWED_ORIGINS") ?? "";
const allowedOrigins = allowedOriginsRaw
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

function buildCorsHeaders(origin: string | null): Record<string, string> {
  const allow =
    origin && (allowedOrigins.length === 0 || allowedOrigins.includes(origin))
      ? origin
      : (allowedOrigins[0] ?? "null");
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

serve(async (req) => {
  const corsHeaders = buildCorsHeaders(req.headers.get("Origin"));
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return new Response(JSON.stringify({ error: "Missing or invalid Authorization header" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  const token = authHeader.slice(7);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !supabaseServiceKey) {
    console.error("remove-member: missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY env");
    return new Response(JSON.stringify({ error: "Server configuration error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  // Verify JWT using Supabase Auth instead of manual decoding
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser(token);

  if (userError || !user) {
    console.error("remove-member: auth.getUser failed", userError);
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const requesterId = user.id;

  let body: {
    projectId: string;
    memberUserId: string;
    memberEmail?: string;
    unassignTasks?: boolean;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const { projectId, memberUserId, memberEmail, unassignTasks = false } = body;
  if (!projectId || !memberUserId) {
    return new Response(
      JSON.stringify({ error: "Missing projectId or memberUserId" }),
      {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }

  // Fetch project with members to verify ownership/admin role and then remove member
  const { data: project, error: fetchError } = await supabase
    .from("projects")
    .select("project_id, owner_id, organization_id, workspace_id, members, stats")
    .eq("project_id", projectId)
    .maybeSingle();

  if (fetchError) {
    console.error("remove-member: fetch project error", fetchError);
    return new Response(JSON.stringify({ error: "Failed to load project" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  if (!project) {
    return new Response(JSON.stringify({ error: "Project not found" }), {
      status: 404,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const members = (project.members || []) as any[];
  const requesterMember = members.find(
    (m) => (m.userId || m.user_id) === requesterId,
  );
  const isOwner = project.owner_id === requesterId;
  const isAdmin =
    requesterMember && (requesterMember.role === "admin" || requesterMember.role === "owner");

  // The organisation's owner and every Org admin manage every project's people,
  // also when they are not on the project's own list (261_admin_powers.sql).
  let isOrgAdmin = false;
  if (!isOwner && !isAdmin && project.organization_id) {
    const { data: org } = await supabase
      .from("organizations")
      .select("owner_id, members")
      .eq("organization_id", project.organization_id)
      .maybeSingle();
    const orgMembers = (org?.members || []) as any[];
    isOrgAdmin = org?.owner_id === requesterId || orgMembers.some(
      (m) => (m.userId || m.user_id) === requesterId && (m.role === "admin" || m.role === "owner"),
    );
  }

  // An Org admin opens their own workspace, the ones they made and the ones the owner gave
  // them (267, 272): a project of any other workspace is not theirs, whatever they are on
  // that project. The organisation's owner is never fenced.
  if (project.organization_id) {
    const { data: orgRow } = await supabase
      .from("organizations")
      .select("owner_id, members")
      .eq("organization_id", project.organization_id)
      .maybeSingle();
    const orgAdmin = orgRow && orgRow.owner_id !== requesterId && ((orgRow.members || []) as any[]).some(
      (m) => (m.userId || m.user_id) === requesterId && m.role === "admin",
    );
    if (orgAdmin) {
      const { data: placed, error: placedError } = await supabase
        .from("hr_person_workspaces")
        .select("workspace_id")
        .eq("organization_id", project.organization_id)
        .eq("user_id", requesterId)
        .maybeSingle();
      const tableMissing = placedError && (placedError.code === "42P01" || placedError.code === "PGRST205");
      const home = !placedError && placed?.workspace_id ? String(placed.workspace_id) : null;
      const { data: given, error: givenError } = await supabase
        .from("org_admin_workspaces")
        .select("workspace_id")
        .eq("organization_id", project.organization_id)
        .eq("user_id", requesterId);
      const noGrants = givenError && (givenError.code === "42P01" || givenError.code === "PGRST205");
      let outside: boolean;
      if (placedError && !tableMissing) outside = true;
      else if (givenError && !noGrants) outside = true;
      else if (noGrants) outside = Boolean(home) && home !== project.workspace_id; // older than 272: the rule of 267
      else {
        const open = new Set([...(home ? [home] : []), ...((given || []) as any[]).map((r) => String(r.workspace_id))]);
        outside = !project.workspace_id || !open.has(String(project.workspace_id));
      }
      if (outside) {
        return new Response(JSON.stringify({ error: "Project not found" }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }
  }

  if (!isOwner && !isAdmin && !isOrgAdmin) {
    return new Response(
      JSON.stringify({ error: "Only the project owner or an admin can remove members" }),
      {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }

  // Owner/admin are not allowed to remove themselves via this endpoint
  if (memberUserId === requesterId) {
    return new Response(JSON.stringify({ error: "You cannot remove yourself from the project" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  if (memberUserId === project.owner_id) {
    return new Response(JSON.stringify({ error: "The project owner cannot be removed" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const memberFromProject = members.find(
    (m) => (m.userId || m.user_id) === memberUserId,
  );
  const normalizedEmail = (memberEmail || memberFromProject?.email || "").toLowerCase().trim();
  const { data: removalSummary, error: updateError } = await supabase.rpc("remove_project_member", {
    p_project_id: projectId,
    p_member_user_id: memberUserId,
    p_member_email: normalizedEmail,
    p_unassign_tasks: unassignTasks,
  });

  if (updateError) {
    console.error("remove-member: update error", updateError);
    return new Response(JSON.stringify({ error: "Failed to remove member" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  return new Response(JSON.stringify({ ok: true, summary: removalSummary }), {
    status: 200,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});

