import { timingSafeEqual } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import {
  DOCTORS,
  SERVICES,
  DEFAULT_COMMUNITY_PROGRAMS,
  DEFAULT_AWARENESS_VIDEOS,
  DEFAULT_AWARENESS_BLOGS,
} from "../src/data/clinicData.js";
import type { DoctorPaymentSettings, SessionTypeFee } from "../src/types/index.js";

export const DEFAULT_SESSION_FEES: SessionTypeFee[] = [
  { sessionType: "In-Person (Clinic Visit)", fee: 800 },
  { sessionType: "Online (Video Consultation)", fee: 800 },
  { sessionType: "Comprehensive Evaluation", fee: 1200 },
  { sessionType: "Follow-up Review", fee: 600 },
];

export function getSql() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) {
    throw new Error("Database connection string (DATABASE_URL) is not configured.");
  }
  return neon(url);
}

let readyPromise: Promise<void> | null = null;

async function initSchemaAndSeed(): Promise<void> {
  const sql = getSql();

  await sql`
    CREATE TABLE IF NOT EXISTS clinic_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS clinic_services (
      id TEXT PRIMARY KEY,
      sort_order INT NOT NULL DEFAULT 0,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS clinic_doctors (
      id TEXT PRIMARY KEY,
      sort_order INT NOT NULL DEFAULT 0,
      name TEXT NOT NULL,
      department TEXT NOT NULL,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS clinic_programs (
      id TEXT PRIMARY KEY,
      sort_order INT NOT NULL DEFAULT 0,
      title TEXT NOT NULL,
      tag TEXT,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS clinic_videos (
      id TEXT PRIMARY KEY,
      sort_order INT NOT NULL DEFAULT 0,
      title TEXT NOT NULL,
      tag TEXT,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS clinic_blogs (
      id TEXT PRIMARY KEY,
      sort_order INT NOT NULL DEFAULT 0,
      title TEXT NOT NULL,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS clinic_appointments (
      id TEXT PRIMARY KEY,
      ref_id TEXT,
      patient_id TEXT,
      patient_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      doctor TEXT,
      department TEXT,
      appt_date TEXT,
      status TEXT NOT NULL DEFAULT 'Pending',
      created_at TEXT NOT NULL,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS clinic_patients (
      reg_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      service TEXT,
      last_visit TEXT,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS clinic_doctor_payments (
      doctor_id TEXT PRIMARY KEY,
      doctor_name TEXT NOT NULL,
      consultation_fee NUMERIC NOT NULL DEFAULT 800,
      upi_id TEXT,
      payment_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS clinic_payment_requests (
      payment_id TEXT PRIMARY KEY,
      doctor_name TEXT NOT NULL,
      patient_name TEXT NOT NULL,
      patient_phone TEXT,
      amount NUMERIC NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS clinic_payment_transactions (
      transaction_id TEXT PRIMARY KEY,
      payment_id TEXT NOT NULL,
      upi_reference TEXT,
      verification_status TEXT NOT NULL,
      submitted_at TEXT NOT NULL,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS clinic_notifications (
      id TEXT PRIMARY KEY,
      ref_id TEXT NOT NULL,
      patient_id TEXT,
      patient_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      targets JSONB NOT NULL,
      channels JSONB NOT NULL,
      message TEXT NOT NULL,
      is_read BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TEXT NOT NULL,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS clinic_patient_sheets (
      id TEXT PRIMARY KEY,
      sheet_period TEXT NOT NULL,
      patient_id TEXT NOT NULL DEFAULT '',
      patient_name TEXT NOT NULL,
      age TEXT NOT NULL DEFAULT '',
      gender TEXT NOT NULL DEFAULT '',
      parent_name TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT 'Tumkur',
      phone TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      reference TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT '',
      consultant_doctor TEXT NOT NULL DEFAULT '',
      last_visit_date TEXT NOT NULL DEFAULT '',
      next_appointment_date TEXT NOT NULL DEFAULT '',
      next_appointment_time TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      reminder_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      reminder_sent_for_date TEXT NOT NULL DEFAULT '',
      reminder_sent_at TIMESTAMPTZ,
      reminder_status TEXT NOT NULL DEFAULT 'No Date',
      reminder_channel TEXT NOT NULL DEFAULT '',
      reminder_detail TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_clinic_patient_sheets_period
    ON clinic_patient_sheets (sheet_period, created_at DESC)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_clinic_patient_sheets_next_appt
    ON clinic_patient_sheets (next_appointment_date, reminder_enabled)
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS clinic_patient_sheet_reminders (
      id TEXT PRIMARY KEY,
      sheet_entry_id TEXT NOT NULL,
      sheet_period TEXT NOT NULL,
      patient_name TEXT NOT NULL,
      appointment_date TEXT NOT NULL,
      phone TEXT NOT NULL,
      channel TEXT NOT NULL,
      status TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      message_text TEXT NOT NULL DEFAULT '',
      sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_clinic_ps_reminders_entry
    ON clinic_patient_sheet_reminders (sheet_entry_id, sent_at DESC)
  `;

  const metaRows = await sql`
    SELECT value FROM clinic_meta WHERE key = 'defaults_seeded_v1'
  `;

  if (metaRows.length === 0) {
    const ops: ReturnType<typeof sql>[] = [];

    SERVICES.forEach((svc, idx) => {
      ops.push(sql`
        INSERT INTO clinic_services (id, sort_order, title, category, data)
        VALUES (${svc.id}, ${idx}, ${svc.title}, ${svc.category}, ${JSON.stringify(svc)}::jsonb)
        ON CONFLICT (id) DO NOTHING
      `);
    });

    DOCTORS.forEach((doc, idx) => {
      ops.push(sql`
        INSERT INTO clinic_doctors (id, sort_order, name, department, data)
        VALUES (${doc.id}, ${idx}, ${doc.name}, ${doc.department}, ${JSON.stringify(doc)}::jsonb)
        ON CONFLICT (id) DO NOTHING
      `);

      const isSpecialist = doc.name.includes("Keerthi") || doc.name.includes("Kaushal");
      const baseFee = isSpecialist ? 800 : 700;
      const defaultPay: DoctorPaymentSettings = {
        doctorId: doc.id,
        doctorName: doc.name,
        consultationFee: baseFee,
        sessionFees: [
          { sessionType: "In-Person (Clinic Visit)", fee: baseFee },
          { sessionType: "Online (Video Consultation)", fee: baseFee },
          { sessionType: "Comprehensive Evaluation", fee: baseFee + 400 },
          { sessionType: "Follow-up Review", fee: Math.max(200, baseFee - 200) },
        ],
        upiId: "",
        payeeName: doc.name,
        upiQrImage: "",
        paymentEnabled: true,
        updatedAt: new Date().toISOString(),
      };
      ops.push(sql`
        INSERT INTO clinic_doctor_payments (doctor_id, doctor_name, consultation_fee, upi_id, payment_enabled, data)
        VALUES (${defaultPay.doctorId}, ${defaultPay.doctorName}, ${defaultPay.consultationFee}, ${""}, ${true}, ${JSON.stringify(defaultPay)}::jsonb)
        ON CONFLICT (doctor_id) DO NOTHING
      `);
    });

    DEFAULT_COMMUNITY_PROGRAMS.forEach((prog, idx) => {
      ops.push(sql`
        INSERT INTO clinic_programs (id, sort_order, title, tag, data)
        VALUES (${prog.id}, ${idx}, ${prog.title}, ${prog.tag || "Community"}, ${JSON.stringify(prog)}::jsonb)
        ON CONFLICT (id) DO NOTHING
      `);
    });

    DEFAULT_AWARENESS_VIDEOS.forEach((vid, idx) => {
      ops.push(sql`
        INSERT INTO clinic_videos (id, sort_order, title, tag, data)
        VALUES (${vid.id}, ${idx}, ${vid.title}, ${vid.tag || "Mental Health"}, ${JSON.stringify(vid)}::jsonb)
        ON CONFLICT (id) DO NOTHING
      `);
    });

    DEFAULT_AWARENESS_BLOGS.forEach((blog, idx) => {
      ops.push(sql`
        INSERT INTO clinic_blogs (id, sort_order, title, data)
        VALUES (${blog.id}, ${idx}, ${blog.title}, ${JSON.stringify(blog)}::jsonb)
        ON CONFLICT (id) DO NOTHING
      `);
    });

    ops.push(sql`
      INSERT INTO clinic_meta (key, value)
      VALUES ('defaults_seeded_v1', 'done')
      ON CONFLICT (key) DO NOTHING
    `);

    await sql.transaction(ops);
  }
}

