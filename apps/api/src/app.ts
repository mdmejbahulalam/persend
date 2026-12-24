import { randomUUID } from "node:crypto";
import { type DynamicModule, Global, Inject, Module, type OnApplicationShutdown, type OnModuleInit } from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { createDatabase, type Database } from "@persend/database";
import type { ServerEnv } from "@persend/shared";
import cookieParser from "cookie-parser";
import type { NextFunction, Request, Response } from "express";
import helmet from "helmet";
import { Redis } from "ioredis";
import { ConversationsController } from "./messaging/conversations.controller.js";
import { MessagesController } from "./messaging/messages.controller.js";
import { MessagingService } from "./messaging/messaging.service.js";
import { RealtimeService } from "./realtime/realtime.service.js";
import { AnnouncementsController } from "./workplace/announcements.controller.js";
import { AnnouncementsService } from "./workplace/announcements.service.js";
import { FilesController } from "./workplace/files.controller.js";
import { FilesService } from "./workplace/files.service.js";
import { NotificationsController } from "./workplace/notifications.controller.js";
import { NotificationsService } from "./workplace/notifications.service.js";
import { SavedController } from "./workplace/saved.controller.js";
import { SearchController } from "./workplace/search.controller.js";
import { TeamsController } from "./workplace/teams.controller.js";
import { ProjectsController } from "./projects/projects.controller.js";
import { ProjectsService } from "./projects/projects.service.js";
import { TasksController } from "./projects/tasks.controller.js";
import { ErrorFilter } from "./error.filter.js";
import { HealthController } from "./health.controller.js";
import { fileURLToPath } from "node:url";
import { AuthGuard, CsrfGuard, OrganizationGuard, RateLimitGuard } from "./common/guards.js";
import { ContactController } from "./contact.controller.js";
import { AuthController } from "./identity/auth.controller.js";
import { AuthService } from "./identity/auth.service.js";
import { MeController } from "./identity/me.controller.js";
import { DepartmentsController, RolesController } from "./organizations/access.controller.js";
import { InvitationAcceptController, InvitationsController } from "./organizations/invitations.controller.js";
import { MembersController } from "./organizations/members.controller.js";
import { OrganizationsController } from "./organizations/organizations.controller.js";
import { OrganizationsService } from "./organizations/organizations.service.js";
import { createMailer, type Mailer } from "./providers/mail.js";
import { MeetingsController } from "./meetings/meetings.controller.js";
import { MeetingsService } from "./meetings/meetings.service.js";
import { livekit, type MeetingProvider } from "./providers/meetings.js";
import { BillingController } from "./billing/billing.controller.js";
import { Entitlements } from "./billing/entitlements.js";
import { BillingPublicController } from "./billing/webhooks.controller.js";
import { PlatformController } from "./platform/platform.controller.js";
import { PlatformGuard } from "./platform/platform.guard.js";
import { type PaymentProvider, stripePayments } from "./providers/payments.js";
import { ExportController } from "./security/export.controller.js";
import { RetentionService } from "./security/retention.service.js";
import { ApiKeyGuard, ExternalController } from "./integrations/external.controller.js";
import { IntegrationsController } from "./integrations/integrations.controller.js";
import { WebhooksService } from "./integrations/webhooks.service.js";
import { ContractController } from "./native/contract.controller.js";
import { DeviceController, TokenController } from "./native/native.controller.js";
import { PushService } from "./native/push.service.js";
import { fcmPush, type PushProvider } from "./providers/push.js";
import { resolveTxt } from "node:dns/promises";
import { SecurityController, type ResolveTxt } from "./security/security.controller.js";
import { SsoController } from "./security/sso.controller.js";
import { TwoFactorController } from "./security/two-factor.controller.js";
import { TwoFactorService } from "./security/two-factor.service.js";
import { localStorage } from "./providers/storage.js";
import { safeFetch, type SafeFetch } from "./common/safe-fetch.js";
import { AccessController, HooksController, ScimController } from "./collaboration/access.controller.js";
import { ContentController } from "./collaboration/content.controller.js";
import { PersonalController } from "./collaboration/personal.controller.js";
import { SchedulerService } from "./collaboration/scheduler.service.js";
import { WorkflowsService } from "./collaboration/workflows.service.js";
import { LinkPreviewService } from "./messaging/link-preview.service.js";
import { PostingService } from "./messaging/posting.service.js";
import { DATABASE, DNS, LINK_FETCH, ENV, PUSH, MAILER, MEETINGS, PAYMENTS, REDIS, STORAGE } from "./tokens.js";

const dataDir = fileURLToPath(new URL("../../../.data", import.meta.url));

export interface Overrides {
  mailer?: Mailer;
  meetings?: MeetingProvider | null;
  payments?: PaymentProvider | null;
  resolveTxt?: ResolveTxt;
  push?: PushProvider | null;
  linkFetch?: SafeFetch;
}

