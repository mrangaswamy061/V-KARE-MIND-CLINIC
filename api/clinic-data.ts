import {
  getSql,
  ensureDatabaseReady,
  jsonResponse,
  errorResponse,
  isStaffAuthorized,
} from "./_db.js";

export async function GET() {
  try {
    await ensureDatabaseReady();
    const sql = getSql();

    const [docRows, svcRows, progRows, vidRows, blogRows] = await Promise.all([
      sql`SELECT data FROM clinic_doctors ORDER BY sort_order ASC`,
      sql`SELECT data FROM clinic_services ORDER BY sort_order ASC`,
      sql`SELECT data FROM clinic_programs ORDER BY sort_order ASC`,
      sql`SELECT data FROM clinic_videos ORDER BY sort_order ASC`,
      sql`SELECT data FROM clinic_blogs ORDER BY sort_order ASC`,
    ]);

    return jsonResponse({
      ok: true,
      doctors: docRows.map((r) => r.data),
      services: svcRows.map((r) => r.data),
      programs: progRows.map((r) => r.data),
      videos: vidRows.map((r) => r.data),
      blogs: blogRows.map((r) => r.data),
    });
  } catch (err) {
    console.error("GET /api/clinic-data failed:", err);
    return errorResponse("Failed to load clinic website content.", 500);
  }
}

export async function PUT(request: Request) {
  if (!isStaffAuthorized(request)) {
    return errorResponse("Unauthorized. Please sign in to the Admin Portal.", 401);
  }

  try {
    await ensureDatabaseReady();
    const body = await request.json();
    const kind = body?.kind;
    const items = body?.items;

    if (!Array.isArray(items)) {
      return errorResponse("Invalid items payload.", 400);
    }

    const sql = getSql();
    const ops: ReturnType<typeof sql>[] = [];

    if (kind === "services") {
      ops.push(sql`DELETE FROM clinic_services`);
      items.forEach((svc: any, idx: number) => {
        const id = String(svc?.id || `svc-${Date.now()}-${idx}`);
        ops.push(sql`
          INSERT INTO clinic_services (id, sort_order, title, category, data)
          VALUES (${id}, ${idx}, ${String(svc?.title || "Service")}, ${String(svc?.category || "psychology")}, ${JSON.stringify({ ...svc, id })}::jsonb)
        `);
      });
    } else if (kind === "doctors") {
      ops.push(sql`DELETE FROM clinic_doctors`);
      items.forEach((doc: any, idx: number) => {
        const id = String(doc?.id || `doc-${Date.now()}-${idx}`);
        ops.push(sql`
          INSERT INTO clinic_doctors (id, sort_order, name, department, data)
          VALUES (${id}, ${idx}, ${String(doc?.name || "Doctor")}, ${String(doc?.department || "Mental Health")}, ${JSON.stringify({ ...doc, id })}::jsonb)
        `);
      });
    } else if (kind === "programs") {
      ops.push(sql`DELETE FROM clinic_programs`);
      items.forEach((prog: any, idx: number) => {
        const id = String(prog?.id || `prog-${Date.now()}-${idx}`);
        ops.push(sql`
          INSERT INTO clinic_programs (id, sort_order, title, tag, data)
          VALUES (${id}, ${idx}, ${String(prog?.title || "Community Program")}, ${String(prog?.tag || "Community")}, ${JSON.stringify({ ...prog, id })}::jsonb)
        `);
      });
    } else if (kind === "videos") {
      ops.push(sql`DELETE FROM clinic_videos`);
      items.forEach((vid: any, idx: number) => {
        const id = String(vid?.id || `vid-${Date.now()}-${idx}`);
        ops.push(sql`
          INSERT INTO clinic_videos (id, sort_order, title, tag, data)
          VALUES (${id}, ${idx}, ${String(vid?.title || "Video")}, ${String(vid?.tag || "Awareness")}, ${JSON.stringify({ ...vid, id })}::jsonb)
        `);
      });
    } else if (kind === "blogs") {
      ops.push(sql`DELETE FROM clinic_blogs`);
      items.forEach((blog: any, idx: number) => {
        const id = String(blog?.id || `blog-${Date.now()}-${idx}`);
        ops.push(sql`
          INSERT INTO clinic_blogs (id, sort_order, title, data)
          VALUES (${id}, ${idx}, ${String(blog?.title || "Article")}, ${JSON.stringify({ ...blog, id })}::jsonb)
        `);
      });
    } else {
      return errorResponse("Unsupported content kind.", 400);
    }

    await sql.transaction(ops);
    return jsonResponse({ ok: true, kind, count: items.length });
  } catch (err) {
    console.error("PUT /api/clinic-data failed:", err);
    return errorResponse("Failed to save updates to the live database.", 500);
  }
}
