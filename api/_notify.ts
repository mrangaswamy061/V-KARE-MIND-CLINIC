import {
  NOTIFICATION_PHONES,
  buildBookingAlertSmsText,
  buildBookingAlertWhatsAppText,
  type BookingAlertPayload,
} from "../src/services/appointmentService.js";
import type { getSql } from "./_db.js";

export interface NotificationChannelResult {
  channel: string;
  target: string;
  status: "sent" | "failed";
  detail?: string;
}

export function getConfiguredNotificationChannels(): string[] {
  const active: string[] = ["admin_portal_realtime", "whatsapp_sms_links"];
  if (process.env.FAST2SMS_API_KEY) active.push("fast2sms");
  const hasTwilioAuth = Boolean(
    process.env.TWILIO_ACCOUNT_SID &&
      (process.env.TWILIO_AUTH_TOKEN ||
        (process.env.TWILIO_API_KEY && process.env.TWILIO_API_SECRET))
  );
  if (hasTwilioAuth && (process.env.TWILIO_FROM_NUMBER || process.env.TWILIO_WHATSAPP_FROM)) {
    active.push("twilio");
  }
  if (process.env.CALLMEBOT_APIKEY_8317399068 || process.env.CALLMEBOT_APIKEY_9980999068) {
    active.push("callmebot_whatsapp");
  }
  if (process.env.VKARE_NTFY_TOPIC) active.push("ntfy_push");
  if (process.env.VKARE_BOOKING_WEBHOOK_URL) active.push("webhook");
  return active;
}

