import {
  buildAppointmentReminderMessage,
  formatReadableDate,
  getCurrentSheetPeriod,
  getTodayIST,
  normalizeWhatsAppPhone,
} from "../src/utils/patientSheet.js";
import type { WhatsAppGatewayStatus } from "../src/types/index.js";

export interface PatientReminderSendInput {
  id: string;
  sheetPeriod: string;
  patientId?: string;
  patientName: string;
  phone: string;
  department?: string;
  consultantDoctor?: string;
  nextAppointmentDate: string;
  nextAppointmentTime?: string;
}

export interface PatientReminderSendResult {
  status: "sent" | "failed" | "skipped";
  channel: string;
  detail: string;
  messageText: string;
  configured: boolean;
}

function getTwilioConfig() {
  const sid = (process.env.TWILIO_ACCOUNT_SID || "").trim();
  const token = (process.env.TWILIO_AUTH_TOKEN || "").trim();
  const apiKey = (process.env.TWILIO_API_KEY || "").trim();
  const apiSecret = (process.env.TWILIO_API_SECRET || "").trim();
  const waFrom = (process.env.TWILIO_WHATSAPP_FROM || "").trim();
  const contentSid = (process.env.TWILIO_WHATSAPP_CONTENT_SID || "").trim();
  const authPair =
    apiKey && apiSecret
      ? `${apiKey}:${apiSecret}`
      : sid && token
      ? `${sid}:${token}`
      : "";

  return {
    ready: Boolean(sid && authPair && waFrom),
    sid,
    authPair,
    waFrom: waFrom
      ? waFrom.startsWith("whatsapp:")
        ? waFrom
        : `whatsapp:${waFrom}`
      : "",
    contentSid,
  };
}

export function getWhatsAppGatewayStatus(): WhatsAppGatewayStatus {
  const metaToken = (process.env.WHATSAPP_CLOUD_ACCESS_TOKEN || "").trim();
  const metaPhoneId = (process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID || "").trim();
  const metaTemplate = (process.env.WHATSAPP_CLOUD_TEMPLATE_NAME || "").trim();
  const metaCloud = Boolean(metaToken && metaPhoneId);

  const twilio = getTwilioConfig();
  const webhookUrl = (process.env.VKARE_WHATSAPP_REMINDER_WEBHOOK_URL || "").trim();
  const webhook = Boolean(webhookUrl);

  let activeProvider: WhatsAppGatewayStatus["activeProvider"] = null;
  let activeProviderLabel = "Not configured (manual 1-click WhatsApp links active)";

  if (metaCloud) {
    activeProvider = "meta_cloud";
    activeProviderLabel = metaTemplate
      ? `Meta WhatsApp Cloud API (Template: ${metaTemplate})`
      : "Meta WhatsApp Cloud API (Text mode — template recommended)";
  } else if (twilio.ready) {
    activeProvider = "twilio_whatsapp";
    activeProviderLabel = twilio.contentSid
      ? "Twilio WhatsApp (Approved Template)"
      : "Twilio WhatsApp";
  } else if (webhook) {
    activeProvider = "webhook";
    activeProviderLabel = "Custom WhatsApp Reminder Webhook";
  }

  return {
    configured: Boolean(activeProvider),
    activeProvider,
    activeProviderLabel,
    providers: {
      metaCloud,
      metaTemplate: Boolean(metaCloud && metaTemplate),
      twilioWhatsapp: twilio.ready,
      twilioTemplate: Boolean(twilio.ready && twilio.contentSid),
      webhook,
    },
    cronSecretConfigured: Boolean((process.env.CRON_SECRET || "").trim()),
    dailyScheduleIst: "8:00 AM IST (02:30 UTC)",
    todayIst: getTodayIST(),
    currentPeriod: getCurrentSheetPeriod(),
  };
}

