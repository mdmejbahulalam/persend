import { Body, Controller, Get, HttpCode, Inject, Post } from "@nestjs/common";
import { contactInput, type ServerEnv } from "@persend/shared";
import type { z } from "zod";
import { Public, RateLimit } from "./common/guards.js";
import { fail, Zod } from "./common/http.js";
import type { Mailer } from "./providers/mail.js";
import { ENV, MAILER } from "./tokens.js";

@Public()
@Controller()
export class ContactController {
  constructor(@Inject(ENV) private readonly env: ServerEnv, @Inject(MAILER) private readonly mail: Mailer) {}

  @Get("public-config")
  config() {
    return { contactEnabled: Boolean(this.env.CONTACT_EMAIL) };
  }

  @Post("contact") @HttpCode(202) @RateLimit(5, 3600)
  contact(@Body(new Zod(contactInput)) body: z.output<typeof contactInput>) {
    if (!this.env.CONTACT_EMAIL) fail(503, "CONTACT_UNAVAILABLE", "The contact form isn't available yet");
    this.mail.send({ to: this.env.CONTACT_EMAIL, replyTo: body.email, subject: `Contact from ${body.name}`, text: body.message });
    return { status: "sent" };
  }
}
