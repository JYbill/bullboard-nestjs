import type { ListenOptions } from "node:net";
import { Logger, StandardSchemaValidationPipe, VersioningType } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NodeAdapter } from "@nestjs/platform-node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppModule } from "./app.module.js";

const createApp = vi.hoisted(() =>
  vi.fn<(module: typeof AppModule, adapter: NodeAdapter, options: { cors: boolean }) => Promise<object>>(),
);

vi.mock("./app.module.js", () => ({ AppModule: class AppModule {} }));
vi.mock("@nestjs/core", () => ({ NestFactory: { create: createApp } }));

const originalPlatform = process.platform;

afterEach(() => {
  Object.defineProperty(process, "platform", { value: originalPlatform });
  vi.resetModules();
  vi.restoreAllMocks();
});

describe("Bull Board bootstrap", () => {
  // 目的：确保 NodeAdapter 在 Linux 上启用端口复用，其他平台仍能启动。
  // 总结：使用配置端口或默认端口，并按平台选择监听参数。
  it.each([
    { platform: "linux", port: 9110, listenOptions: { port: 9110, reusePort: true } },
    { platform: "linux", port: 0, listenOptions: { port: 3000, reusePort: true } },
    { platform: "darwin", port: 9110, listenOptions: 9110 },
    { platform: "darwin", port: 0, listenOptions: 3000 },
  ])("chooses listen options on $platform when PORT is $port", async ({ platform, port, listenOptions }) => {
    Object.defineProperty(process, "platform", { value: platform });
    const config = new ConfigService({ PORT: port });
    const app = {
      get: vi.fn<(service: typeof ConfigService) => typeof config>(() => config),
      enableShutdownHooks: vi.fn<() => void>(),
      useGlobalPipes: vi.fn<(pipe: StandardSchemaValidationPipe) => void>(),
      enableVersioning: vi.fn<(options: { type: VersioningType }) => void>(),
      listen: vi.fn<(options: ListenOptions | number) => Promise<void>>().mockResolvedValue(undefined),
    };
    createApp.mockResolvedValue(app);
    vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);

    await import("./main.js");

    // 期待：运行入口明确选择 NodeAdapter，并在监听前应用启动配置。
    expect(createApp).toHaveBeenLastCalledWith(AppModule, expect.any(NodeAdapter), { cors: true });
    expect(app.get).toHaveBeenCalledExactlyOnceWith(ConfigService);
    expect(app.enableShutdownHooks).toHaveBeenCalledOnce();
    expect(app.useGlobalPipes).toHaveBeenCalledExactlyOnceWith(expect.any(StandardSchemaValidationPipe));
    expect(app.enableVersioning).toHaveBeenCalledExactlyOnceWith({ type: VersioningType.URI });
    // 期待：Linux 传入 reusePort，其他平台只传端口。
    await vi.waitFor(() => expect(app.listen).toHaveBeenCalledExactlyOnceWith(listenOptions));
  });
});
