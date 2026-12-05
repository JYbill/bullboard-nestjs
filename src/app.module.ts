import { Module, type MiddlewareConsumer, type NestModule } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { createBullBoard } from "@bull-board/api";
import { ExpressAdapter } from "@bull-board/express";
import { envConfigSchema } from "@/config/config.validate.js";
import { BasicAuthMiddleware } from "@/middleware/base-auth.middleware.js";
import { BullmqService } from "@/modules/bullmq/bullmq.service.js";

@Module({
  imports: [
    ConfigModule.forRoot({
      envFilePath: [process.env.NODE_ENV === "production" ? "env/.production.env" : "env/.development.env", "env/.env"],
      isGlobal: true,
      cache: true,
      expandVariables: true,
      validationSchema: envConfigSchema,
    }),
  ],
  providers: [BullmqService],
})
export class AppModule implements NestModule {
  constructor(private readonly bullmq: BullmqService) {}

  /** 挂载面板，在处理页面、API 或静态资源前检查身份。 */
  async configure(consumer: MiddlewareConsumer): Promise<void> {
    const queues = await this.bullmq.loadQueueAdapters();
    const serverAdapter = new ExpressAdapter();
    // 静态资源 URL 的 basePath 必须和面板挂载路径一致。
    serverAdapter.setBasePath("/");

    createBullBoard({
      queues,
      serverAdapter,
      options: {
        uiConfig: {
          hideRedisDetails: true,
        },
      },
    });
    consumer.apply(BasicAuthMiddleware, serverAdapter.getRouter()).forRoutes("/");
  }
}
