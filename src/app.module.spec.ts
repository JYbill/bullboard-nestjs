import { ConfigService, type ConfigModuleOptions } from "@nestjs/config";
import type { DynamicModule, MiddlewareConsumer } from "@nestjs/common";
import { createBullBoard } from "@bull-board/api";
import { ExpressAdapter } from "@bull-board/express";
import { describe, expect, it, vi } from "vitest";
import { BasicAuthMiddleware } from "@/middleware/base-auth.middleware.js";
import { BullmqService } from "@/modules/bullmq/bullmq.service.js";
import { AppModule } from "./app.module.js";

const forRoot = vi.hoisted(() => vi.fn<(options: ConfigModuleOptions) => DynamicModule>());

// 隔离项目 env 文件，避免单元测试加载实际 Redis 配置。
vi.mock("@nestjs/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@nestjs/config")>();
  forRoot.mockImplementation(() => ({ module: actual.ConfigModule }));
  return { ...actual, ConfigModule: { forRoot } };
});
vi.mock("@bull-board/api", () => ({ createBullBoard: vi.fn<typeof createBullBoard>() }));

describe("AppModule Bull Board middleware", () => {
  // 目的：保护生产环境的配置文件加载顺序。
  // 总结：生产配置优先于通用配置。
  it("loads production environment settings before the shared settings", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.resetModules();
    try {
      await import("./app.module.js");

      // 期待：生产环境先读取 .production.env，再读取 .env。
      expect(forRoot).toHaveBeenLastCalledWith(
        expect.objectContaining({ envFilePath: ["env/.production.env", "env/.env"] }),
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  // 目的：防止队列加载结果丢失，或页面、API 和静态资源绕过鉴权。
  // 总结：面板使用服务返回的队列，鉴权和路由按顺序挂载到根路径。
  it("mounts the authenticated dashboard with the loaded queues", async () => {
    const service = new BullmqService(new ConfigService());
    const queues: Awaited<ReturnType<BullmqService["loadQueueAdapters"]>> = [];
    vi.spyOn(service, "loadQueueAdapters").mockResolvedValue(queues);
    const forRoutes = vi.fn<ReturnType<MiddlewareConsumer["apply"]>["forRoutes"]>();
    const apply = vi
      .fn<MiddlewareConsumer["apply"]>()
      .mockReturnValue({ forRoutes, exclude: vi.fn<ReturnType<MiddlewareConsumer["apply"]>["exclude"]>() });

    await new AppModule(service).configure({ apply });

    // 期待：已加载的适配器列表交给 Express 面板，保留隐藏 Redis 详情的选项。
    const [board] = vi.mocked(createBullBoard).mock.calls[0];
    expect(board.queues).toBe(queues);
    expect(board.options).toEqual({ uiConfig: { hideRedisDetails: true } });

    // 期待：根路径使用鉴权中间件，之后才运行面板路由。
    const serverAdapter = board.serverAdapter as ExpressAdapter;
    expect(apply).toHaveBeenCalledExactlyOnceWith(BasicAuthMiddleware, serverAdapter.getRouter());
    expect(forRoutes).toHaveBeenCalledExactlyOnceWith("/");
  });
});