export async function sendPatientWhatsAppReminder(
  entry: PatientReminderSendInput
): Promise<PatientReminderSendResult> {
  const messageText = buildAppointmentReminderMessage({
    patientId: entry.patientId,
    patientName: entry.patientName,
    consultantDoctor: entry.consultantDoctor,
    department: entry.department,
    nextAppointmentDate: entry.nextAppointmentDate,
    nextAppointmentTime: entry.nextAppointmentTime,
  });

  const gateway = getWhatsAppGatewayStatus();
  if (!gateway.configured) {
    return {
      status: "skipped",
      channel: "unconfigured",
      detail:
        "No automatic WhatsApp gateway configured. Add Meta WhatsApp Cloud API, Twilio WhatsApp, or webhook env vars in Vercel.",
      messageText,
      configured: false,
    };
  }

  const normalized = normalizeWhatsAppPhone(entry.phone);
  if (!normalized) {
    return {
      status: "failed",
      channel: "validation",
      detail: `Invalid phone number "${entry.phone || ""}" for WhatsApp delivery.`,
      messageText,
      configured: true,
    };
  }

  const readableDate = formatReadableDate(entry.nextAppointmentDate);
  const doctorLabel = entry.consultantDoctor || "V-KARE Specialist";
  const timeLabel = entry.nextAppointmentTime || "Clinic Working Hours";

  // 1. Meta WhatsApp Cloud API (Official)
  if (gateway.activeProvider === "meta_cloud") {
    const token = (process.env.WHATSAPP_CLOUD_ACCESS_TOKEN || "").trim();
    const phoneNumberId = (process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID || "").trim();
    const apiVersion = (process.env.WHATSAPP_CLOUD_API_VERSION || "v21.0").trim();
    const templateName = (process.env.WHATSAPP_CLOUD_TEMPLATE_NAME || "").trim();
    const templateLang = (process.env.WHATSAPP_CLOUD_TEMPLATE_LANG || "en").trim();
    const paramCountRaw = parseInt(process.env.WHATSAPP_CLOUD_TEMPLATE_PARAM_COUNT || "4", 10);
    const paramCount = Number.isFinite(paramCountRaw)
      ? Math.max(0, Math.min(5, paramCountRaw))
      : 4;

    const allParams = [
      entry.patientName,
      doctorLabel,
      readableDate,
      timeLabel,
      entry.department || "Mind & Brain Care",
    ].slice(0, paramCount);

    const payload = templateName
      ? {
          messaging_product: "whatsapp",
          to: normalized.digits,
          type: "template",
          template: {
            name: templateName,
            language: { code: templateLang },
            ...(allParams.length > 0
              ? {
                  components: [
                    {
                      type: "body",
                      parameters: allParams.map((text) => ({
                        type: "text",
                        text: String(text || "—").slice(0, 120),
                      })),
                    },
                  ],
                }
              : {}),
          },
        }
      : {
          messaging_product: "whatsapp",
          to: normalized.digits,
          type: "text",
          text: {
            preview_url: false,
            body: messageText,
          },
        };

    try {
      const res = await fetch(
        `https://graph.facebook.com/${encodeURIComponent(apiVersion)}/${encodeURIComponent(phoneNumberId)}/messages`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(8000),
        }
      );
      const bodyText = await res.text().catch(() => "");
      if (res.ok) {
        let msgId = "";
        try {
          const parsed = JSON.parse(bodyText);
          msgId = parsed?.messages?.[0]?.id || "";
        } catch {
          // ignore JSON parse errors on empty success responses
        }
        return {
          status: "sent",
          channel: templateName ? "meta_cloud_template" : "meta_cloud_text",
          detail: msgId ? `HTTP ${res.status} (${msgId})` : `HTTP ${res.status}`,
          messageText,
          configured: true,
        };
      }
      return {
        status: "failed",
        channel: templateName ? "meta_cloud_template" : "meta_cloud_text",
        detail: `HTTP ${res.status}: ${bodyText.slice(0, 220)}`,
        messageText,
        configured: true,
      };
    } catch (err: any) {
      return {
        status: "failed",
        channel: "meta_cloud",
        detail: err?.message || "Meta WhatsApp Cloud API request failed",
        messageText,
        configured: true,
      };
    }
  }

  // 2. Twilio WhatsApp
  if (gateway.activeProvider === "twilio_whatsapp") {
    const twilio = getTwilioConfig();
    const authHeader = "Basic " + Buffer.from(twilio.authPair).toString("base64");
    const twilioUrl = `https://api.twilio.com/2010-04-01/Accounts/${twilio.sid}/Messages.json`;

    const form = new URLSearchParams({
      To: `whatsapp:${normalized.e164}`,
      From: twilio.waFrom,
    });
    if (twilio.contentSid) {
      form.set("ContentSid", twilio.contentSid);
      form.set(
        "ContentVariables",
        JSON.stringify({
          "1": entry.patientName,
          "2": doctorLabel,
          "3": readableDate,
          "4": timeLabel,
        })
      );
    } else {
      form.set("Body", messageText);
    }

    try {
      const res = await fetch(twilioUrl, {
        method: "POST",
        headers: {
          Authorization: authHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form,
        signal: AbortSignal.timeout(8000),
      });
      const bodyText = await res.text().catch(() => "");
      if (res.ok) {
        let sid = "";
        try {
          const parsed = JSON.parse(bodyText);
          sid = parsed?.sid || "";
        } catch {
          // ignore
        }
        return {
          status: "sent",
          channel: twilio.contentSid ? "twilio_whatsapp_template" : "twilio_whatsapp",
          detail: sid ? `HTTP ${res.status} (${sid})` : `HTTP ${res.status}`,
          messageText,
          configured: true,
        };
      }
      return {
        status: "failed",
        channel: "twilio_whatsapp",
        detail: `HTTP ${res.status}: ${bodyText.slice(0, 220)}`,
        messageText,
        configured: true,
      };
    } catch (err: any) {
      return {
        status: "failed",
        channel: "twilio_whatsapp",
        detail: err?.message || "Twilio WhatsApp request failed",
        messageText,
        configured: true,
      };
    }
  }

  // 3. Dedicated WhatsApp Reminder Webhook (Interakt / Wati / AiSensy / Make / Zapier / n8n)
  const webhookUrl = (process.env.VKARE_WHATSAPP_REMINDER_WEBHOOK_URL || "").trim();
  const webhookSecret = (process.env.VKARE_WHATSAPP_REMINDER_WEBHOOK_SECRET || "").trim();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (webhookSecret) {
    headers.Authorization = `Bearer ${webhookSecret}`;
  }

  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        event: "appointment_day_reminder",
        clinicName: "V-KARE Mind & Brain Clinic",
        sheetEntryId: entry.id,
        sheetPeriod: entry.sheetPeriod,
        patientId: entry.patientId || "",
        patientName: entry.patientName,
        phone: normalized.e164,
        phoneDigits: normalized.digits,
        department: entry.department || "",
        doctor: doctorLabel,
        appointmentDate: entry.nextAppointmentDate,
        appointmentDateDisplay: readableDate,
        appointmentTime: entry.nextAppointmentTime || "",
        messageText,
      }),
      signal: AbortSignal.timeout(8000),
    });
    const bodyText = await res.text().catch(() => "");
    return {
      status: res.ok ? "sent" : "failed",
      channel: "webhook",
      detail: bodyText ? `HTTP ${res.status}: ${bodyText.slice(0, 180)}` : `HTTP ${res.status}`,
      messageText,
      configured: true,
    };
  } catch (err: any) {
    return {
      status: "failed",
      channel: "webhook",
      detail: err?.message || "WhatsApp webhook request failed",
      messageText,
      configured: true,
    };
  }
}