@Global()
@Module({})
class InfrastructureModule implements OnApplicationShutdown {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis | null,
  ) {}

  static register(env: ServerEnv, overrides: Overrides): DynamicModule {
    return {
      module: InfrastructureModule,
      providers: [
        { provide: ENV, useValue: env },
        { provide: MEETINGS, useValue: overrides.meetings === undefined ? livekit(env) : overrides.meetings },
        { provide: PAYMENTS, useValue: overrides.payments === undefined ? stripePayments(env) : overrides.payments },
        { provide: PUSH, useValue: overrides.push === undefined ? fcmPush(env) : overrides.push },
        { provide: DNS, useValue: overrides.resolveTxt ?? resolveTxt },
        { provide: LINK_FETCH, useValue: overrides.linkFetch ?? safeFetch(env) },
        { provide: MAILER, useValue: overrides.mailer ?? createMailer(env, `${dataDir}/outbox.jsonl`) },
        { provide: STORAGE, useValue: localStorage(env.UPLOAD_DIR ?? `${dataDir}/uploads`) },
        { provide: DATABASE, useFactory: () => createDatabase(env.DATABASE_URL) },
        {
          provide: REDIS,
          useFactory: () => {
            if (!env.REDIS_URL) return null;
            const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, family: 0 });
            redis.on("error", () => {}); // surfaced by the readiness probe
            return redis;
          },
        },
      ],
      exports: [ENV, DATABASE, REDIS, MAILER, STORAGE, MEETINGS, PAYMENTS, DNS, PUSH, LINK_FETCH],
    };
  }

  async onApplicationShutdown() {
    this.redis?.disconnect();
    await this.db.disconnect();
  }
}

@Module({})
class AppModule implements OnModuleInit {
  constructor(@Inject(OrganizationsService) private readonly organizations: OrganizationsService) {}

  static register(env: ServerEnv, overrides: Overrides): DynamicModule {
    return {
      module: AppModule,
      imports: [InfrastructureModule.register(env, overrides)],
      controllers: [
        HealthController, ContactController, AuthController, MeController, OrganizationsController,
        MembersController, RolesController, DepartmentsController, InvitationsController, InvitationAcceptController,
        ConversationsController, MessagesController,
        NotificationsController, TeamsController, FilesController, SavedController, AnnouncementsController, SearchController, ProjectsController, TasksController, MeetingsController, BillingController, BillingPublicController, PlatformController, TwoFactorController, SsoController, SecurityController, ExportController, IntegrationsController, ExternalController, TokenController, DeviceController, ContractController,
        PersonalController, ContentController, AccessController, HooksController, ScimController,
      ],
      providers: [
        AuthService, OrganizationsService, OrganizationGuard, MessagingService, RealtimeService,
        NotificationsService, FilesService, AnnouncementsService, ProjectsService, MeetingsService, Entitlements, PlatformGuard, TwoFactorService, RetentionService, WebhooksService, ApiKeyGuard, PushService,
        LinkPreviewService, PostingService, WorkflowsService, SchedulerService,
        // Order matters: throttle, then reject forged requests, then authenticate.
        { provide: APP_GUARD, useClass: RateLimitGuard },
        { provide: APP_GUARD, useClass: CsrfGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
      ],
    };
  }

  async onModuleInit() {
    await this.organizations.syncPermissions();
  }
}

export async function createApp(env: ServerEnv, overrides: Overrides = {}) {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(env, overrides), {
    abortOnError: false,
    logger: env.NODE_ENV === "test" ? false : ["error", "warn", "log"],
    bodyParser: true,
    // Payment webhooks are checked against the exact bytes sent.
    rawBody: true,
  });

  app.use((req: Request & { id?: string }, res: Response, next: NextFunction) => {
    // Server-generated: a client-supplied id could forge log entries.
    req.id = randomUUID();
    res.setHeader("X-Request-Id", req.id);
    next();
  });
  app.use(cookieParser());
  // Identity providers send SCIM with its own content type.
  app.useBodyParser("json", { type: ["application/json", "application/scim+json"] });
  // In production the last hop is the web app, whose HTTPS load balancer appended the client address.
  // Anywhere else the header is client-controlled, so it is ignored.
  app.set("trust proxy", env.TRUST_PROXY_HOPS ?? (env.NODE_ENV === "production" ? 1 : 0));
  // Swagger UI needs inline assets, so the content policy applies in production, where docs are off.
  app.use(helmet({ contentSecurityPolicy: env.NODE_ENV === "production" ? undefined : false }));
  app.enableCors({ origin: env.WEB_ORIGIN, credentials: true });
  app.setGlobalPrefix("api/v1");
  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();
  app.get(RealtimeService).attach(app.getHttpServer());
  app.get(AnnouncementsService).start();
  app.get(RetentionService).start();
  app.get(WebhooksService).start();
  app.get(MeetingsService).start();
  app.get(SchedulerService).start();

  if (env.NODE_ENV !== "production") {
    const config = new DocumentBuilder().setTitle("PerSend API").setVersion("1").build();
    SwaggerModule.setup("api/docs", app, SwaggerModule.createDocument(app, config));
  }
  return app;
}
