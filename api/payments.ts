import {
  getSql,
  ensureDatabaseReady,
  jsonResponse,
  errorResponse,
  isStaffAuthorized,
} from "./_db.js";
import type { PaymentRequest, PaymentTransaction, DoctorPaymentSettings } from "../src/types/index.js";

export async function GET(request: Request) {
  try {
    await ensureDatabaseReady();
    const sql = getSql();
    const url = new URL(request.url);
    const paymentId = (url.searchParams.get("id") || "").trim().toUpperCase();

    if (paymentId) {
      const [reqRows, txnRows] = await Promise.all([
        sql`SELECT data FROM clinic_payment_requests WHERE UPPER(payment_id) = ${paymentId} LIMIT 1`,
        sql`SELECT data FROM clinic_payment_transactions WHERE UPPER(payment_id) = ${paymentId} LIMIT 1`,
      ]);

      const reqData = (reqRows[0]?.data as PaymentRequest | undefined) || null;
      let docSettings: DoctorPaymentSettings | null = null;
      if (reqData) {
        const docRows = await sql`
          SELECT data FROM clinic_doctor_payments
          WHERE LOWER(doctor_id) = ${String(reqData.doctorId || "").toLowerCase()}
             OR LOWER(doctor_name) = ${String(reqData.doctorName || "").toLowerCase()}
          LIMIT 1
        `;
        docSettings = (docRows[0]?.data as DoctorPaymentSettings | undefined) || null;
      }

      return jsonResponse({
        ok: true,
        request: reqData,
        transaction: (txnRows[0]?.data as PaymentTransaction | undefined) || null,
        doctorSettings: docSettings,
      });
    }

    if (!isStaffAuthorized(request)) {
      return errorResponse("Unauthorized. Staff authentication required.", 401);
    }

    const [reqRows, txnRows, docRows] = await Promise.all([
      sql`SELECT data FROM clinic_payment_requests ORDER BY created_at DESC`,
      sql`SELECT data FROM clinic_payment_transactions ORDER BY submitted_at DESC`,
      sql`SELECT data FROM clinic_doctor_payments ORDER BY doctor_name ASC`,
    ]);

    return jsonResponse({
      ok: true,
      requests: reqRows.map((r) => r.data),
      transactions: txnRows.map((r) => r.data),
      doctorSettings: docRows.map((r) => r.data),
    });
  } catch (err) {
    console.error("GET /api/payments failed:", err);
    return errorResponse("Failed to load payment records.", 500);
  }
}

export async function POST(request: Request) {
  try {
    await ensureDatabaseReady();
    const body = await request.json();
    const action = body?.action;
    const sql = getSql();

    if (action === "submit") {
      const paymentId = String(body?.paymentId || "").trim().toUpperCase();
      const upiReference = String(body?.upiReference || "").trim();
      if (!paymentId || !upiReference) {
        return errorResponse("Payment ID and UPI transaction reference are required.", 400);
      }

      const existingReqRows = await sql`
        SELECT data FROM clinic_payment_requests WHERE UPPER(payment_id) = ${paymentId} LIMIT 1
      `;
      let updatedReq: PaymentRequest | null = existingReqRows[0]?.data as PaymentRequest | null;
      const nowIso = new Date().toISOString();

      if (updatedReq) {
        updatedReq = {
          ...updatedReq,
          paymentStatus: "Payment Submitted",
          updatedAt: nowIso,
        };
      }

      const txnId = `TXN-${paymentId.replace("VK-PAY-", "")}-${Date.now().toString().slice(-4)}`;
      const newTxn: PaymentTransaction = {
        transactionId: txnId,
        paymentId,
        upiReference,
        screenshot: body?.screenshot || undefined,
        verificationStatus: "Pending",
        submittedAt: nowIso,
        notes: body?.notes || "Submitted by patient",
      };

      const ops: ReturnType<typeof sql>[] = [
        sql`DELETE FROM clinic_payment_transactions WHERE UPPER(payment_id) = ${paymentId}`,
        sql`
          INSERT INTO clinic_payment_transactions (transaction_id, payment_id, upi_reference, verification_status, submitted_at, data)
          VALUES (${newTxn.transactionId}, ${newTxn.paymentId}, ${newTxn.upiReference}, ${newTxn.verificationStatus}, ${newTxn.submittedAt}, ${JSON.stringify(newTxn)}::jsonb)
        `,
      ];

      if (updatedReq) {
        ops.push(sql`
          UPDATE clinic_payment_requests
          SET status = ${updatedReq.paymentStatus}, data = ${JSON.stringify(updatedReq)}::jsonb, updated_at = NOW()
          WHERE UPPER(payment_id) = ${paymentId}
        `);
      }

      await sql.transaction(ops);
      return jsonResponse({ ok: true, request: updatedReq, transaction: newTxn });
    }

    if (action === "create") {
      if (!isStaffAuthorized(request)) {
        return errorResponse("Unauthorized. Staff authentication required.", 401);
      }
      const reqItem = body?.request as PaymentRequest;
      if (!reqItem?.paymentId || !reqItem?.doctorName) {
        return errorResponse("Invalid payment request data.", 400);
      }

      await sql`
        INSERT INTO clinic_payment_requests (payment_id, doctor_name, patient_name, patient_phone, amount, status, created_at, data)
        VALUES (${reqItem.paymentId}, ${reqItem.doctorName}, ${reqItem.patientName}, ${reqItem.patientPhone}, ${reqItem.amount}, ${reqItem.paymentStatus}, ${reqItem.createdAt}, ${JSON.stringify(reqItem)}::jsonb)
        ON CONFLICT (payment_id) DO UPDATE SET
          status = EXCLUDED.status,
          amount = EXCLUDED.amount,
          data = EXCLUDED.data,
          updated_at = NOW()
      `;

      return jsonResponse({ ok: true, request: reqItem });
    }

    if (action === "resolve") {
      const reqItem = body?.request as PaymentRequest;
      if (!reqItem?.paymentId) return errorResponse("paymentId is required.", 400);
      const cleanId = reqItem.paymentId.trim().toUpperCase();
      const existing = await sql`
        SELECT data FROM clinic_payment_requests WHERE UPPER(payment_id) = ${cleanId} LIMIT 1
      `;
      if (existing.length > 0) {
        const cur = existing[0].data as PaymentRequest;
        const isFinalized =
          cur.paymentStatus === "Payment Verified" || cur.paymentStatus === "Payment Submitted";
        if (isFinalized) {
          return jsonResponse({ ok: true, request: cur });
        }
        const merged = { ...cur, ...reqItem, updatedAt: new Date().toISOString() };
        await sql`
          UPDATE clinic_payment_requests
          SET amount = ${merged.amount}, data = ${JSON.stringify(merged)}::jsonb, updated_at = NOW()
          WHERE UPPER(payment_id) = ${cleanId}
        `;
        return jsonResponse({ ok: true, request: merged });
      }

      await sql`
        INSERT INTO clinic_payment_requests (payment_id, doctor_name, patient_name, patient_phone, amount, status, created_at, data)
        VALUES (${cleanId}, ${reqItem.doctorName}, ${reqItem.patientName}, ${reqItem.patientPhone}, ${reqItem.amount}, ${reqItem.paymentStatus}, ${reqItem.createdAt}, ${JSON.stringify({ ...reqItem, paymentId: cleanId })}::jsonb)
      `;
      return jsonResponse({ ok: true, request: { ...reqItem, paymentId: cleanId } });
    }

    return errorResponse("Unsupported action.", 400);
  } catch (err) {
    console.error("POST /api/payments failed:", err);
    return errorResponse("Failed to save payment action.", 500);
  }
}

