import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { Logger } from "@nestjs/common";
import type { ServerEnv } from "@persend/shared";
import { createTransport } from "nodemailer";

export interface Mail {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
}

/** Fire-and-forget: a slow or failing mail server never blocks or reveals anything to a request. */
export interface Mailer {
  send(mail: Mail): void;
}

export function createMailer(env: ServerEnv, outboxFile: string): Mailer {
  const logger = new Logger("Mail");
  if (env.RESEND_API_KEY) {
    const key = env.RESEND_API_KEY;
    return {
      send({ replyTo, ...mail }) {
        fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
          body: JSON.stringify({ from: env.MAIL_FROM, ...mail, reply_to: replyTo }),
          signal: AbortSignal.timeout(10_000),
        })
          .then((response) => {
            if (!response.ok) logger.error(`delivery failed: HTTP ${response.status}`);
          })
          .catch((error: Error) => logger.error(`delivery failed: ${error.message}`));
      },
    };
  }
  if (env.SMTP_URL) {
    const transport = createTransport(env.SMTP_URL);
    return {
      send(mail) {
        transport.sendMail({ from: env.MAIL_FROM, ...mail }).catch((error: Error) => logger.error(`delivery failed: ${error.message}`));
      },
    };
  }
  // Development transport (parseServerEnv forbids running production without a mail service).
  mkdirSync(dirname(outboxFile), { recursive: true });
  return {
    send(mail) {
      appendFileSync(outboxFile, JSON.stringify({ at: new Date().toISOString(), ...mail }) + "\n");
      if (env.NODE_ENV === "development") logger.log(`To: ${mail.to} | ${mail.subject}\n${mail.text}`);
    },
  };
}
