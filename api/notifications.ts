import {
  getSql,
  ensureDatabaseReady,
  jsonResponse,
  errorResponse,
  isStaffAuthorized,
} from "./_db.js";
import { getConfiguredNotificationChannels } from "./_notify.js";
import { NOTIFICATION_PHONES } from "../src/services/appointmentService.js";

export async function GET(request: Request) {
  if (!isStaffAuthorized(request)) {
    return errorResponse("Unauthorized. Please sign in to the staff portal.", 401);
  }

  try {
    await ensureDatabaseReady();
    const sql = getSql();

    const [rows, unreadRows] = await Promise.all([
      sql`SELECT data, is_read FROM clinic_notifications ORDER BY created_at DESC LIMIT 50`,
      sql`SELECT COUNT(*)::int AS cnt FROM clinic_notifications WHERE is_read = FALSE`,
    ]);

    const notifications = rows.map((r) => ({
      ...(r.data as Record<string, unknown>),
      isRead: Boolean(r.is_read),
    }));

    return jsonResponse({
      ok: true,
      notifications,
      unreadCount: Number(unreadRows[0]?.cnt || 0),
      targets: [...NOTIFICATION_PHONES],
      configuredChannels: getConfiguredNotificationChannels(),
    });
  } catch (err) {
    console.error("GET /api/notifications failed:", err);
    return errorResponse("Failed to load booking notifications.", 500);
  }
}

export async function PATCH(request: Request) {
  if (!isStaffAuthorized(request)) {
    return errorResponse("Unauthorized. Please sign in to update notifications.", 401);
  }

  try {
    await ensureDatabaseReady();
    const body = await request.json().catch(() => ({}));
    const sql = getSql();

    if (body?.all) {
      await sql`
        UPDATE clinic_notifications
        SET is_read = TRUE,
            data = jsonb_set(data, '{isRead}', 'true'::jsonb, true),
            updated_at = NOW()
        WHERE is_read = FALSE
      `;
    } else if (body?.id) {
      const id = String(body.id).trim();
      await sql`
        UPDATE clinic_notifications
        SET is_read = TRUE,
            data = jsonb_set(data, '{isRead}', 'true'::jsonb, true),
            updated_at = NOW()
        WHERE id = ${id} OR ref_id = ${id}
      `;
    } else {
      return errorResponse("Specify notification id or all: true.", 400);
    }

    return jsonResponse({ ok: true });
  } catch (err) {
    console.error("PATCH /api/notifications failed:", err);
    return errorResponse("Failed to update notification status.", 500);
  }
}