export async function PUT(request: Request) {
  if (!isStaffAuthorized(request)) {
    return errorResponse("Unauthorized. Staff authentication required.", 401);
  }

  try {
    await ensureDatabaseReady();
    const body = await request.json();
    const action = body?.action;
    const sql = getSql();

    if (action === "save-doctor-settings") {
      const settings = body?.settings as DoctorPaymentSettings;
      if (!settings?.doctorId) return errorResponse("doctorId is required.", 400);

      await sql`
        INSERT INTO clinic_doctor_payments (doctor_id, doctor_name, consultation_fee, upi_id, payment_enabled, data)
        VALUES (${settings.doctorId}, ${settings.doctorName}, ${settings.consultationFee}, ${settings.upiId || ""}, ${Boolean(settings.paymentEnabled)}, ${JSON.stringify(settings)}::jsonb)
        ON CONFLICT (doctor_id) DO UPDATE SET
          doctor_name = EXCLUDED.doctor_name,
          consultation_fee = EXCLUDED.consultation_fee,
          upi_id = EXCLUDED.upi_id,
          payment_enabled = EXCLUDED.payment_enabled,
          data = EXCLUDED.data,
          updated_at = NOW()
      `;

      return jsonResponse({ ok: true, settings });
    }

    if (action === "verify" || action === "reject") {
      const paymentId = String(body?.paymentId || "").trim().toUpperCase();
      const actor = String(body?.actor || "Admin");
      const notesOrReason = String(body?.notes || body?.reason || "");
      const nowIso = new Date().toISOString();
      const newReqStatus = action === "verify" ? "Payment Verified" : "Payment Rejected";
      const newTxnStatus = action === "verify" ? "Verified" : "Rejected";

      const [reqRows, txnRows] = await Promise.all([
        sql`SELECT data FROM clinic_payment_requests WHERE UPPER(payment_id) = ${paymentId} LIMIT 1`,
        sql`SELECT data FROM clinic_payment_transactions WHERE UPPER(payment_id) = ${paymentId} LIMIT 1`,
      ]);

      const ops: ReturnType<typeof sql>[] = [];
      let updatedReq: PaymentRequest | null = null;
      let updatedTxn: PaymentTransaction | null = null;

      if (reqRows.length > 0) {
        updatedReq = {
          ...(reqRows[0].data as PaymentRequest),
          paymentStatus: newReqStatus,
          updatedAt: nowIso,
        };
        ops.push(sql`
          UPDATE clinic_payment_requests
          SET status = ${newReqStatus}, data = ${JSON.stringify(updatedReq)}::jsonb, updated_at = NOW()
          WHERE UPPER(payment_id) = ${paymentId}
        `);
      }

      if (txnRows.length > 0) {
        const curTxn = txnRows[0].data as PaymentTransaction;
        updatedTxn = {
          ...curTxn,
          verificationStatus: newTxnStatus,
          verifiedBy: actor,
          verifiedAt: nowIso,
          ...(action === "verify"
            ? { notes: notesOrReason || curTxn.notes }
            : { rejectionReason: notesOrReason || "Invalid UPI transaction reference" }),
        };
        ops.push(sql`
          UPDATE clinic_payment_transactions
          SET verification_status = ${newTxnStatus}, data = ${JSON.stringify(updatedTxn)}::jsonb, updated_at = NOW()
          WHERE UPPER(payment_id) = ${paymentId}
        `);
      }

      if (ops.length > 0) {
        await sql.transaction(ops);
      }

      return jsonResponse({ ok: true, request: updatedReq, transaction: updatedTxn });
    }

    return errorResponse("Unsupported action.", 400);
  } catch (err) {
    console.error("PUT /api/payments failed:", err);
    return errorResponse("Failed to update payment record.", 500);
  }
}