export async function dispatchNewBookingNotification(
  sql: ReturnType<typeof getSql>,
  payload: BookingAlertPayload
): Promise<{
  id: string;
  targets: string[];
  channels: NotificationChannelResult[];
}> {
  const targets = [...NOTIFICATION_PHONES];
  const smsText = buildBookingAlertSmsText(payload);
  const whatsappText = buildBookingAlertWhatsAppText(payload);
  const channels: NotificationChannelResult[] = [];
  const tasks: Promise<void>[] = [];

  // 1. Optional Fast2SMS (India SMS Gateway) -> sends to both 8317399068,9980999068
  const fast2smsKey = (process.env.FAST2SMS_API_KEY || "").trim();
  if (fast2smsKey) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch("https://www.fast2sms.com/dev/bulkV2", {
            method: "POST",
            headers: {
              authorization: fast2smsKey,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              route: "q",
              message: smsText,
              language: "english",
              flash: 0,
              numbers: targets.join(","),
            }),
            signal: AbortSignal.timeout(3000),
          });
          channels.push({
            channel: "fast2sms",
            target: targets.join(","),
            status: res.ok ? "sent" : "failed",
            detail: `HTTP ${res.status}`,
          });
        } catch (err: any) {
          channels.push({
            channel: "fast2sms",
            target: targets.join(","),
            status: "failed",
            detail: err?.message || "Request failed",
          });
        }
      })()
    );
  }

  // 2. Optional Twilio SMS / WhatsApp -> sends to both +918317399068 & +919980999068
  const twilioSid = (process.env.TWILIO_ACCOUNT_SID || "").trim();
  const twilioToken = (process.env.TWILIO_AUTH_TOKEN || "").trim();
  const twilioApiKey = (process.env.TWILIO_API_KEY || "").trim();
  const twilioApiSecret = (process.env.TWILIO_API_SECRET || "").trim();
  const twilioFrom = (process.env.TWILIO_FROM_NUMBER || "").trim();
  const twilioWaFrom = (process.env.TWILIO_WHATSAPP_FROM || "").trim();
  const twilioAuthPair =
    twilioApiKey && twilioApiSecret
      ? `${twilioApiKey}:${twilioApiSecret}`
      : twilioSid && twilioToken
      ? `${twilioSid}:${twilioToken}`
      : "";
  if (twilioSid && twilioAuthPair && (twilioFrom || twilioWaFrom)) {
    const authHeader = "Basic " + Buffer.from(twilioAuthPair).toString("base64");
    const twilioUrl = `https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Messages.json`;

    for (const num of targets) {
      if (twilioFrom) {
        tasks.push(
          (async () => {
            try {
              const form = new URLSearchParams({
                To: `+91${num}`,
                From: twilioFrom,
                Body: smsText,
              });
              const res = await fetch(twilioUrl, {
                method: "POST",
                headers: {
                  Authorization: authHeader,
                  "Content-Type": "application/x-www-form-urlencoded",
                },
                body: form,
                signal: AbortSignal.timeout(3000),
              });
              channels.push({
                channel: "twilio_sms",
                target: num,
                status: res.ok ? "sent" : "failed",
                detail: `HTTP ${res.status}`,
              });
            } catch (err: any) {
              channels.push({
                channel: "twilio_sms",
                target: num,
                status: "failed",
                detail: err?.message || "Request failed",
              });
            }
          })()
        );
      }

      if (twilioWaFrom) {
        tasks.push(
          (async () => {
            try {
              const fromWa = twilioWaFrom.startsWith("whatsapp:")
                ? twilioWaFrom
                : `whatsapp:${twilioWaFrom}`;
              const form = new URLSearchParams({
                To: `whatsapp:+91${num}`,
                From: fromWa,
                Body: whatsappText,
              });
              const res = await fetch(twilioUrl, {
                method: "POST",
                headers: {
                  Authorization: authHeader,
                  "Content-Type": "application/x-www-form-urlencoded",
                },
                body: form,
                signal: AbortSignal.timeout(3000),
              });
              channels.push({
                channel: "twilio_whatsapp",
                target: num,
                status: res.ok ? "sent" : "failed",
                detail: `HTTP ${res.status}`,
              });
            } catch (err: any) {
              channels.push({
                channel: "twilio_whatsapp",
                target: num,
                status: "failed",
                detail: err?.message || "Request failed",
              });
            }
          })()
        );
      }
    }
  }

  // 3. Optional CallMeBot WhatsApp alerts (per-number API key)
  const callMeBotKeys: Record<string, string> = {
    "8317399068": (process.env.CALLMEBOT_APIKEY_8317399068 || "").trim(),
    "9980999068": (process.env.CALLMEBOT_APIKEY_9980999068 || "").trim(),
  };
  for (const num of targets) {
    const apiKey = callMeBotKeys[num];
    if (!apiKey) continue;
    tasks.push(
      (async () => {
        const tryCallMeBot = async (phoneParam: string) => {
          const url = `https://api.callmebot.com/whatsapp.php?phone=${phoneParam}&text=${encodeURIComponent(
            whatsappText
          )}&apikey=${encodeURIComponent(apiKey)}`;
          const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
          const bodyText = await res.text().catch(() => "");
          const hasErrorText = /error|invalid|not\s+found|not\s+activated|wrong/i.test(bodyText);
          const ok = res.ok && !hasErrorText;
          return { ok, status: res.status, bodyText: bodyText.replace(/<[^>]+>/g, " ").trim().slice(0, 140) };
        };

        try {
          let attempt = await tryCallMeBot(`91${num}`);
          if (!attempt.ok && /phone/i.test(attempt.bodyText)) {
            attempt = await tryCallMeBot(`%2B91${num}`);
          }
          channels.push({
            channel: "callmebot_whatsapp",
            target: num,
            status: attempt.ok ? "sent" : "failed",
            detail: attempt.bodyText ? `HTTP ${attempt.status}: ${attempt.bodyText}` : `HTTP ${attempt.status}`,
          });
        } catch (err: any) {
          channels.push({
            channel: "callmebot_whatsapp",
            target: num,
            status: "failed",
            detail: err?.message || "Request failed",
          });
        }
      })()
    );
  }

  // 4. Optional ntfy.sh mobile push notification
  const ntfyTopic = (process.env.VKARE_NTFY_TOPIC || "").trim();
  if (ntfyTopic) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch(`https://ntfy.sh/${encodeURIComponent(ntfyTopic)}`, {
            method: "POST",
            headers: {
              Title: `New V-KARE Booking: ${payload.patientName}`,
              Priority: "high",
              Tags: "hospital,bell",
              Click: "https://www.vkaremindclinic.com/#admin",
            },
            body: `${smsText}\nAlert Numbers: ${targets.join(" / ")}`,
            signal: AbortSignal.timeout(3000),
          });
          channels.push({
            channel: "ntfy_push",
            target: targets.join(","),
            status: res.ok ? "sent" : "failed",
            detail: `HTTP ${res.status}`,
          });
        } catch (err: any) {
          channels.push({
            channel: "ntfy_push",
            target: targets.join(","),
            status: "failed",
            detail: err?.message || "Request failed",
          });
        }
      })()
    );
  }

  // 5. Optional generic webhook (Zapier / Make / n8n / WhatsApp Cloud API bridge)
  const webhookUrl = (process.env.VKARE_BOOKING_WEBHOOK_URL || "").trim();
  if (webhookUrl) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch(webhookUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              event: "new_booking",
              phones: targets,
              ...payload,
              smsText,
              whatsappText,
              createdAt: new Date().toISOString(),
            }),
            signal: AbortSignal.timeout(3000),
          });
          channels.push({
            channel: "webhook",
            target: targets.join(","),
            status: res.ok ? "sent" : "failed",
            detail: `HTTP ${res.status}`,
          });
        } catch (err: any) {
          channels.push({
            channel: "webhook",
            target: targets.join(","),
            status: "failed",
            detail: err?.message || "Request failed",
          });
        }
      })()
    );
  }

  if (tasks.length > 0) {
    await Promise.allSettled(tasks);
  }

  const notifId = `NOTIF-${payload.refId}-${Date.now()}`;
  const createdAt = new Date().toISOString();
  const notifRecord = {
    id: notifId,
    refId: payload.refId,
    patientId: payload.patientId || "",
    patientName: payload.patientName,
    phone: payload.phone,
    doctor: payload.doctor,
    department: payload.department,
    date: payload.date,
    timeSlot: payload.timeSlot,
    consultationType: payload.consultationType,
    reference: payload.reference || "",
    message: payload.message || "",
    targets,
    channels,
    smsText,
    whatsappText,
    isRead: false,
    createdAt,
  };

  try {
    await sql`
      INSERT INTO clinic_notifications (
        id, ref_id, patient_id, patient_name, phone, targets, channels, message, is_read, created_at, data
      )
      VALUES (
        ${notifId},
        ${payload.refId},
        ${payload.patientId || ""},
        ${payload.patientName},
        ${payload.phone},
        ${JSON.stringify(targets)}::jsonb,
        ${JSON.stringify(channels)}::jsonb,
        ${smsText},
        ${false},
        ${createdAt},
        ${JSON.stringify(notifRecord)}::jsonb
      )
    `;
  } catch (err) {
    console.error("Failed storing booking notification:", err);
  }

  return { id: notifId, targets, channels };
}