export async function ensureDatabaseReady(): Promise<void> {
  if (!readyPromise) {
    readyPromise = initSchemaAndSeed().catch((err) => {
      readyPromise = null;
      throw err;
    });
  }
  await readyPromise;
}

export function jsonResponse(data: unknown, status: number = 200): Response {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate",
    },
  });
}

export function errorResponse(message: string, status: number = 400): Response {
  return jsonResponse({ ok: false, error: message }, status);
}

export function isStaffAuthorized(request: Request): boolean {
  const secret = (process.env.VKARE_STAFF_SECRET || "PSYCHOLOGY").trim().toUpperCase();
  const headerPass = (request.headers.get("x-vkare-staff-pass") || "").trim().toUpperCase();
  const authHeader = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim().toUpperCase();
  return headerPass === secret || authHeader === secret;
}

export function isCronOrStaffAuthorized(request: Request): {
  authorized: boolean;
  source: "cron" | "staff" | null;
} {
  if (isStaffAuthorized(request)) {
    return { authorized: true, source: "staff" };
  }

  const cronSecret = (process.env.CRON_SECRET || "").trim();
  if (cronSecret) {
    const authHeader = (request.headers.get("authorization") || "").trim();
    const expected = `Bearer ${cronSecret}`;
    const actualBuf = Buffer.from(authHeader);
    const expectedBuf = Buffer.from(expected);
    if (
      actualBuf.length === expectedBuf.length &&
      timingSafeEqual(actualBuf, expectedBuf)
    ) {
      return { authorized: true, source: "cron" };
    }
  }

  return { authorized: false, source: null };
}
